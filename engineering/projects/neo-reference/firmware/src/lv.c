#include "neo_lv.h"
#define DT 0.00002f
static float clamp(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }
static float minimum(float a, float b) { return a < b ? a : b; }
static float absolute(float x) { return x < 0 ? -x : x; }
static void integrate(float *state, float step, float raw, float clipped, float lo, float hi) {
    if (raw == clipped || (raw > clipped && step < 0) || (raw < clipped && step > 0))
        *state = clamp(*state + step, lo, hi);
}
size_t neo_lv_sizeof(void) { return sizeof(neo_lv); }
void neo_lv_init(neo_lv *state) { *state = (neo_lv){0}; }
void neo_lv_sample(neo_lv *s, const float in[20], float out[10]) {
    for (unsigned i = 0; i < 10; i++)
        out[i] = 0;
    for (unsigned i = 0; i < 20; i++)
        if (in[i] != in[i] || absolute(in[i]) > 10000000)
            s->tripped = 1;
    float lv = in[12], hv = in[13], permitted = in[14], input_current = in[19];
    if (in[16] > .5f || lv < 0 || lv > 88 || hv < 0 || hv > 450 || permitted < 0 ||
        permitted > 3000 || input_current < -1 || input_current > 55 || in[18] < 0 || in[18] > 40 ||
        (in[15] > .5f && in[17] < .5f))
        s->tripped = 1;
    for (unsigned i = 0; i < 4; i++)
        if (in[i] < 0 || in[i] > 60 || in[4 + i] < -1 || in[4 + i] > 21)
            s->tripped = 1;
    if (s->was_running && lv < 70)
        s->tripped = 1;
    if (s->tripped) {
        out[5] = 1;
        return;
    }
    if (in[15] < .5f) {
        neo_lv_init(s);
        return;
    }
    if (lv >= 77)
        s->was_running = 1;
    float cap = minimum(permitted, 2600.0f);
    if (hv > 435)
        cap *= clamp((450 - hv) / 15, 0, 1);
    if (hv < 380)
        cap = minimum(cap, 350); /* Current-limited precharge candidate; not cold-start proof. */
    float psfb_input_budget = cap / .94f;
    float pv_budget = psfb_input_budget / .98f;
    /* Curtail at the nominal bus, so a saturated power request need not sit1V above target. */
    pv_budget *= clamp((83 - lv) / 3, 0, 1);
    float sum_voltage = 0, input_power = 0;
    unsigned active = 0;
    for (unsigned i = 0; i < 4; i++) {
        if (in[8 + i] >= 16 && in[8 + i] <= 55) {
            sum_voltage += in[i];
            active |= 1u << i;
        }
        input_power += in[i] * clamp(in[4 + i], 0, 18);
    }
    float cap_current = minimum(18, pv_budget / (sum_voltage > 16 ? sum_voltage : 16));
    unsigned mask = 0;
    for (unsigned i = 0; i < 4; i++) {
        if (!(active & (1u << i)) || in[i] < 1 || lv < 16 || cap_current < .05f) {
            s->voltage_i[i] = s->current_i[i] = 0;
            continue;
        }
        float error_v = in[i] - in[8 + i];
        float raw_i = .15f * error_v + s->voltage_i[i];
        float reference = clamp(raw_i, 0, cap_current);
        integrate(&s->voltage_i[i], 200 * DT * error_v, raw_i, reference, 0, 18);
        if (reference < .05f) {
            s->current_i[i] = 0;
            continue;
        }
        float error_i = reference - in[4 + i];
        float feedforward = clamp(1 - in[i] / lv, 0, .88f);
        float raw_duty = feedforward + .004f * error_i + s->current_i[i];
        float duty = clamp(raw_duty, .02f, .88f);
        integrate(&s->current_i[i], .8f * DT * error_i, raw_duty, duty, -.25f, .25f);
        out[i] = duty;
        mask |= 1u << i;
    }
    float error_bus = lv - 80;
    float current_limit = minimum(45, psfb_input_budget / (lv > 16 ? lv : 16));
    float raw_reference = input_power * .98f / (lv > 16 ? lv : 16) + .5f * error_bus + s->bus_i;
    float reference = clamp(raw_reference, 0, current_limit);
    integrate(&s->bus_i, 50 * DT * error_bus, raw_reference, reference, -45, 45);
    if (reference > .05f && lv > 20) {
        float secondary_estimate = clamp(input_current, 0, 55) * lv * .94f / (hv > 20 ? hv : 20);
        float magnetizing_peak = lv / (4 * 100000 * .0001264f);
        float primary_peak = 10 * secondary_estimate + 6 + magnetizing_peak;
        float commutation = clamp(4 * 100000 * .0000008f * primary_peak / lv, 0, .32f);
        float feedforward = (hv + 7.6f) / (10 * (lv - 1.5f)) + commutation;
        float error_current = reference - input_current;
        float raw_phase = feedforward + .0012f * error_current + s->psfb_i;
        float phase = clamp(raw_phase, 0, .94f);
        integrate(&s->psfb_i, .6f * DT * error_current, raw_phase, phase, -.6f, .6f);
        out[4] = phase;
    } else
        s->psfb_i = 0;
    out[6] = reference;
    out[7] = pv_budget;
    out[8] = (float)mask;
    out[9] = psfb_input_budget;
}
#if defined(__arm__) || defined(__thumb__)
__attribute__((used, section(".neo_exports")))
#endif
void (*const neo_lv_entry)(neo_lv *, const float[20], float[10]) = neo_lv_sample;
