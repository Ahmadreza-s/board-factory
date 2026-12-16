#include "neo_runtime.h"
#include <stddef.h>
_Static_assert(offsetof(neo_calibration, crc32) == (6u + 3u * NEO_ADC_MAX) * 4u,
               "Calibration record has a fixed uint32 layout");
/* Intentionally invalid. A calibrated, traceable physical record must replace this
 * in a qualified manufacturing build. There is no runtime command that seals it. */
const neo_calibration neo_factory_calibration = {
    .magic = NEO_CAL_MAGIC, .version = NEO_CAL_VERSION, .domain = NEO_DOMAIN};
uint32_t neo_calibration_crc(const neo_calibration *c) {
    uint32_t crc = 0xffffffffu;
    const uint8_t *bytes = (const uint8_t *)c;
    for (unsigned i = 0; i < offsetof(neo_calibration, crc32); i++) {
        crc ^= bytes[i];
        for (unsigned bit = 0; bit < 8; bit++)
            crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u)));
    }
    return ~crc;
}
bool neo_calibration_valid(const neo_calibration *c, enum neo_domain domain, unsigned channels,
                           bool allow_model) {
    if (!c || c->magic != NEO_CAL_MAGIC || c->version != NEO_CAL_VERSION ||
        c->domain != (uint32_t)domain || c->channels != channels || channels > NEO_ADC_MAX ||
        (c->flags != NEO_CAL_PHYSICAL && !(allow_model && c->flags == NEO_CAL_MODEL)) ||
        (c->pv_mask & ~15u) || c->crc32 != neo_calibration_crc(c))
        return false;
    for (unsigned i = 0; i < channels; i++)
        if (c->offset[i] < 0 || c->offset[i] > 4095 || c->gain_q16[i] <= 0 ||
            c->gain_q16[i] > 50000000 || c->base_milli[i] < -1000000 || c->base_milli[i] > 1000000)
            return false;
    return true;
}
bool neo_calibration_convert(const neo_calibration *c, const uint16_t *raw, int32_t *milli) {
    for (unsigned i = 0; i < c->channels; i++) {
        /* An unused PV channel may be disconnected only through an explicit
         * calibration mask; active inputs never silently clamp a rail code. */
        bool unused = c->domain == NEO_LV && i < 8u && !(c->pv_mask & (1u << (i % 4u)));
        if (unused) {
            milli[i] = 0;
            continue;
        }
        if (raw[i] <= 4u || raw[i] >= 4091u)
            return false;
        int64_t value =
            ((int64_t)raw[i] - c->offset[i]) * c->gain_q16[i] / 65536 + c->base_milli[i];
        if (value < -1000000 || value > 1000000)
            return false;
        milli[i] = (int32_t)value;
    }
    return true;
}
