#include <libopencm3/cm3/systick.h>
#include <libopencm3/stm32/adc.h>
#include <libopencm3/stm32/gpio.h>
#include <libopencm3/stm32/iwdg.h>
#include <libopencm3/stm32/rcc.h>
#include "hardware.h"
#include "policy.h"

_Static_assert(BF_CLOCK_HZ == 8000000 && BF_ADC_COUNT == 1 && BF_ADC0_CHANNEL == 0,
               "Unexpected PIR carrier clock or ADC contract");
_Static_assert(BF_ADC0_PORT == GPIOA && BF_ADC0_PIN == 0 &&
               BF_CONTROL_PORT == GPIOB && BF_CONTROL_PIN == 0,
               "Unexpected PIR carrier pin contract");
enum { OUTPUT_LEASE_MS = 10, POLL_ATTEMPTS = 1000000 };

volatile uint16_t last_adc_samples[BF_ADC_COUNT];
static volatile uint32_t milliseconds;
static volatile uint32_t output_refresh;
static volatile uint32_t output_start;
static volatile bool output_enabled;
static pir_policy policy;

static void output_low(void) {
    GPIO_BSRR(BF_CONTROL_PORT) = 1U << (BF_CONTROL_PIN + 16U);
    output_enabled = false;
}

_Noreturn void Fault_Handler(void) {
    __asm__ volatile("cpsid i" ::: "memory");
    RCC_AHBENR |= RCC_AHBENR_GPIOBEN;
    (void)RCC_AHBENR;
    output_low();
    for (;;) {}
}

void SysTick_Handler(void) {
    ++milliseconds;
    if (output_enabled && (milliseconds - output_refresh >= OUTPUT_LEASE_MS ||
                           milliseconds - output_start >= PIR_MAX_ON_MS)) {
        output_low();
    }
}

static void wait_for(volatile uint32_t *reg, uint32_t mask, uint32_t value) {
    for (unsigned attempt = 0; attempt < POLL_ATTEMPTS; ++attempt) {
        if ((*reg & mask) == value) return;
    }
    Fault_Handler();
}

static void initialize(void) {
    RCC_AHBENR |= RCC_AHBENR_GPIOAEN | RCC_AHBENR_GPIOBEN;
    (void)RCC_AHBENR;
    output_low();
    GPIO_MODER(BF_CONTROL_PORT) =
        (GPIO_MODER(BF_CONTROL_PORT) & ~(3U << (2U * BF_CONTROL_PIN))) |
        (1U << (2U * BF_CONTROL_PIN));
    GPIO_MODER(BF_ADC0_PORT) |= 3U << (2U * BF_ADC0_PIN);

    RCC_CR |= RCC_CR_HSION;
    wait_for(&RCC_CR, RCC_CR_HSIRDY, RCC_CR_HSIRDY);
    RCC_CFGR = 0;
    wait_for(&RCC_CFGR, RCC_CFGR_SWS, 0);

    RCC_CSR |= RCC_CSR_LSION;
    wait_for(&RCC_CSR, RCC_CSR_LSIRDY, RCC_CSR_LSIRDY);
    IWDG_KR = IWDG_KR_START;
    IWDG_KR = IWDG_KR_UNLOCK;
    IWDG_PR = IWDG_PR_DIV32;
    IWDG_RLR = 624U;
    wait_for(&IWDG_SR, 3U, 0);
    IWDG_KR = IWDG_KR_RESET;

    RCC_APB2ENR |= RCC_APB2ENR_ADCEN;
    RCC_CR2 |= RCC_CR2_HSI14ON;
    wait_for(&RCC_CR2, RCC_CR2_HSI14RDY, RCC_CR2_HSI14RDY);
    ADC_CR(ADC1) = ADC_CR_ADCAL;
    wait_for(&ADC_CR(ADC1), ADC_CR_ADCAL, 0);
    /* RM0360 requires four ADC clocks between calibration and enabling ADEN. */
    for (unsigned cycle = 0; cycle < 8U; ++cycle) __asm__ volatile("nop");
    ADC_CFGR1(ADC1) = 0;
    ADC_CFGR2(ADC1) = 0;
    ADC_SMPR(ADC1) = 7U;
    ADC_CHSELR(ADC1) = BF_ADC_MASK;
    ADC_ISR(ADC1) = ADC_ISR_ADRDY;
    ADC_CR(ADC1) |= ADC_CR_ADEN;
    wait_for(&ADC_ISR(ADC1), ADC_ISR_ADRDY, ADC_ISR_ADRDY);

    STK_RVR = BF_CLOCK_HZ / 1000U - 1U;
    STK_CVR = 0;
    STK_CSR = STK_CSR_CLKSOURCE_AHB | STK_CSR_TICKINT | STK_CSR_ENABLE;
}

static uint16_t acquire(void) {
    ADC_ISR(ADC1) = ADC_ISR_EOC | ADC_ISR_EOS | ADC_ISR_OVR;
    ADC_CR(ADC1) |= ADC_CR_ADSTART;
    wait_for(&ADC_ISR(ADC1), ADC_ISR_EOC, ADC_ISR_EOC);
    if (ADC_ISR(ADC1) & ADC_ISR_OVR) Fault_Handler();
    return (uint16_t)ADC_DR(ADC1);
}

int main(void) {
    initialize();
    uint32_t sampled_at = milliseconds;
    (void)pir_step(&policy, sampled_at, PIR_INDETERMINATE);
    for (;;) {
        uint32_t now = milliseconds;
        if (now == sampled_at) continue;
        if (now - sampled_at != 1U) Fault_Handler();
        sampled_at = now;
        last_adc_samples[0] = acquire();
        bool active = pir_step(&policy, now, pir_classify_sample(last_adc_samples[0]));

        __asm__ volatile("cpsid i" ::: "memory");
        if (milliseconds != now) Fault_Handler();
        if (active) {
            output_refresh = now;
            output_start = policy.active_at;
            GPIO_BSRR(BF_CONTROL_PORT) = 1U << BF_CONTROL_PIN;
            output_enabled = true;
        } else {
            output_low();
        }
        IWDG_KR = IWDG_KR_RESET;
        __asm__ volatile("cpsie i" ::: "memory");
    }
}
