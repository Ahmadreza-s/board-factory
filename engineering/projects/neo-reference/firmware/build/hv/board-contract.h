#include <stdint.h>
typedef struct{uint8_t port,pin,af;}neo_pin_binding;
#define NEO_PWM_BINDING_COUNT 4
static const neo_pin_binding neo_pwm_bindings[]={{0,8,13},{0,9,13},{0,10,13},{0,11,13}};
#define NEO_ADC_GRID_V_SENSE_INDEX 0u
#define NEO_ADC_GRID_I_SENSE_INDEX 1u
#define NEO_ADC_DC_I_SENSE_INDEX 2u
#define NEO_ADC_BUS_SENSE_INDEX 3u
#define NEO_ADC_TEMP_SENSE_INDEX 4u
typedef struct{uint8_t port,pin,channel;}neo_adc_binding;
#define NEO_ADC_BINDING_COUNT 5
static const neo_adc_binding neo_adc_bindings[]={{2,0,6},{0,0,1},{2,1,7},{1,0,15},{1,1,12}};
