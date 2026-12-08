#include "bf_app.h"

typedef struct { char *out; size_t length; } writer;
static void put(writer *w, char c) { w->out[w->length++] = c; }
static void text(writer *w, const char *s) { while (*s) put(w, *s++); }
static void decimal(writer *w, uint32_t n) {
    char digits[10]; unsigned count = 0;
    do { digits[count++] = (char)('0' + n % 10U); n /= 10U; } while (n);
    while (count) put(w, digits[--count]);
}
static void hex(writer *w, uint32_t n, unsigned count) {
    static const char digits[] = "0123456789ABCDEF";
    while (count) { --count; put(w, digits[(n >> (count * 4U)) & 15U]); }
}
static size_t finish(writer *w) { text(w, "\r\n"); w->out[w->length] = 0; return w->length; }
static bool equal(const char *a, const char *b) {
    while (*a && *a == *b) { ++a; ++b; } return *a == *b;
}
static bool number(const char *s, unsigned base, uint16_t *value) {
    uint32_t result = 0; unsigned count = 0;
    while (*s) {
        unsigned digit = (unsigned char)*s++;
        if (digit >= '0' && digit <= '9') digit -= '0';
        else if (digit >= 'A' && digit <= 'F') digit -= 'A' - 10U;
        else if (digit >= 'a' && digit <= 'f') digit -= 'a' - 10U;
        else return false;
        if (digit >= base || ++count > 5U) return false;
        result = result * base + digit;
        if (result > 65535U) return false;
    }
    *value = (uint16_t)result; return count != 0;
}
bool bf_init(bf_app *a, unsigned channels, unsigned hz, uint32_t now) {
    if (!channels || channels > BF_MAX_CHANNELS || !hz || hz > 100U) return false;
    unsigned char *p = (unsigned char *)a;
    for (size_t i = 0; i < sizeof(*a); ++i) p[i] = 0;
    a->channels = (uint8_t)channels; a->sample_hz = (uint16_t)hz; a->last_tick = now;
    for (unsigned i = 0; i < channels; ++i) {
        a->calibration[i].raw_high = 4095U; a->calibration[i].mv_high = 3300U;
    }
    return true;
}
void bf_fault(bf_app *a, uint8_t reason) { a->faults |= reason; a->output = false; }
bool bf_output(bf_app *a, uint32_t now) {
    uint32_t freshness = 2000U / a->sample_hz;
    if (a->faults || a->valid_mask != (1U << a->channels) - 1U ||
        (uint32_t)(now - a->last_sample) > freshness ||
        (int32_t)(now - a->lease_deadline) >= 0) a->output = false;
    return a->output;
}
bool bf_tick(bf_app *a, uint32_t now) {
    uint32_t elapsed = now - a->last_tick;
    a->last_tick = now;
    (void)bf_output(a, now);
    if (a->rx_length && (uint32_t)(now - a->rx_started) >= BF_RX_TIMEOUT_MS) {
        a->rx_length = 0; a->discarding = true; bf_fault(a, BF_FAULT_PROTOCOL);
    }
    uint32_t phase = a->phase + (elapsed % 1000U) * a->sample_hz;
    uint32_t due = (elapsed / 1000U) * a->sample_hz + phase / 1000U;
    a->phase = (uint16_t)(phase % 1000U);
    if (elapsed > 1000U) bf_fault(a, BF_FAULT_TIMING);
    if (due > 1U) { a->missed += due - 1U; bf_fault(a, BF_FAULT_TIMING); }
    return due != 0U;
}
uint16_t bf_scale(uint16_t raw, const bf_calibration *c) {
    if (raw <= c->raw_low) return c->mv_low;
    if (raw >= c->raw_high) return c->mv_high;
    uint32_t span = c->raw_high - c->raw_low;
    return (uint16_t)(c->mv_low + ((uint32_t)(raw - c->raw_low) *
        (c->mv_high - c->mv_low) + span / 2U) / span);
}
void bf_sample(bf_app *a, const uint16_t *raw, uint32_t now) {
    for (unsigned i = 0; i < a->channels; ++i) {
        if (raw[i] > 4095U) { a->valid_mask = 0; bf_fault(a, BF_FAULT_ADC); return; }
    }
    for (unsigned i = 0; i < a->channels; ++i) {
        a->raw[i] = raw[i]; a->millivolts[i] = bf_scale(raw[i], &a->calibration[i]);
    }
    a->valid_mask = (uint8_t)((1U << a->channels) - 1U);
    a->last_sample = now; ++a->samples;
}
size_t bf_telemetry(unsigned channel, uint16_t raw, char *out) {
    writer w = {out, 0}; put(&w, 'A'); put(&w, (char)('0' + channel));
    put(&w, ' '); hex(&w, raw, 4); return finish(&w);
}
bool bf_tx_write(bf_tx_queue *q, const char *data, size_t count) {
    if (count > (uint16_t)((q->tail - q->head - 1U) & 255U)) return false;
    for (size_t i = 0; i < count; ++i) { q->data[q->head] = (uint8_t)data[i]; q->head = (q->head + 1U) & 255U; }
    return true;
}
bool bf_tx_read(bf_tx_queue *q, uint8_t *byte) {
    if (q->head == q->tail) return false;
    *byte = q->data[q->tail]; q->tail = (q->tail + 1U) & 255U; return true;
}
static size_t command(bf_app *a, uint32_t now, char *out, bf_sensor_read sensor, void *ctx) {
    char *tokens[7]; unsigned count = 0; bool word = false;
    for (char *p = a->rx; *p; ++p) {
        if (*p == ' ') { *p = 0; word = false; }
        else if (!word) { if (count == 7U) goto invalid; tokens[count++] = p; word = true; }
    }
    if (!count) return 0;
    writer w = {out, 0}; uint16_t v[5];
    if (equal(tokens[0], "PING") && count == 1U) { text(&w, "OK BF3"); return finish(&w); }
    if (equal(tokens[0], "STAT") && count == 1U) {
        text(&w, "S "); hex(&w, a->faults, 2); put(&w, ' '); hex(&w, a->samples, 8);
        put(&w, ' '); hex(&w, a->missed, 8); put(&w, ' '); hex(&w, a->dropped, 8);
        put(&w, ' '); put(&w, bf_output(a, now) ? '1' : '0'); return finish(&w);
    }
    if (equal(tokens[0], "CLEAR") && count == 1U) {
        a->output = false; a->faults = 0; text(&w, "OK CLEAR"); return finish(&w);
    }
    if (equal(tokens[0], "OUT") && count == 2U && number(tokens[1], 10, &v[0]) && v[0] <= 1U) {
        a->output = false;
        if (v[0]) {
            a->lease_deadline = now + BF_CONTROL_LEASE_MS;
            a->output = true;
            if (!bf_output(a, now)) { text(&w, "ERR UNSAFE"); return finish(&w); }
        }
        text(&w, v[0] ? "OK OUT 1" : "OK OUT 0"); return finish(&w);
    }
    if (equal(tokens[0], "GET") && count == 2U && number(tokens[1], 10, &v[0]) && v[0] < a->channels) {
        unsigned ch = v[0];
        if (!(a->valid_mask & (1U << ch))) { text(&w, "ERR SAMPLE"); return finish(&w); }
        put(&w, 'V'); decimal(&w, ch); put(&w, ' '); decimal(&w, a->raw[ch]);
        put(&w, ' '); decimal(&w, a->millivolts[ch]); put(&w, ' ');
        put(&w, a->calibration[ch].measured ? 'C' : 'N'); return finish(&w);
    }
    if (equal(tokens[0], "CAL") && count == 6U) {
        for (unsigned i = 0; i < 5U; ++i) if (!number(tokens[i+1U], 10, &v[i])) goto invalid;
        if (v[0] >= a->channels || v[2] > 4095U || v[2] < v[1] + 256U ||
            v[3] >= v[4] || v[4] > 3300U) goto invalid;
        bf_calibration *c = &a->calibration[v[0]];
        c->raw_low = v[1]; c->raw_high = v[2]; c->mv_low = v[3]; c->mv_high = v[4]; c->measured = true;
        a->millivolts[v[0]] = bf_scale(a->raw[v[0]], c); a->output = false;
        text(&w, "OK CAL"); return finish(&w);
    }
    if (equal(tokens[0], "I2C") && count == 4U && number(tokens[1], 16, &v[0]) &&
        number(tokens[2], 16, &v[1]) && number(tokens[3], 10, &v[2]) &&
        v[0] >= 8U && v[0] <= 0x77U && v[1] <= 255U && v[2] >= 1U && v[2] <= 8U) {
        uint8_t data[8]; a->output = false;
        int result = sensor ? sensor(ctx, (uint8_t)v[0], (uint8_t)v[1], data, (uint8_t)v[2]) : 3;
        if (result) { bf_fault(a, BF_FAULT_I2C); text(&w, "ERR I2C "); decimal(&w, (uint32_t)result); }
        else { text(&w, "I"); for (unsigned i = 0; i < v[2]; ++i) { put(&w, ' '); hex(&w, data[i], 2); } }
        return finish(&w);
    }
invalid:
    bf_fault(a, BF_FAULT_PROTOCOL);
    { writer error = {out, 0}; text(&error, "ERR CMD"); return finish(&error); }
}
size_t bf_receive(bf_app *a, uint8_t byte, uint32_t now, char *reply, bf_sensor_read sensor, void *ctx) {
    if (a->rx_length && (uint32_t)(now - a->rx_started) >= BF_RX_TIMEOUT_MS) {
        a->rx_length = 0; a->discarding = true; bf_fault(a, BF_FAULT_PROTOCOL);
    }
    if (byte == '\n') {
        a->saw_cr = false;
        if (a->discarding) {
            a->discarding = false; a->rx_length = 0;
            writer w = {reply, 0}; text(&w, "ERR FRAME"); return finish(&w);
        }
        a->rx[a->rx_length] = 0; a->rx_length = 0;
        return command(a, now, reply, sensor, ctx);
    }
    if (a->discarding) return 0;
    if (byte == '\r' && !a->saw_cr) { a->saw_cr = true; return 0; }
    if (a->saw_cr || byte < 32U || byte > 126U || a->rx_length >= BF_LINE_CAPACITY - 1U) {
        a->discarding = true; a->rx_length = 0; bf_fault(a, BF_FAULT_PROTOCOL); return 0;
    }
    if (!a->rx_length) a->rx_started = now;
    a->rx[a->rx_length++] = (char)byte; return 0;
}
