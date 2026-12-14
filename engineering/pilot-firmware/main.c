/* Reviewed STM32F030K6 register adapter. Electrical behavior still needs bench evidence. */
#include <stdint.h>
#include <libopencm3/stm32/rcc.h>
#include <libopencm3/stm32/gpio.h>
#include <libopencm3/stm32/usart.h>
#include <libopencm3/stm32/adc.h>
#include <libopencm3/stm32/i2c.h>
#include "hardware.h"
#include "bf_app.h"
#include "bf_i2c.h"
#include "bf_adc.h"

#define SYST_CSR MMIO32(0xE000E010U)
#define SYST_RVR MMIO32(0xE000E014U)
#define SYST_CVR MMIO32(0xE000E018U)
#define IWDG_KR MMIO32(0x40003000U)
#define IWDG_PR MMIO32(0x40003004U)
#define IWDG_RLR MMIO32(0x40003008U)
#define IWDG_SR MMIO32(0x4000300CU)

#ifndef BF_DISABLE_INTERRUPTS
#define BF_DISABLE_INTERRUPTS() __asm__ volatile("cpsid i" ::: "memory")
#define BF_ENABLE_INTERRUPTS() __asm__ volatile("cpsie i" ::: "memory")
#define BF_HALT() do { for (;;) {} } while (0)
#endif

volatile uint16_t last_adc_samples[BF_ADC_COUNT];
static volatile uint32_t milliseconds, output_deadline;
static volatile uint8_t output_enabled;
static bf_app app;
static bf_tx_queue tx;

