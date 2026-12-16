#include <stdint.h>
typedef struct{uint8_t port,pin,af;}neo_pin_binding;
#define NEO_PWM_BINDING_COUNT 12
static const neo_pin_binding neo_pwm_bindings[]={{0,8,13},{0,9,13},{0,10,13},{0,11,13},{1,12,13},{1,13,13},{1,14,13},{1,15,13},{2,8,3},{2,9,3},{2,6,13},{2,7,13}};
#define NEO_ADC_PV1_V_SENSE_INDEX 0u
#define NEO_ADC_PV2_V_SENSE_INDEX 1u
#define NEO_ADC_PV3_V_SENSE_INDEX 2u
#define NEO_ADC_PV4_V_SENSE_INDEX 3u
#define NEO_ADC_PV1_I_SENSE_INDEX 4u
#define NEO_ADC_PV2_I_SENSE_INDEX 5u
#define NEO_ADC_PV3_I_SENSE_INDEX 6u
#define NEO_ADC_PV4_I_SENSE_INDEX 7u
#define NEO_ADC_PSFB_I_SENSE_INDEX 8u
#define NEO_ADC_BUS_SENSE_INDEX 9u
#define NEO_ADC_TEMP_SENSE_INDEX 10u
typedef struct{uint8_t port,pin,channel;}neo_adc_binding;
#define NEO_ADC_BINDING_COUNT 11
static const neo_adc_binding neo_adc_bindings[]={{2,0,6},{2,1,7},{2,2,8},{2,3,9},{0,0,1},{0,1,2},{0,2,3},{0,3,4},{5,0,10},{1,0,15},{1,1,12}};
