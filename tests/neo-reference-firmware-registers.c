#include "board-contract.h"
#include "neo_hw.h"
#include <assert.h>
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
  DMA_TypeDef controller;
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
static neo_hw bind(registers *r) {
  neo_hw h = {.rcc = &r->r,
              .pwr = &r->p,
              .flash = &r->f,
              .watchdog = &r->watchdog,
              .hrtim = &r->t,
              .adc = &r->a,
              .adc_common = &r->ac,
              .dma_controller = &r->controller,
              .dma = &r->d,
              .dmamux = &r->mux,
              .debug = &r->u[0],
              .link = &r->u[1],
              .poll = progress};
  for (unsigned i = 0; i < 6; i++)
    h.gpio[i] = &r->g[i];
  return h;
}
int main(void) {
  registers r;
  memset(&r, 0, sizeof(r));
  neo_hw h = bind(&r);
  assert(neo_hw_init(&h, NEO_DOMAIN == 0 ? NEO_LV : NEO_HV));
  assert(h.initialized && !h.error);
  assert(neo_hw_watchdog_start(&h));
  assert(r.watchdog.KR == 0xaaaa && r.watchdog.PR == 6 &&
         r.watchdog.RLR == 249);
  assert((r.r.CFGR & RCC_CFGR_SWS) == RCC_CFGR_SWS_PLL);
  assert((r.r.PLLCFGR & RCC_PLLCFGR_PLLN) == 64u << RCC_PLLCFGR_PLLN_Pos);
  assert(r.t.sCommonRegs.ODISR == 0xfff && r.t.sCommonRegs.OENR == 0);
  assert(r.t.sCommonRegs.FLTINR1 ==
         (HRTIM_FLTINR1_FLT1E | HRTIM_FLTINR1_FLT1LCK));
  assert(r.t.sCommonRegs.FLTINR3 == 0);
  unsigned count = NEO_DOMAIN == 0 ? 6 : 2;
  for (unsigned i = 0; i < count; i++) {
    HRTIM_Timerx_TypeDef *t = &r.t.sTimerxRegs[i];
    unsigned hz = NEO_DOMAIN ? 40000 : i < 4 ? 250000 : 100000;
    assert(t->PERxR == (NEO_CPU_HZ / hz) * (NEO_DOMAIN ? 16u : 32u));
    assert(t->OUTxR & HRTIM_OUTR_DTEN);
    assert(t->FLTxR & HRTIM_FLTR_FLT1EN);
    uint32_t n = t->DTxR & HRTIM_DTR_DTR;
    uint64_t ns = (uint64_t)n * 1000000000u / (NEO_CPU_HZ * 8ull);
    assert(ns >= (NEO_DOMAIN == 0 && i < 4 ? 150u : 200u));
    assert(t->TIMxCR & HRTIM_TIMCR_TREPU);
    if (NEO_DOMAIN == 0 && i == 5) {
      assert(t->SETx1R == HRTIM_SET1R_CMP1 && t->RSTx1R == HRTIM_RST1R_CMP2);
      assert(t->CMP2xR - t->CMP1xR == t->PERxR / 2u);
    } else
      assert(t->CMP1xR == t->PERxR / 2u);
  }
  if (!NEO_DOMAIN) {
    assert(((r.g[2].AFR[1] >> 0) & 15u) == 3);
    assert(((r.g[2].AFR[1] >> 4) & 15u) == 3);
    assert(((r.g[2].AFR[0] >> 24) & 15u) == 13);
  }
  assert(((r.a.CFGR & ADC_CFGR_EXTSEL) >> ADC_CFGR_EXTSEL_Pos) == 21);
  assert(r.a.CFGR & ADC_CFGR_DMAEN);
  assert(r.d.CNDTR == (NEO_DOMAIN ? 10u : 22u));
  for (unsigned i = 0; i < NEO_ADC_BINDING_COUNT; i++) {
    uint32_t reg = i < 4 ? r.a.SQR1 : i < 9 ? r.a.SQR2 : r.a.SQR3;
    unsigned shift = i < 4   ? 6u * (i + 1u)
                     : i < 9 ? 6u * (i - 4u)
                             : 6u * (i - 9u);
    assert(((reg >> shift) & 31u) == neo_adc_bindings[i].channel);
    unsigned pin = neo_adc_bindings[i].pin;
    assert(((r.g[neo_adc_bindings[i].port].MODER >> (2u * pin)) & 3u) == 3u);
  }
  assert(r.mux.CCR == 5);
  assert(r.t.sCommonRegs.ADC1R == HRTIM_ADC1R_AD1MC1);
  neo_control c;
  neo_init(&c, NEO_DOMAIN ? NEO_HV : NEO_LV, 0);
  c.request.bridge = c.request.relay = c.request.boost = c.request.psfb =
      c.request.permit = true;
  neo_hw_apply(&h, &c);
  assert(r.t.sCommonRegs.OENR == 0);
  assert(r.g[3].BSRR == ((1u << 2 | 1u << 4 | 1u << 7) << 16));
  memset(&r, 0, sizeof(r));
  h = bind(&r);
  h.poll = 0;
  assert(!neo_hw_init(&h, NEO_DOMAIN ? NEO_HV : NEO_LV));
  assert(h.error && r.t.sCommonRegs.ODISR == 0xfff &&
         r.t.sCommonRegs.OENR == 0);
  puts("{\"status\":\"passed\",\"clock_gpio_hrtim_adc_dma_uart_register_"
       "configuration\":true,"
       "\"default_off_under_run_request\":true,\"clock_failure_off\":true,"
       "\"pc8_pc9_af3\":true,"
       "\"async_fault_unblanked\":true,\"hardware_peripheral_emulation\":"
       "false}");
  return 0;
}
