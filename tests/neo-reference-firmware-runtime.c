#include "board-contract.h"
#include "neo_runtime.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

typedef struct {
  RCC_TypeDef r;
  PWR_TypeDef p;
  FLASH_TypeDef f;
  IWDG_TypeDef watchdog;
  GPIO_TypeDef g[6];
  HRTIM_TypeDef t;
  ADC_TypeDef a;
  ADC_Common_TypeDef ac;
  DMA_TypeDef dc;
  DMA_Channel_TypeDef d;
  DMAMUX_Channel_TypeDef mux;
  USART_TypeDef u[2];
} registers;
static void progress(neo_hw *h) {
  if (h->rcc->CR & RCC_CR_HSION)
    h->rcc->CR |= RCC_CR_HSIRDY;
  if (h->rcc->CR & RCC_CR_PLLON)
    h->rcc->CR |= RCC_CR_PLLRDY;
  else
    h->rcc->CR &= ~RCC_CR_PLLRDY;
  h->rcc->CFGR =
      (h->rcc->CFGR & ~RCC_CFGR_SWS) | ((h->rcc->CFGR & RCC_CFGR_SW) << 2);
  h->hrtim->sCommonRegs.ISR |= HRTIM_ISR_DLLRDY;
  if (h->rcc->CSR & RCC_CSR_LSION)
    h->rcc->CSR |= RCC_CSR_LSIRDY;
  h->adc->CR &= ~ADC_CR_ADCAL;
  if (h->adc->CR & ADC_CR_ADEN)
    h->adc->ISR |= ADC_ISR_ADRDY;
}
static neo_hw bind(registers *v) {
  neo_hw h = {.rcc = &v->r,
              .pwr = &v->p,
              .flash = &v->f,
              .watchdog = &v->watchdog,
              .hrtim = &v->t,
              .adc = &v->a,
              .adc_common = &v->ac,
              .dma_controller = &v->dc,
              .dma = &v->d,
              .dmamux = &v->mux,
              .debug = &v->u[0],
              .link = &v->u[1],
              .poll = progress};
  for (unsigned i = 0; i < 6; i++)
    h.gpio[i] = &v->g[i];
  return h;
}
static neo_calibration model(void) {
  neo_calibration c = {.magic = NEO_CAL_MAGIC,
                       .version = NEO_CAL_VERSION,
                       .domain = NEO_DOMAIN,
                       .channels = NEO_ADC_BINDING_COUNT,
                       .flags = NEO_CAL_MODEL,
                       .pv_mask = NEO_DOMAIN ? 0u : 15u};
  for (unsigned i = 0; i < NEO_ADC_BINDING_COUNT; i++) {
    c.offset[i] = 128;
    c.gain_q16[i] = 100000 * 65536ll / 3839;
  }
#if NEO_DOMAIN == 0
  c.offset[NEO_ADC_PSFB_I_SENSE_INDEX] = 2048;
  c.gain_q16[NEO_ADC_PSFB_I_SENSE_INDEX] = 60000 * 65536ll / 2047;
  for (unsigned i = 0; i < 4; i++) {
    c.gain_q16[i] = 70000 * 65536ll / 3839;
    c.gain_q16[i + 4] = 25000 * 65536ll / 3839;
  }
#else
  c.offset[NEO_ADC_GRID_V_SENSE_INDEX] = 2048;
  c.gain_q16[NEO_ADC_GRID_V_SENSE_INDEX] = 500000 * 65536ll / 2047;
  c.offset[NEO_ADC_GRID_I_SENSE_INDEX] = 2048;
  c.gain_q16[NEO_ADC_GRID_I_SENSE_INDEX] = 30000 * 65536ll / 2047;
  c.offset[NEO_ADC_DC_I_SENSE_INDEX] = 2048;
  c.gain_q16[NEO_ADC_DC_I_SENSE_INDEX] = 25000 * 65536ll / 2047;
  c.gain_q16[NEO_ADC_BUS_SENSE_INDEX] = 500000 * 65536ll / 3839;
#endif
  c.gain_q16[NEO_ADC_TEMP_SENSE_INDEX] = 165000 * 65536ll / 3839;
  c.base_milli[NEO_ADC_TEMP_SENSE_INDEX] = -40000;
  c.crc32 = neo_calibration_crc(&c);
  return c;
}
static uint16_t code(const neo_calibration *c, unsigned index, int32_t value) {
  int64_t raw =
      (int64_t)(value - c->base_milli[index]) * 65536 / c->gain_q16[index] +
      c->offset[index];
  assert(raw > 4 && raw < 4091);
  return (uint16_t)raw;
}
static void raw_values(const neo_calibration *c, uint16_t raw[NEO_ADC_MAX],
                       uint32_t us) {
  (void)us;
#if NEO_DOMAIN == 0
  for (unsigned i = 0; i < 4; i++) {
    raw[i] = code(c, i, 30000);
    raw[i + 4] = code(c, i + 4, 5000);
  }
  raw[NEO_ADC_PSFB_I_SENSE_INDEX] = code(c, NEO_ADC_PSFB_I_SENSE_INDEX, 5000);
  raw[NEO_ADC_BUS_SENSE_INDEX] = code(c, NEO_ADC_BUS_SENSE_INDEX, 80000);
#else
  int32_t voltage = (int32_t)(230000.0 * 1.41421356237 *
                              sin(6.28318530718 * 50 * us * .000001));
  raw[NEO_ADC_GRID_V_SENSE_INDEX] =
      code(c, NEO_ADC_GRID_V_SENSE_INDEX, voltage);
  raw[NEO_ADC_GRID_I_SENSE_INDEX] = code(c, NEO_ADC_GRID_I_SENSE_INDEX, 0);
  raw[NEO_ADC_DC_I_SENSE_INDEX] = code(c, NEO_ADC_DC_I_SENSE_INDEX, 1000);
  raw[NEO_ADC_BUS_SENSE_INDEX] = code(c, NEO_ADC_BUS_SENSE_INDEX, 420000);
#endif
  raw[NEO_ADC_TEMP_SENSE_INDEX] = code(c, NEO_ADC_TEMP_SENSE_INDEX, 25000);
}
static void setup(registers *v, neo_hw *h, neo_runtime *r,
                  const neo_calibration *c, bool allow_model) {
  memset(v, 0, sizeof(*v));
  *h = bind(v);
  assert(neo_hw_init(h, NEO_DOMAIN ? NEO_HV : NEO_LV));
  assert(!(v->t.sMasterRegs.MCR & HRTIM_MCR_MCEN));
  v->g[0].IDR = 1u << 12;
  v->g[3].IDR = 1u << 3;
  v->g[4].IDR = 1u;
  neo_runtime_init(r, h, NEO_DOMAIN ? NEO_HV : NEO_LV, c, allow_model, 0);
  neo_hw_start_acquisition(h, NEO_DOMAIN ? NEO_HV : NEO_LV);
  assert(v->t.sMasterRegs.MCR & HRTIM_MCR_MCEN);
  assert(v->d.CNDTR == NEO_ADC_BINDING_COUNT * 2u);
  assert((v->d.CCR & (DMA_CCR_HTIE | DMA_CCR_TCIE | DMA_CCR_TEIE)) ==
         (DMA_CCR_HTIE | DMA_CCR_TCIE | DMA_CCR_TEIE));
}
static void inject(neo_runtime *r, registers *v, const uint16_t *raw,
                   uint32_t us) {
  unsigned offset = r->expected_second ? NEO_ADC_BINDING_COUNT : 0;
  for (unsigned i = 0; i < NEO_ADC_BINDING_COUNT; i++)
    r->hw->samples[offset + i] = raw[i];
  v->dc.ISR = r->expected_second ? DMA_ISR_TCIF1 : DMA_ISR_HTIF1;
  v->d.CNDTR =
      r->expected_second ? NEO_ADC_BINDING_COUNT * 2u : NEO_ADC_BINDING_COUNT;
  neo_runtime_dma_irq(r, us / 1000, us);
  neo_runtime_finish_isr(
      r, 80); /* Explicit injected cycle count, not measured ARM WCET. */
  assert(v->t.sCommonRegs.OENR == 0 && v->t.sCommonRegs.ODISR == 0xfff);
  assert(v->g[3].BSRR == ((1u << 2 | 1u << 4 | 1u << 7) << 16));
}
static void rx(neo_runtime *r, bool link, const uint8_t *frame,
               unsigned length) {
  USART_TypeDef *u = link ? r->hw->link : r->hw->debug;
  for (unsigned i = 0; i < length; i++) {
    u->ISR = USART_ISR_RXNE_RXFNE;
    u->RDR = frame[i];
    neo_runtime_uart_irq(r, link);
  }
  u->ISR = 0;
  neo_runtime_service(r);
}
static void drain(neo_runtime *r, bool link) {
  USART_TypeDef *u = link ? r->hw->link : r->hw->debug;
  u->ISR = USART_ISR_TXE_TXFNF;
  unsigned remaining = 512;
  while ((u->CR1 & USART_CR1_TXEIE_TXFNFIE) && remaining--)
    neo_runtime_uart_irq(r, link);
  assert(remaining);
  u->ISR = 0;
}
static void peer(neo_runtime *r, neo_runtime *sender, uint32_t ms) {
  uint8_t frame[NEO_PEER_BYTES];
  neo_runtime_peer_encode(sender, frame, ms);
  rx(r, true, frame, sizeof(frame));
  assert(atomic_load(&r->peer_pending));
}
static void put32(uint8_t *p, uint32_t value) {
  for (unsigned i = 0; i < 4; i++)
    p[i] = (uint8_t)(value >> (8u * i));
}
static void command(neo_runtime *r, uint8_t opcode, uint32_t sequence,
                    uint32_t value) {
  uint8_t p[16] = {0xa5, 1, opcode, 4};
  put32(p + 4, sequence);
  put32(p + 8, value);
  uint16_t crc = neo_crc16(p, 14);
  p[14] = (uint8_t)crc;
  p[15] = (uint8_t)(crc >> 8);
  rx(r, false, p, sizeof(p));
  assert(atomic_load(&r->command_pending));
}
int main(void) {
  _Static_assert(NEO_PRIORITY_SYSTICK < NEO_PRIORITY_ADC_DMA,
                 "Epoch increment cannot be preempted by ADC DMA");
  uint32_t now_ms, now_us;
  assert(!neo_runtime_time_snapshot(9, 0, 1, 1u << 26, 9, &now_ms, &now_us));
  assert(!neo_runtime_time_snapshot(9, 0, 127999, 0, 10, &now_ms, &now_us));
  assert(neo_runtime_time_snapshot(9, 1u << 26, 127999, 1u << 26, 9, &now_ms,
                                   &now_us));
  assert(now_ms == 10 && now_us == 10000);
  assert(neo_runtime_time_snapshot(10, 0, 127871, 0, 10, &now_ms, &now_us));
  assert(now_ms == 10 && now_us == 10001);
  registers v;
  neo_hw h;
  neo_runtime r, sender = {0};
  neo_calibration c = model();
  uint16_t raw[NEO_ADC_MAX];
  raw_values(&c, raw, 25);
  assert(neo_calibration_valid(&c, NEO_DOMAIN ? NEO_HV : NEO_LV,
                               NEO_ADC_BINDING_COUNT, true));
  assert(!neo_calibration_valid(&c, NEO_DOMAIN ? NEO_HV : NEO_LV,
                                NEO_ADC_BINDING_COUNT, false));
  neo_calibration broken = c;
  broken.gain_q16[0]++;
  assert(!neo_calibration_valid(&broken, NEO_DOMAIN ? NEO_HV : NEO_LV,
                                NEO_ADC_BINDING_COUNT, true));
  setup(&v, &h, &r, &neo_factory_calibration, false);
  inject(&r, &v, raw, 25);
  assert(!r.sample.valid && !r.control.armed &&
         (r.errors & NEO_RT_CALIBRATION));
  command(&r, 4, 1, 1000000);
  inject(&r, &v, raw, 50);
  command(&r, 1, 2, 0);
  inject(&r, &v, raw, 75);
  assert(!r.control.armed && !r.control.request.permit);

  setup(&v, &h, &r, &c, true);
  sender.domain = NEO_DOMAIN ? NEO_LV : NEO_HV;
  sender.sample = (neo_sample){.valid = true,
                               .synchronized = true,
                               .grid_synced = true,
                               .pv_mask = 15,
                               .pv_mv = {30000, 30000, 30000, 30000},
                               .pv_ma = {5000, 5000, 5000, 5000},
                               .lv_bus_mv = 80000,
                               .hv_bus_mv = 420000,
                               .grid_rms_mv = 230000,
                               .grid_rms_ma = 3000,
                               .grid_millihz = 50000,
                               .temperature_mc = 25000};
  sender.control.request.permit = true;
  sender.permission_mw = 540000;
  sender.upstream_limit_mw = 540000;
  uint32_t period = NEO_DOMAIN ? 25u : 20u;
  /* Explicit live-zero host AFE scenario: legitimate0A/0V is raw128,
   * whereas wire/ADC rail0 remains a fault. This is not a physical calibration.
   */
  neo_runtime dark_sender = sender;
  for (unsigned i = 0; i < 4; i++)
    dark_sender.sample.pv_ma[i] = 0;
  dark_sender.sample.lv_bus_mv = dark_sender.sample.hv_bus_mv = 0;
  dark_sender.permission_mw = 1944000;
  dark_sender.upstream_limit_mw = 350000;
  peer(&r, &dark_sender, 0);
  command(&r, 4, 1, 1000000);
  for (uint32_t us = period; us <= 3100000u; us += period) {
    if (us % 10000u == 0)
      peer(&r, &dark_sender, us / 1000u);
    if (us == period * 2u)
      command(&r, 1, 2, 0);
    raw_values(&c, raw, us);
    raw[NEO_ADC_BUS_SENSE_INDEX] = code(&c, NEO_ADC_BUS_SENSE_INDEX, 0);
#if NEO_DOMAIN == 0
    for (unsigned channel = 0; channel < 4; channel++)
      raw[channel + 4] = code(&c, channel + 4, 0);
    raw[NEO_ADC_PSFB_I_SENSE_INDEX] = code(&c, NEO_ADC_PSFB_I_SENSE_INDEX, 0);
#else
    raw[NEO_ADC_DC_I_SENSE_INDEX] = code(&c, NEO_ADC_DC_I_SENSE_INDEX, 0);
#endif
    inject(&r, &v, raw, us);
    drain(&r, false);
    drain(&r, true);
    if (us == period * 2u)
      assert(r.control.armed && r.sample.valid);
    assert(r.control.state != NEO_RUN && r.shadow_enable_mask == 0);
  }
  assert((r.control.faults & NEO_START_TIMEOUT) && !r.control.armed);
  setup(&v, &h, &r, &c, true);
  bool compare_changed = false;
  for (uint32_t us = period; us <= 1400000u; us += period) {
    if (us % 10000u == 0)
      peer(&r, &sender, us / 1000u);
    if (us == 600000u)
      command(&r, 4, 1, 1000000);
    if (us == 601000u)
      command(&r, 1, 2, 0);
#if NEO_DOMAIN == 1
    if (us == 1200000u)
      command(&r, 7, 3, 1500000);
    if (us == 1300000u)
      command(&r, 7, 4, (uint32_t)(-1500000));
#endif
    raw_values(&c, raw, us);
#if NEO_DOMAIN == 0
    if (us >= 800000u)
      for (unsigned channel = 0; channel < 4; channel++)
        raw[channel] = code(&c, channel, 33000);
#endif
    inject(&r, &v, raw, us);
#if NEO_DOMAIN == 1
    if (us == 1210000u)
      assert(r.control.reactive_mvar == 1500000 && r.grid_output[10] > 1499);
    if (us == 1310000u)
      assert(r.control.reactive_mvar == -1500000 && r.grid_output[10] < -1499);
#endif
    drain(&r, false);
    drain(&r, true);
#if NEO_DOMAIN == 0
    for (unsigned channel = 0; channel < 4; channel++) {
      if (r.shadow_enable_mask & (3u << (channel * 2u))) {
        uint32_t high = (uint32_t)((1.0f - r.lv_output[channel]) *
                                   v.t.sTimerxRegs[channel].PERxR);
        assert(v.t.sTimerxRegs[channel].CMP1xR == high);
        assert(r.lv_output[channel] > 0);
      }
    }
    assert(v.t.sTimerxRegs[5].CMP2xR - v.t.sTimerxRegs[5].CMP1xR ==
           v.t.sTimerxRegs[5].PERxR / 2u);
    if (v.t.sTimerxRegs[5].CMP1xR > 256u && (r.shadow_enable_mask & 0xf00u))
      compare_changed = true;
#else
    uint32_t total = v.t.sTimerxRegs[0].CMP1xR + v.t.sTimerxRegs[1].CMP1xR;
    assert(total <= v.t.sTimerxRegs[0].PERxR &&
           total + 1u >= v.t.sTimerxRegs[0].PERxR);
    if (v.t.sTimerxRegs[0].CMP1xR != v.t.sTimerxRegs[0].PERxR / 2u &&
        r.shadow_enable_mask)
      compare_changed = true;
#endif
  }
  assert(r.calibration_valid && r.sample.valid && r.peer.valid &&
         r.control.armed);
  assert(r.control.state == NEO_RUN && r.control.request.power_limit_mw > 0);
  assert(compare_changed && r.errors == 0);
#if NEO_DOMAIN == 0
  assert(r.permission_mw > r.observed_pv_mw && r.observed_pv_mw > 600000);
#endif
#if NEO_DOMAIN == 1
  assert(r.grid.locked && !r.grid.tripped && r.grid_output[4] > .5f);
  assert(r.delivered_mw > 400000 && r.delivered_mw < 430000);
  assert(r.permission_mw == 540000 && r.delivered_mw != r.permission_mw);
#endif
  uint32_t received = r.peer.received_ms;
  uint8_t frame[NEO_PEER_BYTES];
  neo_runtime_peer_encode(&sender, frame, 1400);
  frame[50] ^= 1;
  rx(&r, true, frame, sizeof(frame));
  assert(!atomic_load(&r.peer_pending));
  sender.peer_tx_sequence = r.peer.sequence - 1;
  peer(&r, &sender, 1401);
  raw_values(&c, raw, 1400025);
  inject(&r, &v, raw, 1400025);
  assert(r.peer.received_ms ==
         received); /* Duplicate sequence cannot refresh freshness. */
  v.g[4].IDR = 0;
  inject(&r, &v, raw, 1400050);
  assert((r.control.faults & NEO_PEER) && !r.control.armed &&
         !r.control.request.permit);

  setup(&v, &h, &r, &c, true);
  raw_values(&c, raw, period);
  raw[0] = 4095;
  inject(&r, &v, raw, period);
  assert((r.errors & NEO_RT_ADC) && (r.control.faults & NEO_SENSOR));
#if NEO_DOMAIN == 1
  setup(&v, &h, &r, &c, true);
  raw_values(&c, raw, period);
  raw[NEO_ADC_DC_I_SENSE_INDEX] = c.offset[NEO_ADC_DC_I_SENSE_INDEX] - 1;
  inject(&r, &v, raw, period);
  assert((r.errors & NEO_RT_ADC) && (r.control.faults & NEO_SENSOR));
#else
  setup(&v, &h, &r, &c, true);
  raw_values(&c, raw, period);
  raw[NEO_ADC_PSFB_I_SENSE_INDEX] = c.offset[NEO_ADC_PSFB_I_SENSE_INDEX] - 1;
  inject(&r, &v, raw, period);
  assert((r.errors & NEO_RT_ADC) && (r.control.faults & NEO_SENSOR));
#endif
  setup(&v, &h, &r, &c, true);
  v.dc.ISR = DMA_ISR_HTIF1 | DMA_ISR_TCIF1;
  neo_runtime_dma_irq(&r, 1, 1000);
  assert((r.errors & NEO_RT_OVERRUN) && (r.control.faults & NEO_TIMING));
  setup(&v, &h, &r, &c, true);
  v.dc.ISR = DMA_ISR_TEIF1;
  neo_runtime_dma_irq(&r, 1, 1000);
  assert(r.control.faults & NEO_SENSOR);
  setup(&v, &h, &r, &c, true);
  v.a.ISR = ADC_ISR_OVR;
  neo_runtime_dma_irq(&r, 1, 1000);
  assert(r.control.faults & NEO_TIMING);
  setup(&v, &h, &r, &c, true);
  neo_runtime_finish_isr(&r, r.deadline_cycles + 1);
  assert((r.errors & NEO_RT_DEADLINE) && (r.control.faults & NEO_TIMING));
  v.g[3].IDR = 0;
  raw_values(&c, raw, period);
  raw[NEO_ADC_BUS_SENSE_INDEX] =
      code(&c, NEO_ADC_BUS_SENSE_INDEX, NEO_DOMAIN ? 50000 : 5000);
  command(&r, 3, 1, 0);
  inject(&r, &v, raw, period);
  assert(!r.sample.valid && (r.control.faults & NEO_TIMING) &&
         !r.control.request.permit);
  command(&r, 1, 2, 0);
  inject(&r, &v, raw, period * 2u);
  assert(!r.control.armed && !r.sample.valid);
  setup(&v, &h, &r, &c, true);
  neo_runtime_check_progress(&r, 3);
  assert(r.control.faults & NEO_TIMING);
  setup(&v, &h, &r, &c, true);
  for (unsigned i = 0; i < 300; i++) {
    v.u[1].ISR = USART_ISR_RXNE_RXFNE;
    v.u[1].RDR = 0;
    neo_runtime_uart_irq(&r, true);
  }
  assert(atomic_load(&r.link_uart.errors) > 0);
  puts("{\"status\":\"passed\",\"factory_invalid_keeps_off\":true,\"model_"
       "requires_explicit_host_flag\":true,\"calibration_crc\":true,\"ping_"
       "pong_dma_to_control_and_compare\":true,\"uart_irq_mailbox\":true,"
       "\"peer_crc_replay_and_permit_loss\":true,\"adc_rails_and_dc_negative\":"
       "true,\"dma_overrun_transfer_error_adc_overrun\":true,\"deadline_and_"
       "progress_latch\":true,\"systick_wrap_and_epoch_snapshot\":true,\"live_"
       "zero_adc_voc_probe_and_dark_timeout\":true,\"fatal_runtime_clear_"
       "requires_reset\":true,\"duty_polarity_and_psfb_phase_transport\":true,"
       "\"permission_and_measurements_distinct\":true,\"physical_outputs_"
       "always_disabled\":true,\"arm_execution_time_measured\":false,"
       "\"hardware_adc_or_pwm_emulated\":false}");
  return 0;
}
