#ifndef PIR_POLICY_H
#define PIR_POLICY_H

#include <stdbool.h>
#include <stdint.h>

enum {
    PIR_WARMUP_MS = 500,
    PIR_CONFIRM_MS = 50,
    PIR_HOLD_MS = 800,
    PIR_MAX_ON_MS = 1800,
    PIR_ADC_LOW_MAX = 992,
    PIR_ADC_HIGH_MIN = 2482,
    PIR_ADC_VALID_MAX = 3723,
};

typedef enum {
    PIR_LOW,
    PIR_HIGH,
    PIR_INDETERMINATE,
    PIR_INVALID,
    PIR_POWER_OFF,
} pir_signal;

typedef struct {
    uint32_t powered_at;
    uint32_t rising_at;
    uint32_t confirmed_at;
    uint32_t active_at;
    bool powered;
    bool warmed;
    bool fresh_low;
    bool previous_high;
    bool pending;
    bool active;
} pir_policy;

pir_signal pir_classify_sample(uint16_t sample);
bool pir_step(pir_policy *policy, uint32_t now, pir_signal signal);

#endif
