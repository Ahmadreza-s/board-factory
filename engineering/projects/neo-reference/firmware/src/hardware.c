#include "board-contract.h"
#include "neo_hw.h"
#include <stddef.h>

_Static_assert(offsetof(HRTIM_TypeDef, sCommonRegs) == 0x380, "ST HRTIM register layout");
_Static_assert(offsetof(HRTIM_Timerx_TypeDef, DTxR) == 0x38, "ST deadtime register layout");
_Static_assert(offsetof(ADC_TypeDef, DR) == 0x40, "ST ADC data register layout");
static bool wait_bits(neo_hw *h, volatile uint32_t *r, uint32_t mask, uint32_t wanted) {
    for (unsigned i = 0; i < 100000; i++) {
        if ((*r & mask) == wanted)
            return true;
        if (h->poll)
            h->poll(h);
    }
    h->error |= 1u;
    neo_hw_force_off(h);
    return false;
}
static void gpio_mode(GPIO_TypeDef *g, unsigned pin, unsigned mode, unsigned pull, unsigned af) {
    g->MODER = (g->MODER & ~(3u << (pin * 2))) | mode << (pin * 2);
    g->PUPDR = (g->PUPDR & ~(3u << (pin * 2))) | pull << (pin * 2);
    if (mode == 2)
        g->AFR[pin / 8] = (g->AFR[pin / 8] & ~(15u << ((pin % 8) * 4))) | af << ((pin % 8) * 4);
}
void neo_hw_force_off(neo_hw *h) {
    h->gpio[3]->BSRR = (uint32_t)((1u << 2) | (1u << 4) | (1u << 7)) << 16;
    h->hrtim->sCommonRegs.ODISR = 0xfffu;
    h->hrtim->sCommonRegs.OENR = 0;
}
bool neo_hw_init(neo_hw *h, enum neo_domain domain) {
    h->initialized = false;
    h->rcc->AHB2ENR |= RCC_AHB2ENR_GPIOAEN | RCC_AHB2ENR_GPIOBEN | RCC_AHB2ENR_GPIOCEN |
                       RCC_AHB2ENR_GPIODEN | RCC_AHB2ENR_GPIOEEN | RCC_AHB2ENR_GPIOFEN;
    h->rcc->APB2ENR |= RCC_APB2ENR_HRTIM1EN;
    (void)h->rcc->AHB2ENR;
    (void)h->rcc->APB2ENR;
    neo_hw_force_off(h); /* Latch low BEFORE changing output mode or clocks. */
    gpio_mode(h->gpio[3], 2, 1, 2, 0);
    if (domain == NEO_HV)
        gpio_mode(h->gpio[3], 4, 1, 2, 0);
    gpio_mode(h->gpio[3], 7, 1, 2, 0);
    gpio_mode(h->gpio[3], 3, 0, 2, 0);
    gpio_mode(h->gpio[4], 0, 0, 2, 0);
    h->rcc->APB1ENR1 |= RCC_APB1ENR1_PWREN;
    h->pwr->CR1 = (h->pwr->CR1 & ~PWR_CR1_VOS) | PWR_CR1_VOS_0;
    h->pwr->CR5 |= PWR_CR5_R1MODE;
    if (!wait_bits(h, &h->pwr->SR2, PWR_SR2_VOSF, 0))
        return false;
    h->rcc->CR |= RCC_CR_HSION;
    if (!wait_bits(h, &h->rcc->CR, RCC_CR_HSIRDY, RCC_CR_HSIRDY))
        return false;
    h->rcc->CFGR = (h->rcc->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_HSI;
    if (!wait_bits(h, &h->rcc->CFGR, RCC_CFGR_SWS, RCC_CFGR_SWS_HSI))
        return false;
    h->rcc->CR &= ~RCC_CR_PLLON;
    if (!wait_bits(h, &h->rcc->CR, RCC_CR_PLLRDY, 0))
        return false;
    h->flash->ACR = FLASH_ACR_LATENCY_4WS;
    /* HSI16 /4 *64 /2 =128MHz. Range1 normal, conservative4WS. */
    h->rcc->PLLCFGR = RCC_PLLCFGR_PLLSRC_HSI | (3u << RCC_PLLCFGR_PLLM_Pos) |
                      (64u << RCC_PLLCFGR_PLLN_Pos) | RCC_PLLCFGR_PLLREN;
    h->rcc->CR |= RCC_CR_PLLON;
    if (!wait_bits(h, &h->rcc->CR, RCC_CR_PLLRDY, RCC_CR_PLLRDY))
        return false;
    h->rcc->CFGR =
        (h->rcc->CFGR & ~(RCC_CFGR_SW | RCC_CFGR_HPRE | RCC_CFGR_PPRE1 | RCC_CFGR_PPRE2)) |
        RCC_CFGR_SW_PLL;
    if (!wait_bits(h, &h->rcc->CFGR, RCC_CFGR_SWS, RCC_CFGR_SWS_PLL))
        return false;
    for (unsigned i = 0; i < NEO_PWM_BINDING_COUNT; i++) {
        const neo_pin_binding *p = &neo_pwm_bindings[i];
        gpio_mode(h->gpio[p->port], p->pin, 2, 2, p->af);
    }
    gpio_mode(h->gpio[0], 12, 2, 2, 13); /* FAULT1 active low; no healthy driver means trip. */
    h->hrtim->sCommonRegs.DLLCR = HRTIM_DLLCR_CAL | HRTIM_DLLCR_CALEN;
    if (!wait_bits(h, &h->hrtim->sCommonRegs.ISR, HRTIM_ISR_DLLRDY, HRTIM_ISR_DLLRDY))
        return false;
    h->hrtim->sCommonRegs.FLTINR1 = HRTIM_FLTINR1_FLT1E | HRTIM_FLTINR1_FLT1LCK;
    h->hrtim->sCommonRegs.FLTINR3 =
        0; /* Zero filter and zero blanking: asynchronous trip is never masked. */
    unsigned count = domain == NEO_LV ? 6 : 2;
    for (unsigned i = 0; i < count; i++) {
        HRTIM_Timerx_TypeDef *t = &h->hrtim->sTimerxRegs[i];
        uint32_t hz = domain == NEO_HV ? 40000 : i < 4 ? 250000 : 100000;
        uint32_t mul = domain == NEO_HV ? 16 : 32, dead_ns = domain == NEO_LV && i < 4 ? 150 : 200;
        t->TIMxCR =
            HRTIM_TIMCR_CONT | HRTIM_TIMCR_PREEN | HRTIM_TIMCR_TREPU | (mul == 16 ? 1u : 0u);
        t->PERxR = (NEO_CPU_HZ / hz) * mul;
        t->REPxR = 0;
        t->CMP1xR = t->PERxR / 2u;
        t->CMP2xR = t->PERxR / 4u;
        t->SETx1R = HRTIM_SET1R_PER;
        t->RSTx1R = HRTIM_RST1R_CMP1;
        t->SETx2R = HRTIM_SET2R_CMP1;
        t->RSTx2R = HRTIM_RST2R_PER;
        if (domain == NEO_LV && i == 5u) {
            /* PSFB legB50% is phase-shifted relative to legA; nochangeinduty. */
            t->CMP1xR = 256u;
            t->CMP2xR = 256u + t->PERxR / 2u;
            t->SETx1R = HRTIM_SET1R_CMP1;
            t->RSTx1R = HRTIM_RST1R_CMP2;
            t->SETx2R = HRTIM_SET2R_CMP2;
            t->RSTx2R = HRTIM_RST2R_CMP1;
        }
        /* RM0440:tDTG=tHRTIM/8 atDTPRSC0. Round UP,never below candidate. */
        uint32_t ticks =
            (uint32_t)(((uint64_t)dead_ns * NEO_CPU_HZ * 8u + 999999999u) / 1000000000u);
        t->DTxR = ticks | ticks << HRTIM_DTR_DTF_Pos | HRTIM_DTR_DTRLK | HRTIM_DTR_DTFLK;
        t->OUTxR = HRTIM_OUTR_DTEN | HRTIM_OUTR_IDLM1 | HRTIM_OUTR_IDLM2 | HRTIM_OUTR_FAULT1_1 |
                   HRTIM_OUTR_FAULT2_1;
        t->FLTxR = HRTIM_FLTR_FLT1EN;
    }
    h->hrtim->sCommonRegs.CR2 = (1u << (count + 1u)) - 1u; /* Loadinitialpreloads. */
    /* Master triggers a sequential ADC scan at50kHzLV /40kHzHV; not simultaneous sampling. */
    h->hrtim->sMasterRegs.MCR = HRTIM_MCR_CONT | 1u;
    h->hrtim->sMasterRegs.MPER = (NEO_CPU_HZ / (domain == NEO_LV ? 50000u : 40000u)) * 16u;
    h->hrtim->sMasterRegs.MCMP1R = h->hrtim->sMasterRegs.MPER / 2u;
    h->hrtim->sCommonRegs.ADC1R = HRTIM_ADC1R_AD1MC1;
    h->rcc->AHB2ENR |= RCC_AHB2ENR_ADC12EN;
    h->rcc->AHB1ENR |= RCC_AHB1ENR_DMA1EN | RCC_AHB1ENR_DMAMUX1EN;
    h->adc_common->CCR = 3u << ADC_CCR_CKMODE_Pos; /* HCLK/4=32MHz. */
    h->adc->CR = ADC_CR_ADVREGEN;
    for (volatile unsigned i = 0; i < 3000; i++) {
    } /* >=20us regulator startup at128MHz. */
    h->adc->CR |= ADC_CR_ADCAL;
    if (!wait_bits(h, &h->adc->CR, ADC_CR_ADCAL, 0))
        return false;
    h->adc->CFGR =
        ADC_CFGR_DMAEN | ADC_CFGR_DMACFG | (21u << ADC_CFGR_EXTSEL_Pos) | ADC_CFGR_EXTEN_0;
    unsigned scans = NEO_ADC_BINDING_COUNT;
    h->adc->SMPR1 = h->adc->SMPR2 = 0;
    h->adc->SQR1 = scans - 1u;
    h->adc->SQR2 = h->adc->SQR3 = h->adc->SQR4 = 0;
    for (unsigned i = 0; i < scans; i++) {
        const neo_adc_binding *binding = &neo_adc_bindings[i];
        unsigned ch = binding->channel;
        gpio_mode(h->gpio[binding->port], binding->pin, 3, 0, 0);
        if (ch <= 9)
            h->adc->SMPR1 |= 3u << (ch * 3u);
        else
            h->adc->SMPR2 |= 3u << ((ch - 10u) * 3u); /*24.5cycles:11x37/32MHz=12.72us*/
        if (i < 4)
            h->adc->SQR1 |= ch << (6u * (i + 1u));
        else if (i < 9)
            h->adc->SQR2 |= ch << (6u * (i - 4u));
        else
            h->adc->SQR3 |= ch << (6u * (i - 9u));
    }
    h->dma->CCR = 0;
    h->dma->CPAR = (uint32_t)(uintptr_t)&h->adc->DR;
    h->dma->CMAR = (uint32_t)(uintptr_t)h->samples;
    h->dma->CNDTR = scans * 2u;
    h->dmamux->CCR = 5u; /* RM0440 DMAMUX request5=ADC1. */
    h->dma_controller->IFCR = DMA_IFCR_CGIF1;
    h->dma->CCR = DMA_CCR_MINC | DMA_CCR_CIRC | DMA_CCR_PSIZE_0 | DMA_CCR_MSIZE_0 | DMA_CCR_HTIE |
                  DMA_CCR_TCIE | DMA_CCR_TEIE | DMA_CCR_EN;
    h->adc->ISR = ADC_ISR_ADRDY;
    h->adc->CR |= ADC_CR_ADEN;
    if (!wait_bits(h, &h->adc->ISR, ADC_ISR_ADRDY, ADC_ISR_ADRDY))
        return false;
    h->rcc->APB1ENR1 |= RCC_APB1ENR1_USART2EN | RCC_APB1ENR1_USART3EN;
    for (unsigned p = 5; p <= 9; p++)
        if (p != 7)
            gpio_mode(h->gpio[3], p, 2, 0, 7);
    h->debug->BRR = h->link->BRR = (NEO_CPU_HZ + 57600u) / 115200u;
    h->debug->CR1 = h->link->CR1 =
        USART_CR1_UE | USART_CR1_TE | USART_CR1_RE | USART_CR1_RXNEIE_RXFNEIE;
    h->debug->CR3 = h->link->CR3 = USART_CR3_EIE;
    h->initialized = true;
    neo_hw_force_off(h);
    return true;
}
void neo_hw_start_acquisition(neo_hw *h, enum neo_domain domain) {
    unsigned count = domain == NEO_LV ? 6u : 2u;
    h->dma_controller->IFCR = DMA_IFCR_CGIF1;
    h->adc->CR |= ADC_CR_ADSTART;
    /* Atomic start of master and configured PWM counters, after runtime/NVIC initialization. */
    h->hrtim->sMasterRegs.MCR |= HRTIM_MCR_MCEN | (((1u << count) - 1u) << 17u);
}
bool neo_hw_watchdog_start(neo_hw *h) {
    h->rcc->CSR |= RCC_CSR_LSION;
    if (!wait_bits(h, &h->rcc->CSR, RCC_CSR_LSIRDY, RCC_CSR_LSIRDY))
        return false;
    h->watchdog->KR = 0xcccc;
    h->watchdog->KR = 0x5555;
    h->watchdog->PR = 6; /* /256,250ticks:nominal2s@32kHzLSI; actualtolerancepending. */
    h->watchdog->RLR = 249;
    if (!wait_bits(h, &h->watchdog->SR, IWDG_SR_PVU | IWDG_SR_RVU | IWDG_SR_WVU, 0))
        return false;
    h->watchdog->KR = 0xaaaa;
    return true;
}
void neo_hw_apply(neo_hw *h, const neo_control *c) {
    (void)c;
    /* No path writes OENR or GPIO gate/relay high in this release, even with ARM asserted.
     * Physical ADC calibration, switching timing and power-stage stability remain unqualified.
     */
    neo_hw_force_off(h);
}
