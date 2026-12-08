#ifndef BF_I2C_H
#define BF_I2C_H
#include <stdbool.h>
#include <stdint.h>
/* STM32 I2C v2 status bits, shared by the register adapter and fault-injection tests. */
enum { BF_I2C_TXIS=2U, BF_I2C_RXNE=4U, BF_I2C_NACK=16U, BF_I2C_STOP=32U,
       BF_I2C_TC=64U, BF_I2C_ERROR=0x700U, BF_I2C_BUSY=0x8000U };
typedef struct {
    void *context;
    uint32_t (*now)(void *);
    uint32_t (*status)(void *);
    void (*start)(void *, uint8_t, uint8_t, bool);
    void (*write)(void *, uint8_t);
    uint8_t (*read)(void *);
    void (*clear)(void *);
    void (*abort)(void *);
} bf_i2c_port;
/* 0 success, 1 NACK, 2 bus error/early STOP, 3 bounded timeout, 4 invalid request. */
int bf_i2c_read(const bf_i2c_port *port, uint8_t address, uint8_t reg, uint8_t *data, uint8_t count);
#endif
