#include "neo_grid.h"
#define DT 0.000025f
#define PI 3.14159265358979323846f
#define TWO_PI (2.0f * PI)
static const float sine[257] = {
#include "sine-table.inc"
};
static float absf(float x) { return x < 0 ? -x : x; }
static float bound(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }
static float minimum(float a, float b) { return a < b ? a : b; }
static float root(float x) {
    if (x <= 0)
        return 0;
    float v = x > 1 ? x : 1;
    for (unsigned i = 0; i < 14; i++)
        v = .5f * (v + x / v);
    return v;
}
static float sin_phase(float phase) {
    while (phase < 0) {
        phase += TWO_PI;
    }
    while (phase >= TWO_PI) {
        phase -= TWO_PI;
    }
    float scaled = phase * (256.0f / TWO_PI);
    unsigned i = (unsigned)scaled;
    if (i > 255)
        i = 255;
    return sine[i] + (sine[i + 1] - sine[i]) * (scaled - (float)i);
}
size_t neo_grid_sizeof(void) { return sizeof(neo_grid); }
void neo_grid_init(neo_grid *g, unsigned hz) {
    *g = (neo_grid){0};
    g->nominal_hz = (uint16_t)hz;
    g->omega = TWO_PI * (float)hz;
    g->bus_lp = 420;
    if (hz != 50 && hz != 60)
        g->tripped = 1;
}
void neo_grid_sample(neo_grid *g, const float in[11], float out[11]) {
    for (unsigned i = 0; i < 11; i++) {
        out[i] = 0;
        if (in[i] != in[i] || absf(in[i]) > 10000000)
            g->tripped = 1;
    }
    out[1] = .5f;
    if (g->tripped) {
        out[5] = 1;
        return;
    }
    float v = in[0], current = in[1], bus = in[2];
    if (absf(v) > 600 || absf(current) > 60 || bus < 0 || bus > 450 || in[3] < 0 || in[3] > 5000 ||
        in[9] < 0 || in[9] > 5000 || absf(in[10]) > 1500 || in[4] < 0 || in[4] > 2500 ||
        in[5] < 0 || in[5] > 50 || in[7] > .5f || (in[6] > .5f && in[8] < .5f))
        g->tripped = 1;
    if (g->tripped) {
        out[5] = 1;
        return;
    }
    /* Midpoint integration avoids Euler amplitude bias near the260Vrms boundary. */
    float da = 1.414213562f * g->omega * (v - g->alpha) - g->omega * g->beta;
    float middle_alpha = g->alpha + .5f * DT * da,
          middle_beta = g->beta + .5f * DT * g->omega * g->alpha;
    g->alpha += DT * (1.414213562f * g->omega * (v - middle_alpha) - g->omega * middle_beta);
    g->beta += DT * g->omega * middle_alpha;
    g->ticks++;
    if (g->ticks % 40u == 0)
        g->amplitude = root(g->alpha * g->alpha + g->beta * g->beta);
    float sn = sin_phase(g->phase), cs = sin_phase(g->phase + PI * .5f);
    float error = (g->alpha * cs + g->beta * sn) / (g->amplitude > 50 ? g->amplitude : 50);
    error = bound(error, -1, 1);
    g->pll_i = bound(g->pll_i + 1600.0f * DT * error, -TWO_PI * 4, TWO_PI * 4);
    g->omega =
        TWO_PI * (float)g->nominal_hz + bound(80.0f * error + g->pll_i, -TWO_PI * 4, TWO_PI * 4);
    g->phase += DT * g->omega;
    if (g->phase >= TWO_PI)
        g->phase -= TWO_PI;
    g->phase_error_lp += .002f * (absf(error) - g->phase_error_lp);
    float rms = g->amplitude * .707106781f, frequency = g->omega / TWO_PI;
    float span = g->nominal_hz == 50 ? 2.5f : 3.0f;
    /* Estimator tolerance is distinct from the180..260V steady operating command bound. */
    int good = rms >= 178 && rms <= 262 && absf(frequency - (float)g->nominal_hz) <= span &&
               g->phase_error_lp < .03f;
    if (!g->locked) {
        g->lock_ticks = good ? g->lock_ticks + 1 : 0;
        if (g->lock_ticks >= 12000)
            g->locked = 1;
    }
    if (g->locked) {
        g->phase_bad_ticks = absf(error) > .12f ? g->phase_bad_ticks + 1 : 0;
        if (rms < 178 || rms > 262 || absf(frequency - (float)g->nominal_hz) > span ||
            g->phase_bad_ticks >= 80u || (in[6] > .5f && bus < 380))
            g->tripped = 1;
    }
    if (in[6] > .5f && !g->was_enabled) {
        g->bus_lp = bus;
        g->bus_i = 0;
    }
    g->was_enabled = in[6] > .5f;
    g->bus_lp += DT * TWO_PI * 5.0f * (bus - g->bus_lp);
    if (g->ticks % 400u == 0) {
        float e = g->bus_lp - 420.0f;
        float apparent_cap = minimum(2500, bound(rms, 0, 260) * 11.36f);
        g->reactive_var = bound(in[10], -apparent_cap, apparent_cap);
        float square = apparent_cap * apparent_cap - g->reactive_var * g->reactive_var;
        float hardware_cap = minimum(in[4], root(square > 0 ? square : 0));
        float discharge_allowance = bound(20.0f * e, 0, 200);
        float maximum = minimum(hardware_cap, in[3] + discharge_allowance);
        float unsaturated = in[9] + 20.0f * e + g->bus_i;
        float clipped = bound(unsaturated, 0, maximum);
        if ((unsaturated <= maximum && unsaturated >= 0) || (unsaturated > maximum && e < 0) ||
            (unsaturated < 0 && e > 0))
            g->bus_i = bound(g->bus_i + 100.0f * .01f * e, -2500, 2500);
        g->power_w = clipped;
        /* .98 is an analyst conversion-loss budget, not measured efficiency. */
        g->upstream_limit_w = bound(hardware_cap / .98f - 20.0f * e, 0, in[3]);
        if (in[6] < .5f) {
            g->bus_i = 0;
            g->power_w = 0;
            g->upstream_limit_w = 0;
            g->reactive_var = 0;
        }
    }
    float reference = 0, voltage = 0, duty = .5f;
    int active = in[6] > .5f && g->locked && !g->tripped && in[8] > .5f && bus >= 380;
    if (active) {
        float real_peak = 1.414213562f * g->power_w / (rms > 180 ? rms : 180);
        float reactive_peak = 1.414213562f * g->reactive_var / (rms > 180 ? rms : 180);
        float square = real_peak * real_peak + reactive_peak * reactive_peak;
        if (square > 16.06547f * 16.06547f) {
            float scale = 16.06547f / root(square);
            real_peak *= scale;
            reactive_peak *= scale;
        }
        /* Qpositiveinductive: currentlagsvoltage, so subtract the cosine term. */
        reference =
            real_peak * sin_phase(g->phase) - reactive_peak * sin_phase(g->phase + PI * .5f);
        float e = reference - current;
        float old = g->resonator_v1;
        float wc = TWO_PI * 5.0f;
        g->resonator_v1 = bound(g->resonator_v1 + DT * (e - 2 * wc * g->resonator_v1 -
                                                        g->omega * g->omega * g->resonator_v2),
                                -.025f, .025f);
        g->resonator_v2 = bound(g->resonator_v2 + DT * old, -.001f, .001f);
        float derivative = bound((reference - g->last_reference) / DT, -20000, 20000);
        float wanted = v + .075f * reference + .00147f * derivative + 5.0f * e +
                       50.0f * 2 * wc * g->resonator_v1;
        voltage = bound(wanted, -.95f * bus, .95f * bus);
        if (voltage != wanted)
            g->resonator_v1 = old; /* Freeze resonant integrator under saturation. */
        duty = .5f + .5f * voltage / bus;
        g->last_reference = reference;
    } else {
        g->resonator_v1 = g->resonator_v2 = g->last_reference = 0;
    }
    out[0] = voltage;
    out[1] = duty;
    out[2] = g->phase;
    out[3] = frequency;
    out[4] = active ? 1 : 0;
    out[5] = g->tripped ? 1 : 0;
    out[6] = reference;
    out[7] = g->power_w;
    out[8] = rms;
    out[9] = active ? g->upstream_limit_w : 0;
    out[10] = active ? g->reactive_var : 0;
}
/* Retain the actual portable algorithms in both candidate ARM images for debugger/SIL
 * parity. The target_runtime path binds the40kHz ISR; physical calibration and output enabling
 * remain gated. */
#if defined(__arm__) || defined(__thumb__)
__attribute__((used, section(".neo_exports")))
#endif
void (*const neo_grid_entry)(neo_grid *, const float[11], float[11]) = neo_grid_sample;
