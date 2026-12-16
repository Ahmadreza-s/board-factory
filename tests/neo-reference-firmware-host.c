#include "neo_control.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
static neo_sample healthy(void) {
  neo_sample s = {.valid = true,
                  .synchronized = true,
                  .hardware_arm = true,
                  .peer_permit = true,
                  .grid_synced = true,
                  .pv_mask = 15,
                  .lv_bus_mv = 80000,
                  .hv_bus_mv = 420000,
                  .grid_rms_mv = 230000,
                  .grid_rms_ma = 8000,
                  .grid_millihz = 50000,
                  .temperature_mc = 25000};
  for (unsigned i = 0; i < 4; i++) {
    s.pv_mv[i] = 32000;
    s.pv_ma[i] = 18000;
  }
  return s;
}
static uint32_t running(neo_control *c, neo_sample *s, enum neo_domain d) {
  neo_init(c, d, 0);
  c->requested_mw = 2500000;
  assert(neo_arm(c, s));
  for (uint32_t t = 10; t <= 1000; t += 10)
    neo_step(c, s, t);
  assert(c->state == NEO_RUN);
  return 1000;
}
static void le32(uint8_t *p, uint32_t v) {
  for (unsigned i = 0; i < 4; i++)
    p[i] = (uint8_t)(v >> (8 * i));
}
static void frame(uint8_t *p, unsigned op, uint32_t seq, uint32_t value) {
  memset(p, 0, 16);
  p[0] = 0xa5;
  p[1] = 1;
  p[2] = (uint8_t)op;
  p[3] = 4;
  le32(p + 4, seq);
  le32(p + 8, value);
  uint16_t x = neo_crc16(p, 14);
  p[14] = (uint8_t)x;
  p[15] = (uint8_t)(x >> 8);
}
int main(void) {
  assert(neo_crc16((const uint8_t *)"123456789", 9) == 0x29b1);
  neo_control c;
  neo_sample s = healthy();
  neo_init(&c, NEO_LV, 0);
  assert(!neo_arm(&c, &s));
  assert(!c.request.boost && !c.request.relay);
  c.requested_mw = 2500000;
  s.hardware_arm = false;
  assert(!neo_arm(&c, &s));
  s = healthy();
  running(&c, &s, NEO_LV);
  assert(c.request.boost && c.request.psfb && !c.request.bridge &&
         !c.request.relay);
  assert(c.request.power_limit_mw <= 2500000);
  s.grid_rms_mv = 180000;
  neo_step(&c, &s, 1010);
  assert(c.request.power_limit_mw <= 2044800);
  s = healthy();
  running(&c, &s, NEO_HV);
  assert(!c.request.boost && !c.request.psfb && c.request.bridge &&
         c.request.relay);
  /* Cold PV begins at open-circuit voltage and zero current, not a fabricated
   *100mAmeasurement. The bounded search must initially reduce its reference. */
  neo_init(&c, NEO_LV, 0);
  s = healthy();
  for (unsigned i = 0; i < 4; i++) {
    s.pv_mv[i] = 30000;
    s.pv_ma[i] = 0;
  }
  s.lv_bus_mv = s.hv_bus_mv = 0;
  c.requested_mw = 1000000;
  assert(neo_arm(&c, &s));
  neo_step(&c, &s, 20);
  uint32_t voc_reference = c.request.pv_ref_mv[0];
  neo_step(&c, &s, 40);
  assert(c.request.pv_ref_mv[0] == voc_reference - 100u);
  for (unsigned i = 0; i < 4; i++)
    s.pv_mv[i] = 1000; /* Dark/collapsed source supplies no energy. */
  for (uint32_t ms = 60; ms <= 3060; ms += 20)
    neo_step(&c, &s, ms);
  assert((c.faults & NEO_START_TIMEOUT) && !c.armed && !c.request.boost);
  neo_init(&c, NEO_HV, 0);
  c.requested_mw = 1000000;
  assert(!neo_arm(&c, &s));
  const uint32_t masks[] = {
      NEO_TRIP, NEO_SENSOR, NEO_SENSOR, NEO_PEER,   NEO_PEER,   NEO_ARM_LOST,
      NEO_PV,   NEO_PV,     NEO_LV_BUS, NEO_LV_BUS, NEO_HV_BUS, NEO_HV_BUS,
      NEO_GRID, NEO_GRID,   NEO_GRID,   NEO_TEMP,   NEO_TIMING};
  for (unsigned n = 0; n < sizeof(masks) / sizeof(masks[0]); n++) {
    s = healthy();
    running(&c, &s, NEO_HV);
    uint32_t time = 1010;
    switch (n) {
    case 0:
      s.hardware_trip = true;
      break;
    case 1:
      s.valid = false;
      break;
    case 2:
      s.age_ms = 21;
      break;
    case 3:
      s.peer_permit = false;
      break;
    case 4:
      s.peer_age_ms = 51;
      break;
    case 5:
      s.hardware_arm = false;
      break;
    case 6:
      s.pv_mv[0] = 60001;
      break;
    case 7:
      s.pv_ma[1] = 20001;
      break;
    case 8:
      s.lv_bus_mv = 73999;
      break;
    case 9:
      s.lv_bus_mv = 88001;
      break;
    case 10:
      s.hv_bus_mv = 379999;
      break;
    case 11:
      s.hv_bus_mv = 450001;
      break;
    case 12:
      s.grid_rms_mv = 260001;
      break;
    case 13:
      s.grid_millihz = 52501;
      break;
    case 14:
      s.grid_rms_ma = 15001;
      break;
    case 15:
      s.temperature_mc = 80000;
      break;
    case 16:
      time = 1021;
      break;
    }
    neo_step(&c, &s, time);
    assert(c.state == NEO_FAULT && (c.faults & masks[n]));
    assert(!c.request.boost && !c.request.bridge && !c.request.relay &&
           !c.request.permit);
    s = healthy();
    neo_step(&c, &s, time + 10);
    assert(c.state == NEO_FAULT);
    assert(!neo_clear(&c, &s));
    s.hardware_arm = false;
    s.lv_bus_mv = 0;
    s.hv_bus_mv = 0;
    s.peer_permit = false;
    assert(neo_clear(&c, &s));
    assert(c.state == NEO_DISABLED);
  }
  s = healthy();
  neo_init(&c, NEO_LV, 0);
  c.requested_mw = 2500000;
  assert(neo_arm(&c, &s));
  s.lv_bus_mv = 0;
  s.hv_bus_mv = 0;
  for (unsigned t = 10; t <= 3020; t += 10)
    neo_step(&c, &s, t);
  assert(c.faults & NEO_START_TIMEOUT);
  neo_control lv, hv;
  neo_sample a = healthy(), b = healthy();
  a.peer_permit = b.peer_permit = false;
  neo_init(&lv, NEO_LV, 0);
  neo_init(&hv, NEO_HV, 0);
  neo_step(&lv, &a, 10);
  neo_step(&hv, &b, 10);
  assert(lv.request.permit && hv.request.permit);
  assert(!lv.request.boost && !hv.request.bridge);
  a.peer_permit = hv.request.permit;
  b.peer_permit = lv.request.permit;
  lv.requested_mw = hv.requested_mw = 2500000;
  assert(neo_arm(&lv, &a) && neo_arm(&hv, &b));
  for (unsigned t = 20; t <= 1000; t += 10) {
    neo_step(&lv, &a, t);
    neo_step(&hv, &b, t);
  }
  assert(lv.state == NEO_RUN && hv.state == NEO_RUN);
  a.hardware_trip = true;
  neo_step(&lv, &a, 1010);
  b.peer_permit = lv.request.permit;
  neo_step(&hv, &b, 1010);
  assert(lv.state == NEO_FAULT && hv.state == NEO_FAULT && !hv.request.bridge);
  a = healthy();
  b = healthy();
  a.hardware_arm = b.hardware_arm = false;
  a.peer_permit = b.peer_permit = false;
  a.lv_bus_mv = b.lv_bus_mv = 0;
  a.hv_bus_mv = b.hv_bus_mv = 0;
  assert(neo_clear(&lv, &a) && neo_clear(&hv, &b));
  neo_step(&lv, &a, 1020);
  neo_step(&hv, &b, 1020);
  assert(lv.request.permit && hv.request.permit);
  s = healthy();
  running(&c, &s, NEO_LV);
  int before = c.direction[0];
  s.pv_ma[0] = 1000;
  neo_step(&c, &s, 1020);
  assert(c.direction[0] == -before);
  neo_init(&c, NEO_LV, UINT32_MAX - 5);
  neo_step(&c, &s, 4);
  assert(!c.faults);
  neo_pwm_window p;
  assert(neo_pwm_plan(250000, 150, 500, &p));
  assert(p.period_ns == 4000 && p.low_start_ns - p.high_end_ns == 150 &&
         p.period_ns - p.low_end_ns == 150);
  assert(neo_pwm_plan(100000, 200, 500, &p));
  assert(neo_pwm_plan(40000, 200, 500, &p));
  assert(!neo_pwm_plan(250000, 150, 999, &p));
  uint8_t packet[16];
  s = healthy();
  neo_init(&c, NEO_LV, 0);
  frame(packet, 4, 1, 2500000);
  assert(neo_command(&c, &s, packet, 16) == 0);
  assert(neo_command(&c, &s, packet, 16) == -3);
  frame(packet, 1, 2, 0);
  assert(neo_command(&c, &s, packet, 16) == 0);
  frame(packet, 2, 3, 0);
  assert(neo_command(&c, &s, packet, 16) == 0 && !c.armed);
  frame(packet, 1, 4, 0);
  packet[8] ^= 1;
  assert(neo_command(&c, &s, packet, 16) == -2 && !c.armed);
  assert(neo_command(&c, &s, packet, 15) == -1);
  frame(packet, 5, 5, 60);
  assert(neo_command(&c, &s, packet, 16) == 0 && c.grid_hz == 60);
  neo_init(&c, NEO_HV, 0);
  frame(packet, 7, 1, 1500000);
  assert(neo_command(&c, &s, packet, 16) == 0 && c.reactive_mvar == 1500000);
  frame(packet, 7, 2, (uint32_t)(-1500000));
  assert(neo_command(&c, &s, packet, 16) == 0 && c.reactive_mvar == -1500000);
  frame(packet, 7, 3, 1500001);
  assert(neo_command(&c, &s, packet, 16) == -4 && c.reactive_mvar == -1500000);
  neo_init(&c, NEO_LV, 0);
  frame(packet, 7, 1, 0);
  assert(neo_command(&c, &s, packet, 16) == -4);
  puts("{\"status\":\"passed\",\"fault_injections\":17,\"coupled_ready_"
       "handshake\":true,\"grid_"
       "power_derating\":true,\"mppt_direction_reversal\":true,\"protocol_crc_"
       "replay\":true,"
       "\"unloaded_pv_negative_probe_and_timeout\":true,\"pwm_deadtime_"
       "contract\":true,\"physical_hil\":false}");
  return 0;
}
