#include "policy.h"

pir_signal pir_classify_sample(uint16_t sample) {
    if (sample <= PIR_ADC_LOW_MAX) return PIR_LOW;
    if (sample > PIR_ADC_VALID_MAX) return PIR_INVALID;
    if (sample >= PIR_ADC_HIGH_MIN) return PIR_HIGH;
    return PIR_INDETERMINATE;
}

bool pir_step(pir_policy *policy, uint32_t now, pir_signal signal) {
    if (signal == PIR_POWER_OFF) {
        *policy = (pir_policy){0};
        return false;
    }
    if (!policy->powered) {
        policy->powered = true;
        policy->powered_at = now;
    }
    if (!policy->warmed && now - policy->powered_at >= PIR_WARMUP_MS) {
        policy->warmed = true;
    }
    if (signal == PIR_INVALID ||
        (policy->active && now - policy->active_at >= PIR_MAX_ON_MS)) {
        policy->active = false;
        policy->fresh_low = false;
        policy->previous_high = false;
        policy->pending = false;
        return false;
    }
    if (!policy->fresh_low) {
        policy->fresh_low = policy->warmed && signal == PIR_LOW;
        return false;
    }

    bool high = signal == PIR_HIGH;
    if (!high) {
        policy->pending = false;
    } else if (!policy->previous_high) {
        policy->rising_at = now;
        policy->pending = true;
    }
    if (signal == PIR_LOW || high) policy->previous_high = high;

    if (policy->pending && now - policy->rising_at >= PIR_CONFIRM_MS) {
        policy->pending = false;
        policy->confirmed_at = now;
        if (!policy->active) {
            policy->active_at = now;
            policy->active = true;
        }
    }
    if (policy->active && now - policy->confirmed_at >= PIR_HOLD_MS) {
        policy->active = false;
    }
    return policy->active;
}
