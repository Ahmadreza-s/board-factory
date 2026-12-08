#include "bf_i2c.h"
static int wait_flag(const bf_i2c_port *p, uint32_t flag, uint32_t began, bool idle) {
    for (;;) {
        uint32_t status = p->status(p->context);
        if (status & BF_I2C_NACK) return 1;
        if (status & BF_I2C_ERROR) return 2;
        if ((uint32_t)(p->now(p->context) - began) >= 5U) return 3;
        if (idle ? !(status & BF_I2C_BUSY) : !!(status & flag)) return 0;
        if (!idle && (status & BF_I2C_STOP)) return 2;
    }
}
int bf_i2c_read(const bf_i2c_port *p, uint8_t address, uint8_t reg, uint8_t *data, uint8_t count) {
    if (address < 8U || address > 0x77U || !count || count > 8U) return 4;
    uint32_t began = p->now(p->context); int result;
    p->clear(p->context);
    result = wait_flag(p, 0, began, true); if (result) goto fail;
    p->start(p->context, address, 1, false);
    result = wait_flag(p, BF_I2C_TXIS, began, false); if (result) goto fail;
    p->write(p->context, reg);
    result = wait_flag(p, BF_I2C_TC, began, false); if (result) goto fail;
    p->start(p->context, address, count, true);
    for (unsigned i = 0; i < count; ++i) {
        result = wait_flag(p, BF_I2C_RXNE, began, false); if (result) goto fail;
        data[i] = p->read(p->context);
    }
    result = wait_flag(p, BF_I2C_STOP, began, false); if (result) goto fail;
    p->clear(p->context); return 0;
fail:
    p->abort(p->context); p->clear(p->context); return result;
}
