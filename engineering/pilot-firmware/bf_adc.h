#ifndef BF_ADC_H
#define BF_ADC_H
#include <stdbool.h>
#include <stdint.h>
enum { BF_ADC_EOC=4U, BF_ADC_EOS=8U, BF_ADC_OVR=16U };
typedef struct {
    void *context;
    uint32_t (*now)(void *);
    uint32_t (*status)(void *);
    bool (*active)(void *);
    void (*start)(void *);
    void (*stop)(void *);
    void (*clear)(void *);
    uint16_t (*read)(void *);
    void (*poll)(void *);
} bf_adc_port;
/* Ascending hardware scan. 0 clean scan, 1 scan failed/stopped, 2 stop failed, 3 bad map. */
int bf_adc_scan(const bf_adc_port *port, unsigned channels, unsigned logical0,
                uint16_t *samples);
#endif
