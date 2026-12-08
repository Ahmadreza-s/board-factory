#include "bf_adc.h"
static bool idle(const bf_adc_port *p, uint32_t began) {
    while (p->active(p->context)) {
        if ((uint32_t)(p->now(p->context) - began) >= 2U) return false;
        p->poll(p->context);
    }
    return true;
}
int bf_adc_scan(const bf_adc_port *p, unsigned channels, unsigned logical0, uint16_t *samples) {
    if (!channels || channels > 2U || logical0 > 1U) return 3;
    if (p->active(p->context)) p->stop(p->context);
    if (!idle(p, p->now(p->context))) return 2;
    p->clear(p->context); /* EOC as well as EOS/OVR: never reuse a preserved old DR. */
    uint16_t clean[2] = {0, 0};
    uint32_t began = p->now(p->context);
    p->start(p->context);
    for (unsigned physical = 0; physical < 2U; ++physical) {
        if (channels == 1U && physical != logical0) continue;
        uint32_t flags;
        do {
            flags = p->status(p->context);
            if ((flags & BF_ADC_OVR) || (uint32_t)(p->now(p->context) - began) >= 2U) goto failed;
            if (!(flags & BF_ADC_EOC)) p->poll(p->context);
        } while (!(flags & BF_ADC_EOC));
        unsigned index = physical == logical0 ? 0U : 1U;
        clean[index] = p->read(p->context);
    }
    if (!idle(p, began) || (uint32_t)(p->now(p->context) - began) >= 2U || !(p->status(p->context) & BF_ADC_EOS) ||
        (p->status(p->context) & BF_ADC_OVR)) goto failed;
    for (unsigned i = 0; i < channels; ++i) samples[i] = clean[i];
    return 0;
failed:
    if (p->active(p->context)) p->stop(p->context);
    if (!idle(p, p->now(p->context))) return 2;
    p->clear(p->context); return 1;
}
