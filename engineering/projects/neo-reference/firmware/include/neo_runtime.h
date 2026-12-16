#ifndef NEO_RUNTIME_H
#define NEO_RUNTIME_H
#include "neo_grid.h"
#include "neo_hw.h"
#include "neo_lv.h"
#include <stdatomic.h>

#define NEO_ADC_MAX 12u
#define NEO_PRIORITY_SYSTICK 0x00u
#define NEO_PRIORITY_ADC_DMA 0x20u
#define NEO_PRIORITY_UART 0x40u
#define NEO_PEER_BYTES 92u
#define NEO_UART_RING 256u
#define NEO_CAL_MAGIC 0x4e454f43u
#define NEO_CAL_VERSION 1u
#define NEO_CAL_PHYSICAL 1u
#define NEO_CAL_MODEL 2u

enum neo_runtime_error {
    NEO_RT_CALIBRATION = 1u,
    NEO_RT_ADC = 2u,
    NEO_RT_OVERRUN = 4u,
    NEO_RT_DEADLINE = 8u,
    NEO_RT_PEER = 16u,
    NEO_RT_UART = 32u
};
/* Signed physical milli-units = (raw-offset)*gain_q16/65536 + base_milli.
 * CRC detects accidental corruption; it is not an authenticity/security credential.
 * MODEL records are accepted only by an explicit host-test initialization argument. */
typedef struct {
    uint32_t magic, version, domain, channels, flags, pv_mask;
    int32_t offset[NEO_ADC_MAX], gain_q16[NEO_ADC_MAX], base_milli[NEO_ADC_MAX];
    uint32_t crc32;
} neo_calibration;
extern const neo_calibration neo_factory_calibration;
uint32_t neo_calibration_crc(const neo_calibration *c);
bool neo_calibration_valid(const neo_calibration *c, enum neo_domain domain, unsigned channels,
                           bool allow_model);
bool neo_calibration_convert(const neo_calibration *c, const uint16_t *raw, int32_t *milli);

typedef struct {
    uint8_t rx[NEO_UART_RING], tx[NEO_UART_RING];
    atomic_uint_least16_t rx_head, rx_tail, tx_head, tx_tail;
    atomic_uint_least32_t errors;
} neo_uart_queue;

typedef struct {
    neo_sample sample;
    uint32_t sequence, received_ms, permission_mw, upstream_limit_mw, delivered_mw, faults;
    bool valid, ready;
} neo_peer;

typedef struct {
    neo_hw *hw;
    enum neo_domain domain;
    const neo_calibration *calibration;
    bool calibration_valid, have_frame, expected_second, have_peer_sequence;
    neo_control control;
    neo_grid grid;
    neo_lv lv;
    neo_sample sample;
    neo_peer peer;
    volatile uint32_t errors, frames, last_frame_us, last_frame_ms;
    uint32_t last_step_ms;
    uint32_t last_peer_tx_ms, peer_tx_sequence, max_isr_cycles, deadline_cycles;
    uint32_t raw_faults, delivered_mw, permission_mw, observed_pv_mw, upstream_limit_mw;
    float grid_output[11], lv_output[10], current_square_lp;
    uint32_t shadow_enable_mask;
    int32_t converted[NEO_ADC_MAX];
    uint16_t raw[NEO_ADC_MAX];
    neo_uart_queue debug_uart, link_uart;
    uint8_t debug_frame[16], peer_frame[NEO_PEER_BYTES];
    unsigned debug_used, peer_used;
    uint8_t command_mailbox[16], peer_mailbox[NEO_PEER_BYTES];
    uint8_t telemetry_mailbox[NEO_PEER_BYTES], response_mailbox[24];
    atomic_bool command_pending, peer_pending, telemetry_pending, response_pending;
    uint32_t debug_uart_errors, link_uart_errors, irq_link_errors;
} neo_runtime;

void neo_runtime_init(neo_runtime *r, neo_hw *h, enum neo_domain domain,
                      const neo_calibration *calibration, bool allow_model, uint32_t now_ms);
/* Real target IRQ entry paths. Completed ping-pong half copied before processing. */
void neo_runtime_dma_irq(neo_runtime *r, uint32_t now_ms, uint32_t now_us);
void neo_runtime_uart_irq(neo_runtime *r, bool link);
/* Nonblocking foreground parser; state-changing commands are applied in ADC IRQ. */
void neo_runtime_service(neo_runtime *r);
void neo_runtime_finish_isr(neo_runtime *r, uint32_t elapsed_cycles);
void neo_runtime_check_progress(neo_runtime *r, uint32_t now_ms);
/* Coherent SysTick snapshot; retry if handler/tick-pending changes across VAL. */
bool neo_runtime_time_snapshot(uint32_t ms_before, uint32_t pending_before, uint32_t value,
                               uint32_t pending_after, uint32_t ms_after, uint32_t *now_ms,
                               uint32_t *now_us);
/* Read-only encoded local measurement transport, not remote arming authority. */
void neo_runtime_peer_encode(neo_runtime *r, uint8_t frame[NEO_PEER_BYTES], uint32_t now_ms);
#endif
