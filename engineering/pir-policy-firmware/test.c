#include <assert.h>
#include <stdio.h>
#include "policy.h"

static void boot_with_low(pir_policy *policy, uint32_t start) {
    assert(!pir_step(policy, start, PIR_LOW));
    assert(!pir_step(policy, start + 499, PIR_LOW));
    assert(!pir_step(policy, start + 500, PIR_LOW));
}

static void warmup_and_stuck_high(void) {
    pir_policy policy = {0};
    assert(!pir_step(&policy, 0, PIR_HIGH));
    assert(!pir_step(&policy, 500, PIR_HIGH));
    assert(!pir_step(&policy, 900, PIR_HIGH));
    assert(!pir_step(&policy, 901, PIR_LOW));
    assert(!pir_step(&policy, 902, PIR_HIGH));
    assert(!pir_step(&policy, 951, PIR_HIGH));
    assert(pir_step(&policy, 952, PIR_HIGH));
    assert(pir_step(&policy, 1751, PIR_HIGH));
    assert(!pir_step(&policy, 1752, PIR_HIGH));
    assert(!pir_step(&policy, 1900, PIR_HIGH));
}

static void equal_time_confirm_cancel_and_renew(void) {
    pir_policy policy = {0};
    boot_with_low(&policy, 0);
    assert(!pir_step(&policy, 501, PIR_HIGH));
    assert(!pir_step(&policy, 551, PIR_LOW));
    assert(!pir_step(&policy, 560, PIR_HIGH));
    assert(pir_step(&policy, 610, PIR_HIGH));
    assert(pir_step(&policy, 1000, PIR_LOW));
    assert(pir_step(&policy, 1360, PIR_HIGH));
    assert(pir_step(&policy, 1410, PIR_HIGH));
    assert(pir_step(&policy, 2209, PIR_HIGH));
    assert(!pir_step(&policy, 2210, PIR_HIGH));
}

static void maximum_with_renewal_and_fresh_low(void) {
    pir_policy policy = {0};
    boot_with_low(&policy, 0);
    assert(!pir_step(&policy, 550, PIR_HIGH));
    assert(pir_step(&policy, 600, PIR_HIGH));
    assert(pir_step(&policy, 700, PIR_LOW));
    assert(pir_step(&policy, 1300, PIR_HIGH));
    assert(pir_step(&policy, 1350, PIR_HIGH));
    assert(pir_step(&policy, 1500, PIR_LOW));
    assert(pir_step(&policy, 2000, PIR_HIGH));
    assert(pir_step(&policy, 2050, PIR_HIGH));
    assert(pir_step(&policy, 2150, PIR_LOW));
    assert(pir_step(&policy, 2350, PIR_HIGH));
    assert(pir_step(&policy, 2399, PIR_HIGH));
    assert(!pir_step(&policy, 2400, PIR_HIGH));
    assert(!pir_step(&policy, 2450, PIR_HIGH));
    assert(!pir_step(&policy, 2451, PIR_LOW));
    assert(!pir_step(&policy, 2452, PIR_HIGH));
    assert(pir_step(&policy, 2502, PIR_HIGH));
}

static void maximum_discards_same_tick_low(void) {
    pir_policy policy = {0};
    boot_with_low(&policy, 0);
    assert(!pir_step(&policy, 550, PIR_HIGH));
    assert(pir_step(&policy, 600, PIR_HIGH));
    assert(pir_step(&policy, 700, PIR_LOW));
    assert(pir_step(&policy, 1200, PIR_HIGH));
    assert(pir_step(&policy, 1250, PIR_HIGH));
    assert(pir_step(&policy, 1300, PIR_LOW));
    assert(pir_step(&policy, 1940, PIR_HIGH));
    assert(pir_step(&policy, 1990, PIR_HIGH));
    assert(!pir_step(&policy, 2400, PIR_LOW));
    assert(!pir_step(&policy, 2401, PIR_HIGH));
    assert(!pir_step(&policy, 2451, PIR_HIGH));
    assert(!pir_step(&policy, 2452, PIR_LOW));
    assert(!pir_step(&policy, 2453, PIR_HIGH));
    assert(pir_step(&policy, 2503, PIR_HIGH));
}

static void reset_invalid_and_wrap(void) {
    const uint32_t start = UINT32_MAX - 450;
    pir_policy policy = {0};
    boot_with_low(&policy, start);
    assert(!pir_step(&policy, start + 501, PIR_HIGH));
    assert(pir_step(&policy, start + 551, PIR_HIGH));
    assert(!pir_step(&policy, start + 552, PIR_INVALID));
    assert(!pir_step(&policy, start + 610, PIR_HIGH));
    assert(!pir_step(&policy, start + 611, PIR_LOW));
    assert(!pir_step(&policy, start + 612, PIR_HIGH));
    assert(pir_step(&policy, start + 662, PIR_HIGH));
    assert(!pir_step(&policy, start + 663, PIR_POWER_OFF));
    assert(!pir_step(&policy, start + 664, PIR_LOW));
    assert(!pir_step(&policy, start + 1163, PIR_HIGH));
    assert(!pir_step(&policy, start + 1164, PIR_HIGH));
    assert(!pir_step(&policy, start + 1165, PIR_LOW));
    assert(!pir_step(&policy, start + 1166, PIR_HIGH));
    assert(pir_step(&policy, start + 1216, PIR_HIGH));

    pir_policy long_uptime = {0};
    boot_with_low(&long_uptime, 0);
    assert(!pir_step(&long_uptime, UINT32_MAX, PIR_INVALID));
    assert(!pir_step(&long_uptime, 0, PIR_LOW));
    assert(!pir_step(&long_uptime, 1, PIR_HIGH));
    assert(pir_step(&long_uptime, 51, PIR_HIGH));
}

static void adc_thresholds(void) {
    assert(pir_classify_sample(0) == PIR_LOW);
    assert(pir_classify_sample(992) == PIR_LOW);
    assert(pir_classify_sample(993) == PIR_INDETERMINATE);
    assert(pir_classify_sample(2481) == PIR_INDETERMINATE);
    assert(pir_classify_sample(2482) == PIR_HIGH);
    assert(pir_classify_sample(3723) == PIR_HIGH);
    assert(pir_classify_sample(3724) == PIR_INVALID);
    assert(pir_classify_sample(4095) == PIR_INVALID);

    pir_policy policy = {0};
    boot_with_low(&policy, 0);
    assert(!pir_step(&policy, 501, PIR_HIGH));
    assert(!pir_step(&policy, 550, PIR_INDETERMINATE));
    assert(!pir_step(&policy, 551, PIR_HIGH));
    assert(!pir_step(&policy, 601, PIR_HIGH));
    assert(!pir_step(&policy, 602, PIR_LOW));
    assert(!pir_step(&policy, 603, PIR_HIGH));
    assert(pir_step(&policy, 653, PIR_HIGH));
}

int main(void) {
    warmup_and_stuck_high();
    equal_time_confirm_cancel_and_renew();
    maximum_with_renewal_and_fresh_low();
    maximum_discards_same_tick_low();
    reset_invalid_and_wrap();
    adc_thresholds();
    puts("PIR policy: all 6 scenario groups passed");
    return 0;
}
