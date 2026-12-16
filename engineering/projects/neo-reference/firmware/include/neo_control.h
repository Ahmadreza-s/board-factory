#ifndef NEO_CONTROL_H
#define NEO_CONTROL_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum neo_domain { NEO_LV, NEO_HV };
enum neo_state { NEO_DISABLED, NEO_PRECHARGE, NEO_WAIT_GRID, NEO_RUN, NEO_FAULT };
enum neo_fault {
    NEO_TRIP = 1u,
    NEO_SENSOR = 2u,
    NEO_PEER = 4u,
    NEO_ARM_LOST = 8u,
    NEO_PV = 16u,
    NEO_LV_BUS = 32u,
    NEO_HV_BUS = 64u,
    NEO_GRID = 128u,
    NEO_TEMP = 256u,
    NEO_TIMING = 512u,
    NEO_START_TIMEOUT = 1024u
};
typedef struct {
    bool valid, synchronized, hardware_arm, hardware_trip, peer_permit, grid_synced;
    uint8_t pv_mask;
    uint32_t age_ms, peer_age_ms;
    int32_t pv_mv[4], pv_ma[4], lv_bus_mv, hv_bus_mv;
    int32_t grid_rms_mv, grid_rms_ma, grid_millihz, temperature_mc;
} neo_sample;
typedef struct {
    bool boost, psfb, bridge, relay, permit;
    uint32_t pv_ref_mv[4], power_limit_mw;
} neo_request;
typedef struct {
    enum neo_domain domain;
    enum neo_state state;
    uint32_t faults, last_ms, state_ms, stable_ms, mppt_ms, requested_mw;
    uint32_t previous_power[4], sequence;
    int8_t direction[4];
    bool mppt_initialized[4], armed, have_sequence;
    uint16_t grid_hz;
    int32_t reactive_mvar;
    neo_request request;
} neo_control;
typedef struct {
    uint32_t period_ns, high_end_ns, low_start_ns, low_end_ns;
} neo_pwm_window;

void neo_init(neo_control *c, enum neo_domain domain, uint32_t now_ms);
void neo_step(neo_control *c, const neo_sample *s, uint32_t now_ms);
bool neo_arm(neo_control *c, const neo_sample *s);
bool neo_local_ready(const neo_control *c, const neo_sample *s);
void neo_disarm(neo_control *c);
bool neo_clear(neo_control *c, const neo_sample *s);
bool neo_pwm_plan(uint32_t hz, uint32_t deadtime_ns, uint16_t duty_permille, neo_pwm_window *out);
uint16_t neo_crc16(const uint8_t *data, size_t length);
/* 16-byte LE frame: A5,01,opcode,04,sequence[4],value[4],reserved[2],CRC16[2]. */
int neo_command(neo_control *c, const neo_sample *s, const uint8_t *frame, size_t length);
#endif
