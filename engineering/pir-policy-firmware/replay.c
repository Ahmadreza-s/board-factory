#include <ctype.h>
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include "policy.h"

static int next_event(uint32_t *time, uint32_t *signal, unsigned long duration) {
    char line[128];
    if (!fgets(line, sizeof(line), stdin)) return feof(stdin) ? 0 : -1;

    char *end;
    errno = 0;
    unsigned long at = strtoul(line, &end, 10);
    if (errno || at >= duration || end == line || !isspace((unsigned char)*end)) return -1;

    char *signal_end;
    unsigned long code = strtoul(end, &signal_end, 10);
    if (errno || code > 4 || signal_end == end) return -1;
    while (isspace((unsigned char)*signal_end)) ++signal_end;
    if (*signal_end != '\0') return -1;

    *time = (uint32_t)at;
    *signal = (uint32_t)code;
    return 1;
}

int main(int argc, char **argv) {
    char *end;
    errno = 0;
    unsigned long duration = argc == 2 ? strtoul(argv[1], &end, 10) : 0;
    if (argc != 2 || errno || *argv[1] == '\0' || *end != '\0' ||
        duration == 0 || duration > 1000000) {
        fputs("Usage: pir-policy-replay DURATION_MS < events.txt\n", stderr);
        return 2;
    }

    pir_policy policy = {0};
    pir_signal signal = PIR_POWER_OFF;
    bool output = false;
    const pir_signal signals[] = {PIR_LOW, PIR_HIGH, PIR_POWER_OFF, PIR_INDETERMINATE,
                                  PIR_INVALID};
    uint32_t event_at, event_signal;
    int read = next_event(&event_at, &event_signal, duration);
    for (uint32_t now = 0; now < duration; ++now) {
        if (read > 0 && event_at == now) {
            signal = signals[event_signal];
            read = next_event(&event_at, &event_signal, duration);
        }
        if (read < 0 || (read > 0 && event_at <= now)) {
            fputs("Expected ordered unique events: 0=low, 1=high, 2=power off, "
                  "3=indeterminate, 4=invalid\n",
                  stderr);
            return 2;
        }
        bool next = pir_step(&policy, now, signal);
        if (next != output) {
            printf("%" PRIu32 " %u\n", now, (unsigned)next);
            output = next;
        }
    }
    return 0;
}
