#ifndef BF_APP_H
#define BF_APP_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define BF_MAX_CHANNELS 2U
#define BF_LINE_CAPACITY 64U
#define BF_REPLY_CAPACITY 96U
#define BF_CONTROL_LEASE_MS 1000U
#define BF_RX_TIMEOUT_MS 250U
enum { BF_FAULT_ADC = 1U, BF_FAULT_TIMING = 2U, BF_FAULT_UART = 4U,
       BF_FAULT_TX = 8U, BF_FAULT_I2C = 16U, BF_FAULT_PROTOCOL = 32U };
typedef struct { uint16_t raw_low, raw_high, mv_low, mv_high; bool measured; } bf_calibration;
typedef struct {
    uint8_t channels, valid_mask, faults, rx_length;
    uint16_t sample_hz, phase, raw[BF_MAX_CHANNELS], millivolts[BF_MAX_CHANNELS];
    uint32_t last_tick, last_sample, lease_deadline, rx_started;
    uint32_t samples, missed, dropped;
    bool output, discarding, saw_cr;
    bf_calibration calibration[BF_MAX_CHANNELS];
    char rx[BF_LINE_CAPACITY];
} bf_app;
typedef int (*bf_sensor_read)(void *, uint8_t, uint8_t, uint8_t *, uint8_t);
typedef struct { uint8_t data[256]; uint16_t head, tail; } bf_tx_queue;

bool bf_init(bf_app *app, unsigned channels, unsigned hz, uint32_t now);
void bf_fault(bf_app *app, uint8_t reason);
bool bf_tick(bf_app *app, uint32_t now);
void bf_sample(bf_app *app, const uint16_t *raw, uint32_t now);
bool bf_output(bf_app *app, uint32_t now);
uint16_t bf_scale(uint16_t raw, const bf_calibration *cal);
/* A reply is returned only after LF; malformed/overlong/timed-out lines are drained. */
size_t bf_receive(bf_app *app, uint8_t byte, uint32_t now, char *reply,
                  bf_sensor_read read_sensor, void *context);
size_t bf_telemetry(unsigned channel, uint16_t raw, char *out);
bool bf_tx_write(bf_tx_queue *queue, const char *data, size_t count);
bool bf_tx_read(bf_tx_queue *queue, uint8_t *byte);
#endif
