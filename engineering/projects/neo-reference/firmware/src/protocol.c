#include "neo_control.h"
static uint32_t le32(const uint8_t *p) {
    return p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
uint16_t neo_crc16(const uint8_t *data, size_t length) {
    static const uint16_t nibble[16] = {0x0000, 0x1021, 0x2042, 0x3063, 0x4084, 0x50a5,
                                        0x60c6, 0x70e7, 0x8108, 0x9129, 0xa14a, 0xb16b,
                                        0xc18c, 0xd1ad, 0xe1ce, 0xf1ef};
    uint16_t crc = 0xffff;
    for (size_t i = 0; i < length; i++) {
        crc = (uint16_t)((uint32_t)crc << 4) ^ nibble[((crc >> 12) ^ (data[i] >> 4)) & 15u];
        crc = (uint16_t)((uint32_t)crc << 4) ^ nibble[((crc >> 12) ^ data[i]) & 15u];
    }
    return crc;
}
int neo_command(neo_control *c, const neo_sample *s, const uint8_t *p, size_t length) {
    if (!p || length != 16 || p[0] != 0xa5 || p[1] != 1 || p[3] != 4 || p[12] || p[13])
        return -1;
    if (neo_crc16(p, 14) != (uint16_t)(p[14] | (uint16_t)p[15] << 8))
        return -2;
    uint32_t sequence = le32(p + 4), delta = sequence - c->sequence, value = le32(p + 8);
    if (c->have_sequence && (delta == 0 || delta > 0x7fffffffu))
        return -3;
    c->have_sequence = true;
    c->sequence = sequence;
    switch (p[2]) {
    case 1:
        return value == 0 && neo_arm(c, s) ? 0 : -4;
    case 2:
        neo_disarm(c);
        return 0;
    case 3:
        return value == 0 && neo_clear(c, s) ? 0 : -4;
    case 4:
        if (value > 2500000u)
            return -4;
        c->requested_mw = value;
        if (!value)
            neo_disarm(c);
        return 0;
    case 5:
        if (c->armed || (value != 50 && value != 60))
            return -4;
        c->grid_hz = (uint16_t)value;
        return 0;
    case 6:
        return 0;
    case 7: {
        int32_t reactive = (int32_t)value; /* Protocol is signed two's-complement LE32. */
        if (c->domain != NEO_HV || reactive < -1500000 || reactive > 1500000)
            return -4;
        c->reactive_mvar = reactive;
        return 0;
    }
    default:
        return -1;
    }
}
