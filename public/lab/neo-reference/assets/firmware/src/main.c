#include "neo_runtime.h"
#ifndef NEO_DOMAIN
#error "Select NEO_DOMAIN=0(LV) or1(HV)"
#endif
uint32_t SystemCoreClock = 16000000u;
static volatile uint32_t milliseconds;
static neo_hw board = {.rcc = RCC,
                       .pwr = PWR,
                       .flash = FLASH,
                       .watchdog = IWDG,
                       .gpio = {GPIOA, GPIOB, GPIOC, GPIOD, GPIOE, GPIOF},
                       .hrtim = HRTIM1,
                       .adc = ADC1,
                       .adc_common = ADC12_COMMON,
                       .dma_controller = DMA1,
                       .dma = DMA1_Channel1,
                       .dmamux = DMAMUX1_Channel0,
                       .debug = USART3,
                       .link = USART2};
static neo_runtime runtime;
volatile neo_control neo_debug_control;
volatile uint32_t neo_debug_isr_cycles, neo_debug_runtime_errors, neo_debug_adc_frames;
#define REG32(address) (*(volatile uint32_t *)(uintptr_t)(address))
void SysTick_Handler(void) { milliseconds++; }
void Fatal_Handler(void) {
    for (;;) {
        neo_hw_force_off(&board);
        __asm volatile("wfi");
    }
}
static uint32_t timestamp(uint32_t *now_ms) {
    uint32_t ms_before, pending_before, value, pending_after, ms_after, now_us;
    do {
        ms_before = milliseconds;
        pending_before = REG32(0xe000ed04u);
        value = REG32(0xe000e018u);
        pending_after = REG32(0xe000ed04u);
        ms_after = milliseconds;
    } while (!neo_runtime_time_snapshot(ms_before, pending_before, value, pending_after, ms_after,
                                        now_ms, &now_us));
    return now_us;
}
void DMA1_Channel1_IRQHandler(void) {
    uint32_t start = REG32(0xe0001004u);
    uint32_t now_ms;
    uint32_t now_us = timestamp(&now_ms);
    neo_runtime_dma_irq(&runtime, now_ms, now_us);
    neo_runtime_finish_isr(&runtime, REG32(0xe0001004u) - start);
}
void USART2_IRQHandler(void) { neo_runtime_uart_irq(&runtime, true); }
void USART3_IRQHandler(void) { neo_runtime_uart_irq(&runtime, false); }
static void enable_irq(unsigned irq, uint8_t priority) {
    ((volatile uint8_t *)0xe000e400u)[irq] = priority;
    REG32(0xe000e280u + 4u * (irq / 32u)) = 1u << (irq % 32u); /* Clear pending. */
    REG32(0xe000e100u + 4u * (irq / 32u)) = 1u << (irq % 32u);
}
int main(void) {
    __asm volatile("cpsid i" ::: "memory");
    if (!neo_hw_init(&board, (enum neo_domain)NEO_DOMAIN))
        Fatal_Handler();
    SystemCoreClock = NEO_CPU_HZ;
    /* Factory record is invalid. No physical ADC units/READY/arming are fabricated. */
    neo_runtime_init(&runtime, &board, (enum neo_domain)NEO_DOMAIN, &neo_factory_calibration, false,
                     0);
    REG32(0xe000edfc) |= 1u << 24; /* CoreDebug DEMCR.TRCENA. */
    REG32(0xe0001004) = 0;
    REG32(0xe0001000) |= 1u; /* DWT.CYCCNTENA; measured budget is observable in RAM. */
    REG32(0xe000ed20) = (REG32(0xe000ed20) & 0x00ffffffu) | NEO_PRIORITY_SYSTICK << 24;
    REG32(0xe000e014u) = NEO_CPU_HZ / 1000u - 1u;
    REG32(0xe000e018u) = 0;
    REG32(0xe000e010u) = 7;
    enable_irq(DMA1_Channel1_IRQn, NEO_PRIORITY_ADC_DMA);
    enable_irq(USART2_IRQn, NEO_PRIORITY_UART);
    enable_irq(USART3_IRQn, NEO_PRIORITY_UART);
    if (!neo_hw_watchdog_start(&board))
        Fatal_Handler();
    neo_hw_start_acquisition(&board, (enum neo_domain)NEO_DOMAIN);
    __asm volatile("cpsie i" ::: "memory");
    uint32_t previous_watchdog_ms = 0, previous_frames = 0;
    for (;;) {
        neo_runtime_service(&runtime); /* Fixed parser budget, no blocking UART transmit. */
        __asm volatile("cpsid i" ::: "memory");
        uint32_t now = milliseconds;
        neo_runtime_check_progress(&runtime, now);
        neo_debug_control = runtime.control;
        neo_debug_isr_cycles = runtime.max_isr_cycles;
        neo_debug_runtime_errors = runtime.errors;
        neo_debug_adc_frames = runtime.frames;
        if (now - previous_watchdog_ms >= 100u) {
            if (runtime.frames != previous_frames &&
                !(runtime.errors & (NEO_RT_OVERRUN | NEO_RT_DEADLINE)))
                IWDG->KR = 0xaaaa;
            previous_frames = runtime.frames;
            previous_watchdog_ms = now;
        }
        __asm volatile("cpsie i" ::: "memory");
        __asm volatile("wfi");
    }
}
