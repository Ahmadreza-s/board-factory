#include "neo_control.h"

static uint32_t minimum(uint32_t a, uint32_t b) { return a < b ? a : b; }
static uint32_t clamp(int32_t x, uint32_t lo, uint32_t hi) {
    return x<(int32_t)lo ? lo : x>(int32_t) hi ? hi : (uint32_t)x;
}
static void off(neo_control *c) {
    c->request.boost = c->request.psfb = c->request.bridge = c->request.relay = false;
    c->request.power_limit_mw = 0;
    for (unsigned i = 0; i < 4; i++)
        c->request.pv_ref_mv[i] = 0;
}
static bool grid_ok(const neo_control *c, const neo_sample *s) {
    int32_t nominal = (int32_t)c->grid_hz * 1000;
    int32_t margin = c->grid_hz == 50 ? 2500 : 3000;
    return s->grid_synced && s->grid_rms_mv >= 180000 && s->grid_rms_mv <= 260000 &&
           s->grid_millihz >= nominal - margin && s->grid_millihz <= nominal + margin;
}
static uint32_t protections(const neo_control *c, const neo_sample *s) {
    uint32_t f = s->hardware_trip ? NEO_TRIP : 0;
    if (c->armed && (!s->valid || !s->synchronized || s->age_ms > 20))
        f |= NEO_SENSOR;
    if (c->armed && (!s->peer_permit || s->peer_age_ms > 50))
        f |= NEO_PEER;
    if (c->armed && !s->hardware_arm)
        f |= NEO_ARM_LOST;
    if (!s->valid)
        return f;
    if (s->lv_bus_mv < 0 || s->hv_bus_mv < 0 || s->grid_rms_mv < 0 || s->temperature_mc < -40000 ||
        (s->pv_mask & 0xf0u))
        f |= NEO_SENSOR;
    if (s->temperature_mc >= 80000)
        f |= NEO_TEMP;
    if (s->lv_bus_mv > 88000 || (c->state == NEO_RUN && s->lv_bus_mv < 74000))
        f |= NEO_LV_BUS;
    if (s->hv_bus_mv > 450000 || (c->state == NEO_RUN && s->hv_bus_mv < 380000))
        f |= NEO_HV_BUS;
    for (unsigned i = 0; i < 4; i++)
        if (s->pv_mask & (1u << i)) {
            if (s->pv_mv[i] < 0 || s->pv_mv[i] > 60000 || s->pv_ma[i] < -100 || s->pv_ma[i] > 20000)
                f |= NEO_PV;
        }
    if (c->state == NEO_RUN && (!grid_ok(c, s) || s->grid_rms_ma > 15000 || s->grid_rms_ma < 0))
        f |= NEO_GRID;
    return f;
}
void neo_init(neo_control *c, enum neo_domain domain, uint32_t now_ms) {
    *c = (neo_control){0};
    c->domain = domain;
    c->grid_hz = 50;
    c->last_ms = now_ms;
    for (unsigned i = 0; i < 4; i++)
        c->direction[i] = 1;
}
void neo_disarm(neo_control *c) {
    c->armed = false;
    off(c);
    c->state = c->faults ? NEO_FAULT : NEO_DISABLED;
    c->state_ms = c->stable_ms = 0;
    if (c->faults)
        c->request.permit = false;
}
bool neo_local_ready(const neo_control *c, const neo_sample *s) {
    if (c->faults || !s->valid || !s->synchronized || s->age_ms > 20 || s->hardware_trip ||
        s->lv_bus_mv < 0 || s->lv_bus_mv > 88000 || s->hv_bus_mv < 0 || s->hv_bus_mv > 450000 ||
        s->temperature_mc < -40000 || s->temperature_mc >= 70000 || (s->pv_mask & 0xf0u))
        return false;
    for (unsigned i = 0; i < 4; i++)
        if ((s->pv_mask & (1u << i)) &&
            (s->pv_mv[i] < 0 || s->pv_mv[i] > 60000 || s->pv_ma[i] < -100 || s->pv_ma[i] > 20000))
            return false;
    return true;
}
bool neo_arm(neo_control *c, const neo_sample *s) {
    if (c->faults || c->armed || c->requested_mw == 0 || !s->valid || !s->synchronized ||
        s->age_ms > 20 || !s->hardware_arm || s->hardware_trip || !s->peer_permit ||
        s->peer_age_ms > 50 || s->temperature_mc >= 70000 || protections(c, s))
        return false;
    bool pv = false;
    for (unsigned i = 0; i < 4; i++)
        if ((s->pv_mask & (1u << i)) && s->pv_mv[i] >= 20000 && s->pv_ma[i] >= 0)
            pv = true;
    if (!pv)
        return false;
    c->armed = true;
    c->state = NEO_PRECHARGE;
    c->state_ms = c->stable_ms = 0;
    for (unsigned i = 0; i < 4; i++) {
        c->mppt_initialized[i] = false;
        /* An unloaded PV input starts at Voc: first move the reference DOWN,
         * otherwise the voltage PI would request zero current indefinitely. */
        c->direction[i] = s->pv_ma[i] < 100 ? -1 : 1;
    }
    return true;
}
bool neo_clear(neo_control *c, const neo_sample *s) {
    if (c->armed || s->hardware_arm || !s->valid || !s->synchronized || s->age_ms > 20 ||
        s->hardware_trip || s->lv_bus_mv < 0 || s->lv_bus_mv > 10000 || s->hv_bus_mv < 0 ||
        s->hv_bus_mv > 60000 || s->temperature_mc >= 70000 || protections(c, s))
        return false;
    c->faults = 0;
    c->state = NEO_DISABLED;
    off(c);
    return true;
}
void neo_step(neo_control *c, const neo_sample *s, uint32_t now_ms) {
    uint32_t dt = now_ms - c->last_ms;
    c->last_ms = now_ms;
    c->request.permit = neo_local_ready(c, s);
    uint32_t f = protections(c, s);
    if (c->armed && dt > 20)
        f |= NEO_TIMING;
    c->faults |= f;
    if (c->faults) {
        neo_disarm(c);
        return;
    }
    if (!c->armed) {
        off(c);
        return;
    }
    c->state_ms += dt;
    if (c->state == NEO_PRECHARGE) {
        if (s->lv_bus_mv >= 77000 && s->lv_bus_mv <= 83000 && s->hv_bus_mv >= 405000 &&
            s->hv_bus_mv <= 435000) {
            c->state = NEO_WAIT_GRID;
            c->state_ms = c->stable_ms = 0;
        } else if (c->state_ms > 3000)
            c->faults |= NEO_START_TIMEOUT;
    } else if (c->state == NEO_WAIT_GRID) {
        c->stable_ms = grid_ok(c, s) ? c->stable_ms + dt : 0;
        if (c->stable_ms >= 500) {
            c->state = NEO_RUN;
            c->state_ms = 0;
        } else if (c->state_ms > 10000)
            c->faults |= NEO_START_TIMEOUT;
    }
    if (c->faults) {
        neo_disarm(c);
        return;
    }
    c->request.boost = c->request.psfb = c->domain == NEO_LV;
    c->request.bridge = c->request.relay = c->domain == NEO_HV && c->state == NEO_RUN;
    c->mppt_ms += dt;
    uint32_t permission = 0;
    for (unsigned i = 0; i < 4; i++) {
        if (!(s->pv_mask & (1u << i)) || s->pv_mv[i] < 16000) {
            c->request.pv_ref_mv[i] = 0;
            continue;
        }
        uint32_t power = ((uint32_t)s->pv_mv[i] * clamp(s->pv_ma[i], 0, 20000)) / 1000u;
        /* An upper permission envelope remains independent of curtailed measured
         * current. Actual delivered DC power separately closes the grid bus loop. */
        permission += (uint32_t)s->pv_mv[i] * 18u;
        if (c->domain != NEO_LV || c->mppt_ms < 20)
            continue;
        if (!c->mppt_initialized[i]) {
            c->request.pv_ref_mv[i] = clamp(s->pv_mv[i], 16000, 55000);
            c->mppt_initialized[i] = true;
        } else {
            if (power + 100u < c->previous_power[i])
                c->direction[i] = (int8_t)-c->direction[i];
            c->request.pv_ref_mv[i] =
                clamp((int32_t)c->request.pv_ref_mv[i] + 100 * c->direction[i], 16000, 55000);
        }
        c->previous_power[i] = power;
    }
    if (c->mppt_ms >= 20)
        c->mppt_ms = 0;
    uint32_t cap = minimum(2500000, minimum(c->requested_mw, (permission * 900u) / 1000u));
    cap = minimum(cap, (clamp(s->grid_rms_mv, 0, 260000) * 11360u) / 1000u);
    if (c->state != NEO_RUN)
        c->request.power_limit_mw = 0;
    else
        c->request.power_limit_mw =
            minimum(cap, c->request.power_limit_mw + minimum(dt, 20u) * 2500u);
}
bool neo_pwm_plan(uint32_t hz, uint32_t deadtime_ns, uint16_t duty, neo_pwm_window *out) {
    if (!out || !hz || hz > 1000000 || duty > 1000)
        return false;
    uint32_t period = 1000000000u / hz, end = (uint32_t)(((uint64_t)period * duty) / 1000u);
    if (deadtime_ns >= period / 2u || end == 0 || end + 2u * deadtime_ns >= period)
        return false;
    *out = (neo_pwm_window){period, end, end + deadtime_ns, period - deadtime_ns};
    return true;
}
