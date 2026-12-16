#ifndef NEO_HW_H
#define NEO_HW_H
#include "neo_control.h"
#include "stm32g474xx.h"
#ifndef NEO_PHYSICAL_ARMING
#define NEO_PHYSICAL_ARMING 0
#endif
#if NEO_PHYSICAL_ARMING != 0
#error                                                                                             \
    "Physical arming is blocked until ADC calibration, closed-loop stability and board HIL are qualified."
#endif
#define NEO_CPU_HZ 128000000u
typedef struct neo_hw neo_hw;
struct neo_hw {
    RCC_TypeDef *rcc;
    PWR_TypeDef *pwr;
    FLASH_TypeDef *flash;
    IWDG_TypeDef *watchdog;
    GPIO_TypeDef *gpio[6];
    HRTIM_TypeDef *hrtim;
    ADC_TypeDef *adc;
    ADC_Common_TypeDef *adc_common;
    DMA_TypeDef *dma_controller;
    DMA_Channel_TypeDef *dma;
    DMAMUX_Channel_TypeDef *dmamux;
    USART_TypeDef *debug, *link;
    void (*poll)(neo_hw *hw);
    volatile uint16_t samples[24];
    uint32_t error;
    bool initialized;
};
bool neo_hw_init(neo_hw *h, enum neo_domain domain);
void neo_hw_force_off(neo_hw *h);
void neo_hw_start_acquisition(neo_hw *h, enum neo_domain domain);
bool neo_hw_watchdog_start(neo_hw *h);
void neo_hw_apply(neo_hw *h, const neo_control *c);
#endif
