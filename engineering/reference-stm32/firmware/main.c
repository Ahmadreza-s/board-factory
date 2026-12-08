/* Fixed Phase 0 fixture. Hardware behavior still requires physical validation. */
#include <stdint.h>
#include <libopencm3/stm32/rcc.h>
#include <libopencm3/stm32/gpio.h>
#include <libopencm3/stm32/usart.h>
#include <libopencm3/stm32/adc.h>
#include "hardware.h"

volatile uint16_t last_adc_sample;

static void send_char(char value) {
    while (!(USART_ISR(USART1) & USART_ISR_TXE)) {}
    USART_TDR(USART1) = (uint8_t)value;
}

static void send_sample(uint16_t value) {
    static const char digits[] = "0123456789ABCDEF";
    send_char('B'); send_char('F'); send_char('0'); send_char(' ');
    for (int shift = 12; shift >= 0; shift -= 4)
        send_char(digits[(value >> shift) & 15]);
    send_char('\r'); send_char('\n');
}

int main(void) {
    /* HSI is enabled after reset; explicitly select it without PLL or HSE. */
    RCC_CR |= RCC_CR_HSION;
    while (!(RCC_CR & RCC_CR_HSIRDY)) {}
    RCC_CFGR = 0;
    while (RCC_CFGR & RCC_CFGR_SWS) {}
    RCC_AHBENR |= (1U << 17) | (1U << 18); /* GPIOA and GPIOB */
    RCC_APB2ENR |= (1U << 14) | (1U << 9); /* USART1 and ADC */
    GPIO_MODER(GPIOB) = (GPIO_MODER(GPIOB) & ~(3U << (2 * BF_LED_PIN))) | (1U << (2 * BF_LED_PIN));
    GPIO_BSRR(GPIOB) = 1U << BF_LED_PIN; /* Active-low LED initially off */
    GPIO_MODER(GPIOA) = (GPIO_MODER(GPIOA) & ~((3U << (2 * BF_UART_TX_PIN)) | (3U << (2 * BF_UART_RX_PIN)))) | (2U << (2 * BF_UART_TX_PIN)) | (2U << (2 * BF_UART_RX_PIN));
    GPIO_AFRH(GPIOA) = (GPIO_AFRH(GPIOA) & ~((15U << (4 * (BF_UART_TX_PIN - 8))) | (15U << (4 * (BF_UART_RX_PIN - 8))))) | (BF_UART_AF << (4 * (BF_UART_TX_PIN - 8))) | (BF_UART_AF << (4 * (BF_UART_RX_PIN - 8)));
    USART_BRR(USART1) = (BF_CLOCK_HZ + BF_UART_BAUD / 2) / BF_UART_BAUD;
    USART_CR1(USART1) = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE;
    GPIO_MODER(GPIOA) |= 3U << (2 * BF_ADC_PIN);
    RCC_CR2 |= RCC_CR2_HSI14ON;
    while (!(RCC_CR2 & RCC_CR2_HSI14RDY)) {}
    ADC_CR(ADC1) = ADC_CR_ADCAL;
    while (ADC_CR(ADC1) & ADC_CR_ADCAL) {}
    ADC_SMPR(ADC1) = 7; /* Long sample time for this smoke fixture */
    ADC_CHSELR(ADC1) = 1U << BF_ADC_CHANNEL;
    ADC_CR(ADC1) |= ADC_CR_ADEN;
    while (!(ADC_ISR(ADC1) & ADC_ISR_ADRDY)) {}
    for (;;) {
        ADC_CR(ADC1) |= ADC_CR_ADSTART;
        while (!(ADC_ISR(ADC1) & ADC_ISR_EOC)) {}
        last_adc_sample = (uint16_t)ADC_DR(ADC1);
        send_sample(last_adc_sample);
        GPIO_ODR(GPIOB) ^= 1U << BF_LED_PIN;
        for (volatile uint32_t delay = 0; delay < 400000; ++delay) {}
    }
}