static void output_low(void) {
    GPIO_BSRR(BF_CONTROL_PORT) = 1U << (BF_CONTROL_PIN + 16U);
    output_enabled = 0;
}
void Fault_Handler(void) {
    BF_DISABLE_INTERRUPTS();
    RCC_AHBENR |= (1U << 17) | (1U << 18);
    output_low(); /* External R7 also pulls the control low while reset/high impedance. */
    BF_HALT(); /* Stop watchdog service; reset returns to a low output. */
}
void SysTick_Handler(void) {
    ++milliseconds;
    if (output_enabled && (int32_t)(milliseconds - output_deadline) >= 0) output_low();
}
static void outputs(void) {
    BF_DISABLE_INTERRUPTS();
    if (bf_output(&app, milliseconds)) {
        output_deadline = app.lease_deadline; output_enabled = 1;
        GPIO_BSRR(BF_CONTROL_PORT) = 1U << BF_CONTROL_PIN;
    } else output_low();
    BF_ENABLE_INTERRUPTS();
}
static void configure_pin(uint32_t port, uint32_t pin, uint32_t mode, uint32_t af) {
    GPIO_MODER(port) = (GPIO_MODER(port) & ~(3U << (2U * pin))) | (mode << (2U * pin));
    if (pin < 8U)
        GPIO_AFRL(port) = (GPIO_AFRL(port) & ~(15U << (4U * pin))) | (af << (4U * pin));
    else
        GPIO_AFRH(port) = (GPIO_AFRH(port) & ~(15U << (4U * (pin - 8U)))) | (af << (4U * (pin - 8U)));
}
static void bounded_ready(volatile uint32_t *reg, uint32_t mask, uint32_t expected) {
    for (uint32_t i = 0; i < 1000000U; ++i) if ((*reg & mask) == expected) return;
    Fault_Handler();
}
static void enqueue(const char *data, size_t count) {
    if (!bf_tx_write(&tx, data, count)) { ++app.dropped; bf_fault(&app, BF_FAULT_TX); }
}
static uint32_t bus_now(void *unused) { (void)unused; return milliseconds; }
static uint32_t bus_status(void *unused) { (void)unused; return I2C_ISR(I2C1); }
static void bus_clear(void *unused) { (void)unused; I2C_ICR(I2C1) = 0x0730U; }
static void bus_start(void *unused, uint8_t address, uint8_t count, bool read) {
    (void)unused;
    I2C_CR2(I2C1) = ((uint32_t)address << 1) | ((uint32_t)count << 16) |
        I2C_CR2_START | (read ? (I2C_CR2_RD_WRN | I2C_CR2_AUTOEND) : 0U);
}
static void bus_write(void *unused, uint8_t value) { (void)unused; I2C_TXDR(I2C1) = value; }
static uint8_t bus_read(void *unused) { (void)unused; return (uint8_t)I2C_RXDR(I2C1); }
static void bus_abort(void *unused) {
    (void)unused;
    I2C_CR2(I2C1) |= I2C_CR2_STOP;
    I2C_CR1(I2C1) = 0; /* Release open-drain pins and reset this transaction, never drive a stuck bus high. */
    I2C_CR2(I2C1) = 0;
    for (volatile unsigned delay = 0; delay < 8U; ++delay) {} /* PE low for at least 3 APB clocks. */
    I2C_CR1(I2C1) = I2C_CR1_PE;
}
static int sensor_read(void *unused, uint8_t address, uint8_t reg, uint8_t *data, uint8_t count) {
    (void)unused; output_low();
    const bf_i2c_port port = {0, bus_now, bus_status, bus_start, bus_write, bus_read, bus_clear, bus_abort};
    return bf_i2c_read(&port, address, reg, data, count);
}
static void serial_poll(void) {
    uint32_t flags = USART_ISR(USART1);
    if (flags & 15U) {
        USART_ICR(USART1) = 15U;
        if (flags & USART_ISR_RXNE) (void)USART_RDR(USART1);
        app.rx_length = 0; app.discarding = true; bf_fault(&app, BF_FAULT_UART);
    } else if (flags & USART_ISR_RXNE) {
        char reply[BF_REPLY_CAPACITY];
        size_t count = bf_receive(&app, (uint8_t)USART_RDR(USART1), milliseconds, reply, sensor_read, 0);
        if (count) enqueue(reply, count);
    }
    uint8_t byte;
    if ((flags & USART_ISR_TXE) && bf_tx_read(&tx, &byte)) USART_TDR(USART1) = byte;
}
static uint32_t adc_status(void *unused) { (void)unused; return ADC_ISR(ADC1); }
static bool adc_active(void *unused) { (void)unused; return !!(ADC_CR(ADC1) & (ADC_CR_ADSTART | ADC_CR_ADSTP)); }
static void adc_start(void *unused) { (void)unused; ADC_CR(ADC1) |= ADC_CR_ADSTART; }
static void adc_stop(void *unused) { (void)unused; ADC_CR(ADC1) |= ADC_CR_ADSTP; }
static void adc_clear(void *unused) { (void)unused; ADC_ISR(ADC1) = ADC_ISR_EOC | ADC_ISR_EOS | ADC_ISR_OVR; }
static uint16_t adc_read(void *unused) { (void)unused; return (uint16_t)ADC_DR(ADC1); }
static void adc_poll(void *unused) { (void)unused; serial_poll(); }
static bool acquire(void) {
    uint16_t samples[BF_ADC_COUNT];
    const bf_adc_port port = {0, bus_now, adc_status, adc_active, adc_start, adc_stop, adc_clear, adc_read, adc_poll};
    int result = bf_adc_scan(&port, BF_ADC_COUNT, BF_ADC0_CHANNEL, samples);
    if (result) {
        app.valid_mask = 0; bf_fault(&app, BF_FAULT_ADC); output_low();
        if (result == 2) Fault_Handler();
        return false;
    }
    for (unsigned i = 0; i < BF_ADC_COUNT; ++i) last_adc_samples[i] = samples[i];
    bf_sample(&app, samples, milliseconds);
    for (unsigned i = 0; i < BF_ADC_COUNT; ++i) {
        char line[10]; enqueue(line, bf_telemetry(i, samples[i], line));
    }
    GPIO_ODR(BF_LED_PORT) ^= 1U << BF_LED_PIN;
    return true;
}
static void initialize(void) {
    RCC_CR |= RCC_CR_HSION;
    bounded_ready(&RCC_CR, RCC_CR_HSIRDY, RCC_CR_HSIRDY);
    RCC_CFGR = 0; bounded_ready(&RCC_CFGR, RCC_CFGR_SWS, 0);
    RCC_AHBENR |= (1U << 17) | (1U << 18);
    RCC_APB2ENR |= (1U << 14) | (1U << 9);
    output_low(); GPIO_BSRR(BF_LED_PORT) = 1U << BF_LED_PIN;
    configure_pin(BF_CONTROL_PORT, BF_CONTROL_PIN, 1U, 0U);
    configure_pin(BF_LED_PORT, BF_LED_PIN, 1U, 0U);
    if (!bf_init(&app, BF_ADC_COUNT, BF_SAMPLE_RATE_HZ, 0)) Fault_Handler();
    SYST_RVR = BF_CLOCK_HZ / 1000U - 1U; SYST_CVR = 0; SYST_CSR = 7U;
    configure_pin(BF_UART_TX_PORT, BF_UART_TX_PIN, 2U, BF_UART_TX_AF);
    configure_pin(BF_UART_RX_PORT, BF_UART_RX_PIN, 2U, BF_UART_RX_AF);
    USART_BRR(USART1) = (BF_CLOCK_HZ + BF_UART_BAUD / 2U) / BF_UART_BAUD;
    USART_CR1(USART1) = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE;
    GPIO_OTYPER(BF_I2C_SCL_PORT) |= 1U << BF_I2C_SCL_PIN;
    GPIO_OTYPER(BF_I2C_SDA_PORT) |= 1U << BF_I2C_SDA_PIN;
    configure_pin(BF_I2C_SCL_PORT, BF_I2C_SCL_PIN, 2U, BF_I2C_SCL_AF);
    configure_pin(BF_I2C_SDA_PORT, BF_I2C_SDA_PIN, 2U, BF_I2C_SDA_AF);
    RCC_APB1ENR |= 1U << 21;
    RCC_CFGR3 &= ~(1U << 4); /* I2C1 uses HSI8; USART1 uses reset PCLK. */
    I2C_CR1(I2C1) = 0;
    I2C_TIMINGR(I2C1) = BF_I2C_TIMINGR;
    I2C_CR1(I2C1) = I2C_CR1_PE; /* Analog filter on, digital filter zero, stretching allowed. */
    configure_pin(BF_ADC0_PORT, BF_ADC0_PIN, 3U, 0U);
#if BF_ADC_COUNT == 2
    configure_pin(BF_ADC1_PORT, BF_ADC1_PIN, 3U, 0U);
#endif
    RCC_CR2 |= RCC_CR2_HSI14ON;
    bounded_ready(&RCC_CR2, RCC_CR2_HSI14RDY, RCC_CR2_HSI14RDY);
    ADC_CR(ADC1) = ADC_CR_ADCAL; bounded_ready(&ADC_CR(ADC1), ADC_CR_ADCAL, 0);
    ADC_CFGR1(ADC1) = 0; ADC_CFGR2(ADC1) = 0;
    ADC_SMPR(ADC1) = 7U; ADC_CHSELR(ADC1) = BF_ADC_MASK;
    ADC_ISR(ADC1) = ADC_ISR_ADRDY; ADC_CR(ADC1) |= ADC_CR_ADEN;
    bounded_ready(&ADC_ISR(ADC1), ADC_ISR_ADRDY, ADC_ISR_ADRDY);
    RCC_CSR |= RCC_CSR_LSION; bounded_ready(&RCC_CSR, RCC_CSR_LSIRDY, RCC_CSR_LSIRDY);
    IWDG_KR = 0x5555U; IWDG_PR = 3U; IWDG_RLR = 624U;
    bounded_ready(&IWDG_SR, 3U, 0); IWDG_KR = 0xAAAAU; IWDG_KR = 0xCCCCU;
}
static void step(uint32_t *serviced_at) {
    serial_poll();
    if (bf_tick(&app, milliseconds)) (void)acquire();
    outputs();
    if (milliseconds != *serviced_at) { *serviced_at = milliseconds; IWDG_KR = 0xAAAAU; }
}
int main(void) {
    initialize();
    uint32_t serviced_at = milliseconds;
    for (;;) step(&serviced_at);
}
