#include "bf_app.h"
#include "bf_i2c.h"
#include "bf_adc.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static unsigned checks;
#define CHECK(expr) do { ++checks; if (!(expr)) { fprintf(stderr, "Failed line %d: %s\n", __LINE__, #expr); exit(1); } } while (0)
static char reply[BF_REPLY_CAPACITY];
static int sensor_calls, sensor_result;
static int sensor(void *context, uint8_t address, uint8_t reg, uint8_t *data, uint8_t count) {
    (void)context; CHECK(address == 0x48U && reg == 0x00U && count == 2U);
    ++sensor_calls; data[0] = 0x12; data[1] = 0xAB; return sensor_result;
}
static const char *send(bf_app *a, const char *line, uint32_t now) {
    size_t n = 0; reply[0] = 0;
    while (*line) n = bf_receive(a, (uint8_t)*line++, now, reply, sensor, 0);
    CHECK(n < BF_REPLY_CAPACITY); return reply;
}
static void sampling_and_scaling(void) {
    bf_app a; CHECK(!bf_init(&a, 0, 10, 0)); CHECK(!bf_init(&a, 3, 10, 0));
    CHECK(!bf_init(&a, 1, 0, 0)); CHECK(!bf_init(&a, 1, 101, 0));
    CHECK(bf_init(&a, 2, 10, 0)); CHECK(!bf_output(&a, 0));
    CHECK(strcmp(send(&a, "OUT 1\n", 0), "ERR UNSAFE\r\n") == 0);
    uint16_t raw[2] = {2048, 4095}; bf_sample(&a, raw, 100);
    CHECK(a.millivolts[0] == 1650 && a.millivolts[1] == 3300);
    CHECK(strcmp(send(&a, "GET 0\r\n", 100), "V0 2048 1650 N\r\n") == 0);
    CHECK(strcmp(send(&a, "CAL 0 100 3900 200 3000\n", 100), "OK CAL\r\n") == 0);
    CHECK(a.calibration[0].measured && !a.output);
    CHECK(bf_scale(0, &a.calibration[0]) == 200);
    CHECK(bf_scale(4095, &a.calibration[0]) == 3000);
    CHECK(bf_scale(2000, &a.calibration[0]) == 1600);
    bf_calibration before = a.calibration[0];
    CHECK(strcmp(send(&a, "CAL 0 4090 4095 0 3300\n", 100), "ERR CMD\r\n") == 0);
    CHECK(memcmp(&before, &a.calibration[0], sizeof(before)) == 0);
    raw[1] = 4096; bf_sample(&a, raw, 200);
    CHECK(a.valid_mask == 0 && (a.faults & BF_FAULT_ADC));
    CHECK(strcmp(send(&a, "GET 1\n", 200), "ERR SAMPLE\r\n") == 0);
    CHECK(bf_init(&a, 2, 10, 0)); CHECK(!a.calibration[0].measured);
    for (unsigned r = 0; r <= 4095U; ++r) {
        uint16_t expected = (uint16_t)((r * 3300U + 2047U) / 4095U);
        CHECK(bf_scale((uint16_t)r, &a.calibration[0]) == expected);
    }
}
static void timing_and_control(void) {
    bf_app a;
    for (unsigned hz = 1; hz <= 100; ++hz) {
        CHECK(bf_init(&a, 1, hz, UINT32_MAX - 100U)); unsigned samples = 0;
        for (uint32_t t = 1; t <= 10000; ++t) if (bf_tick(&a, UINT32_MAX - 100U + t)) ++samples;
        CHECK(samples == hz * 10U && a.missed == 0 && a.faults == 0);
    }
    CHECK(bf_init(&a, 1, 10, 0)); CHECK(bf_tick(&a, 350));
    CHECK(a.missed == 2 && (a.faults & BF_FAULT_TIMING));
    CHECK(bf_init(&a, 1, 10, 0)); CHECK(bf_tick(&a, 1500)); CHECK(a.missed == 14);
    CHECK(bf_init(&a, 1, 1, 0)); CHECK(bf_tick(&a, 1001)); CHECK(a.missed == 0 && a.phase == 1);
    CHECK(bf_init(&a, 1, 37, 0)); CHECK(bf_tick(&a, 1501)); CHECK(a.missed == 54 && a.phase == 537);
    CHECK(bf_init(&a, 1, 1, UINT32_MAX - 200U));
    uint16_t raw[1] = {123}; bf_sample(&a, raw, UINT32_MAX - 200U);
    CHECK(strcmp(send(&a, "OUT 1\n", UINT32_MAX - 200U), "OK OUT 1\r\n") == 0);
    CHECK(bf_output(&a, 798)); CHECK(!bf_output(&a, 799));
    CHECK(bf_init(&a, 1, 100, 0)); bf_sample(&a, raw, 10);
    CHECK(strcmp(send(&a, "OUT 1\n", 10), "OK OUT 1\r\n") == 0);
    CHECK(!bf_output(&a, 31)); /* stale sample wins over the lease */
    bf_sample(&a, raw, 40); (void)send(&a, "OUT 1\n", 40);
    bf_fault(&a, BF_FAULT_UART); CHECK(!a.output);
    CHECK(strcmp(send(&a, "OUT 1\n", 40), "ERR UNSAFE\r\n") == 0);
    CHECK(strcmp(send(&a, "CLEAR\n", 40), "OK CLEAR\r\n") == 0);
    CHECK(!a.output && a.faults == 0);
}
static void protocol(void) {
    bf_app a; CHECK(bf_init(&a, 1, 10, 0));
    CHECK(strcmp(send(&a, "PING\n", 0), "OK BF3\r\n") == 0);
    CHECK(strcmp(send(&a, "STAT\n", 0), "S 00 00000000 00000000 00000000 0\r\n") == 0);
    const char *invalid[] = {"OUT -1\n", "OUT 2\n", "GET 1\n", "CAL 0 0 4095 0 3301\n",
        "CAL 0 100 355 0 2000\n", "OUT 65536\n", "OUT 1 extra\n", "PING;OUT 1\n",
        "I2C 07 00 2\n", "I2C 78 00 2\n", "I2C 48 100 2\n", "I2C 48 00 9\n",
        "I2C 48 00 0\n", "OUT 1 2 3 4 5 6 7\n"};
    for (unsigned i = 0; i < sizeof(invalid)/sizeof(invalid[0]); ++i)
        CHECK(strcmp(send(&a, invalid[i], 0), "ERR CMD\r\n") == 0 && !a.output);
    CHECK(strcmp(send(&a, "I2C 48 00 2\n", 0), "I 12 AB\r\n") == 0 && sensor_calls == 1);
    sensor_result = 1;
    CHECK(strcmp(send(&a, "I2C 48 00 2\n", 0), "ERR I2C 1\r\n") == 0 && (a.faults & BF_FAULT_I2C));
    CHECK(bf_receive(&a, 'O', 0, reply, sensor, 0) == 0);
    (void)bf_tick(&a, 250);
    CHECK(strcmp(send(&a, "UT 1\n", 250), "ERR FRAME\r\n") == 0);
    CHECK(strcmp(send(&a, "PING\n", 250), "OK BF3\r\n") == 0);
    for (unsigned i = 0; i < 200; ++i) (void)bf_receive(&a, 'A', 250, reply, sensor, 0);
    CHECK(strcmp(send(&a, "OUT 1\n", 250), "ERR FRAME\r\n") == 0);
    CHECK(strcmp(send(&a, "PING\rX\n", 250), "ERR FRAME\r\n") == 0);
    char telemetry[10]; CHECK(bf_telemetry(1, 4095, telemetry) == 9);
    CHECK(strcmp(telemetry, "A1 0FFF\r\n") == 0);
    bf_tx_queue queue = {{0}, 0, 0}; uint8_t value; char data[256];
    for (unsigned i = 0; i < sizeof(data); ++i) data[i] = (char)i;
    CHECK(!bf_tx_read(&queue, &value)); CHECK(!bf_tx_write(&queue, data, 256));
    CHECK(bf_tx_write(&queue, data, 200));
    for (unsigned i = 0; i < 190; ++i) CHECK(bf_tx_read(&queue, &value) && value == i);
    CHECK(bf_tx_write(&queue, data, 240));
    uint16_t head_before = queue.head;
    CHECK(!bf_tx_write(&queue, "oversubscribed frame", 20) && queue.head == head_before);
    for (unsigned i = 190; i < 200; ++i) CHECK(bf_tx_read(&queue, &value) && value == i);
    for (unsigned i = 0; i < 240; ++i) CHECK(bf_tx_read(&queue, &value) && value == i);
    CHECK(!bf_tx_read(&queue, &value));
    /* Deterministic hostile byte stream under AddressSanitizer/UBSan. */
    uint32_t random = 17;
    for (unsigned i = 0; i < 100000; ++i) {
        random = random * 1664525U + 1013904223U;
        size_t n = bf_receive(&a, (uint8_t)(random >> 24), i, reply, sensor, 0);
        CHECK(n < BF_REPLY_CAPACITY && a.rx_length < BF_LINE_CAPACITY);
    }
}
typedef struct { uint32_t tick; unsigned state, consumed, requested, aborts, starts, mode; uint8_t reg; } fake_bus;
static uint32_t fake_now(void *ctx) { return ((fake_bus *)ctx)->tick; }
static uint32_t fake_status(void *ctx) {
    fake_bus *b = ctx;
    if (b->mode == 1U) return BF_I2C_NACK;
    if (b->mode == 2U) return BF_I2C_ERROR;
    if (b->mode == 3U) { ++b->tick; return BF_I2C_BUSY; }
    if (b->mode == 4U && b->state == 2U) return BF_I2C_STOP;
    if (b->mode == 5U && b->state == 3U) { ++b->tick; return BF_I2C_BUSY; }
    if (b->state == 0) return 0;
    if (b->state == 1) return BF_I2C_TXIS | BF_I2C_BUSY;
    if (b->state == 2) return BF_I2C_TC | BF_I2C_BUSY;
    return b->consumed < b->requested ? BF_I2C_RXNE | BF_I2C_BUSY : BF_I2C_STOP;
}
static void fake_start(void *ctx, uint8_t address, uint8_t count, bool read) {
    fake_bus *b = ctx; CHECK(address == 0x48 && (read ? b->state == 2 : b->state == 0));
    ++b->starts; b->state = read ? 3U : 1U; b->requested = count;
}
static void fake_write(void *ctx, uint8_t value) { fake_bus *b = ctx; b->reg = value; b->state = 2; }
static uint8_t fake_read(void *ctx) { fake_bus *b = ctx; return (uint8_t)(0xA0U + b->consumed++); }
static void fake_clear(void *ctx) { (void)ctx; }
static void fake_abort(void *ctx) { ++((fake_bus *)ctx)->aborts; }
static void i2c_faults(void) {
    const int expected[] = {0, 1, 2, 3, 2, 3};
    for (unsigned mode = 0; mode < 6; ++mode) {
        fake_bus b = {0}; b.mode = mode; b.tick = UINT32_MAX - 2U;
        bf_i2c_port p = {&b, fake_now, fake_status, fake_start, fake_write, fake_read, fake_clear, fake_abort};
        uint8_t data[8] = {0};
        CHECK(bf_i2c_read(&p, 0x48, 0x7F, data, 8) == expected[mode]);
        CHECK(b.aborts == (mode ? 1U : 0U));
        if (!mode) CHECK(b.starts == 2 && b.reg == 0x7F && data[0] == 0xA0 && data[7] == 0xA7);
        CHECK(bf_i2c_read(&p, 0x48, 0, data, 9) == 4);
        CHECK(bf_i2c_read(&p, 0x00, 0, data, 1) == 4);
    }
}
typedef struct { uint32_t now, flags; unsigned index, count, starts, clears, stops; bool active, overrun, stuck; } fake_adc;
static uint32_t adc_time(void *ctx) { return ((fake_adc *)ctx)->now; }
static uint32_t adc_flags(void *ctx) { return ((fake_adc *)ctx)->flags; }
static bool adc_busy(void *ctx) { return ((fake_adc *)ctx)->active; }
static void adc_begin(void *ctx) {
    fake_adc *a = ctx; CHECK(!(a->flags & (BF_ADC_EOC | BF_ADC_OVR | BF_ADC_EOS)));
    a->active = true; a->index = 0; ++a->starts;
    a->flags = a->overrun ? BF_ADC_EOC | BF_ADC_OVR : BF_ADC_EOC;
}
static void adc_end(void *ctx) { fake_adc *a = ctx; ++a->stops; if (!a->stuck) a->active = false; }
static void adc_ack(void *ctx) { fake_adc *a = ctx; CHECK(!a->active); a->flags = 0; ++a->clears; }
static uint16_t adc_word(void *ctx) {
    fake_adc *a = ctx; uint16_t value = (uint16_t)(1000U + 1000U * a->index++);
    if (a->index == a->count) { a->flags = BF_ADC_EOS; a->active = false; }
    else a->flags = BF_ADC_EOC;
    return value;
}
static void adc_wait(void *ctx) { ++((fake_adc *)ctx)->now; }
static void adc_recovery(void) {
    fake_adc a = {0}; a.count = 2; a.overrun = true; a.flags = BF_ADC_EOC | BF_ADC_OVR;
    bf_adc_port port = {&a, adc_time, adc_flags, adc_busy, adc_begin, adc_end, adc_ack, adc_word, adc_wait};
    uint16_t samples[2] = {77, 88};
    CHECK(bf_adc_scan(&port, 2, 1, samples) == 1);
    CHECK(samples[0] == 77 && samples[1] == 88 && a.stops == 1 && a.flags == 0);
    a.overrun = false;
    CHECK(bf_adc_scan(&port, 2, 1, samples) == 0);
    CHECK(samples[0] == 2000 && samples[1] == 1000 && a.starts == 2 && a.clears == 3);
    a.stuck = true; a.active = true; a.now = UINT32_MAX - 1U;
    CHECK(bf_adc_scan(&port, 2, 0, samples) == 2);
    CHECK(bf_adc_scan(&port, 3, 0, samples) == 3);
}
int main(void) {
    sampling_and_scaling(); timing_and_control(); protocol(); i2c_faults();
    adc_recovery();
    printf("{\"status\":\"passed\",\"groups\":4,\"assertions\":%u,\"fuzz_bytes\":100000}\n", checks);
    return 0;
}
