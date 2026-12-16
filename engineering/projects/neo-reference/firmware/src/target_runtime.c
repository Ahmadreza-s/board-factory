#include "board-contract.h"
#include "neo_memory.h"
#include "neo_runtime.h"

_Static_assert(NEO_ADC_BINDING_COUNT <= NEO_ADC_MAX, "DMA frame capacity");
_Static_assert(ATOMIC_BOOL_LOCK_FREE == 2, "IRQ mailbox requires lock-free byte stores");
static uint32_t get32(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
static void put32(uint8_t *p, uint32_t value) {
    for (unsigned i = 0; i < 4; i++)
        p[i] = (uint8_t)(value >> (8u * i));
}
static float bounded(float v, float low, float high) { return v < low ? low : v > high ? high : v; }
static uint32_t age(uint32_t now, uint32_t then) { return now - then; }
static void fault(neo_runtime *r, uint32_t errors, uint32_t faults) {
    r->errors |= errors;
    r->shadow_enable_mask = 0;
    r->control.faults |= faults;
    neo_disarm(&r->control);
    neo_hw_force_off(r->hw);
}
static void queue_init(neo_uart_queue *q) {
    memset(q, 0, sizeof(*q));
    atomic_init(&q->rx_head, 0);
    atomic_init(&q->rx_tail, 0);
    atomic_init(&q->tx_head, 0);
    atomic_init(&q->tx_tail, 0);
    atomic_init(&q->errors, 0);
}
static bool receive_byte(neo_uart_queue *q, uint8_t *value) {
    uint16_t tail = atomic_load_explicit(&q->rx_tail, memory_order_relaxed);
    uint16_t head = atomic_load_explicit(&q->rx_head, memory_order_acquire);
    if (head == tail)
        return false;
    *value = q->rx[tail];
    atomic_store_explicit(&q->rx_tail, (tail + 1u) % NEO_UART_RING, memory_order_release);
    return true;
}
static bool send_frame(neo_uart_queue *q, USART_TypeDef *uart, const uint8_t *bytes, unsigned n) {
    uint16_t head = atomic_load_explicit(&q->tx_head, memory_order_relaxed);
    uint16_t tail = atomic_load_explicit(&q->tx_tail, memory_order_acquire);
    if ((tail + NEO_UART_RING - head - 1u) % NEO_UART_RING < n) {
        atomic_fetch_add_explicit(&q->errors, 1, memory_order_relaxed);
        return false; /* Whole frame or nothing; never publish partial telemetry. */
    }
    for (unsigned i = 0; i < n; i++) {
        q->tx[head] = bytes[i];
        head = (head + 1u) % NEO_UART_RING;
    }
    atomic_store_explicit(&q->tx_head, head, memory_order_release);
    uart->CR1 |= USART_CR1_TXEIE_TXFNFIE;
    return true;
}
void neo_runtime_uart_irq(neo_runtime *r, bool link) {
    neo_uart_queue *q = link ? &r->link_uart : &r->debug_uart;
    USART_TypeDef *u = link ? r->hw->link : r->hw->debug;
    uint32_t status = u->ISR;
    if (status & (USART_ISR_ORE | USART_ISR_FE | USART_ISR_NE | USART_ISR_PE)) {
        u->ICR = USART_ICR_ORECF | USART_ICR_FECF | USART_ICR_NECF | USART_ICR_PECF;
        atomic_fetch_add_explicit(&q->errors, 1, memory_order_relaxed);
    }
    if (status & USART_ISR_RXNE_RXFNE) {
        uint8_t byte = (uint8_t)u->RDR;
        uint16_t head = atomic_load_explicit(&q->rx_head, memory_order_relaxed);
        uint16_t next = (head + 1u) % NEO_UART_RING;
        if (next == atomic_load_explicit(&q->rx_tail, memory_order_acquire))
            atomic_fetch_add_explicit(&q->errors, 1, memory_order_relaxed);
        else {
            q->rx[head] = byte;
            atomic_store_explicit(&q->rx_head, next, memory_order_release);
        }
    }
    if ((status & USART_ISR_TXE_TXFNF) && (u->CR1 & USART_CR1_TXEIE_TXFNFIE)) {
        uint16_t tail = atomic_load_explicit(&q->tx_tail, memory_order_relaxed);
        if (tail == atomic_load_explicit(&q->tx_head, memory_order_acquire))
            u->CR1 &= ~USART_CR1_TXEIE_TXFNFIE;
        else {
            u->TDR = q->tx[tail];
            atomic_store_explicit(&q->tx_tail, (tail + 1u) % NEO_UART_RING, memory_order_release);
        }
    }
}
static void flush_response(neo_runtime *r) {
    if (atomic_load_explicit(&r->response_pending, memory_order_acquire)) {
        uint8_t p[24];
        memcpy(p, r->response_mailbox, sizeof(p));
        atomic_store_explicit(&r->response_pending, false, memory_order_release);
        uint16_t crc = neo_crc16(p, 22);
        p[22] = (uint8_t)crc;
        p[23] = (uint8_t)(crc >> 8);
        (void)send_frame(&r->debug_uart, r->hw->debug, p, sizeof(p));
    }
    if (atomic_load_explicit(&r->telemetry_pending, memory_order_acquire)) {
        uint8_t p[NEO_PEER_BYTES];
        memcpy(p, r->telemetry_mailbox, sizeof(p));
        atomic_store_explicit(&r->telemetry_pending, false, memory_order_release);
        uint16_t crc = neo_crc16(p, 90);
        p[90] = (uint8_t)crc;
        p[91] = (uint8_t)(crc >> 8);
        (void)send_frame(&r->link_uart, r->hw->link, p, sizeof(p));
    }
}
void neo_runtime_service(neo_runtime *r) {
    /* CRC calculation and whole UART-frame enqueue stay OUTSIDE the control IRQ. */
    flush_response(r);
    uint32_t errors = atomic_load_explicit(&r->debug_uart.errors, memory_order_acquire);
    if (errors != r->debug_uart_errors) {
        r->debug_uart_errors = errors;
        r->debug_used = 0;
    }
    errors = atomic_load_explicit(&r->link_uart.errors, memory_order_acquire);
    if (errors != r->link_uart_errors) {
        r->link_uart_errors = errors;
        r->peer_used = 0;
    }
    uint8_t b;
    unsigned budget = NEO_UART_RING;
    while (budget-- && !atomic_load_explicit(&r->command_pending, memory_order_acquire) &&
           receive_byte(&r->debug_uart, &b)) {
        if (!r->debug_used && b != 0xa5)
            continue;
        r->debug_frame[r->debug_used++] = b;
        if (r->debug_used == sizeof(r->debug_frame)) {
            memcpy(r->command_mailbox, r->debug_frame, sizeof(r->debug_frame));
            atomic_store_explicit(&r->command_pending, true, memory_order_release);
            r->debug_used = 0;
        }
    }
    budget = NEO_UART_RING;
    while (budget-- && !atomic_load_explicit(&r->peer_pending, memory_order_acquire) &&
           receive_byte(&r->link_uart, &b)) {
        if (!r->peer_used && b != 0xc3)
            continue;
        r->peer_frame[r->peer_used++] = b;
        if (r->peer_used == NEO_PEER_BYTES) {
            const uint8_t *p = r->peer_frame;
            uint16_t crc = (uint16_t)p[90] | (uint16_t)p[91] << 8;
            if (p[1] == 1 && p[2] == (r->domain == NEO_LV ? NEO_HV : NEO_LV) && !(p[3] & ~7u) &&
                !(get32(p + 12) & ~15u) && p[88] == 0 && p[89] == 0 && neo_crc16(p, 90) == crc) {
                memcpy(r->peer_mailbox, p, NEO_PEER_BYTES);
                atomic_store_explicit(&r->peer_pending, true, memory_order_release);
            }
            r->peer_used = 0;
        }
    }
}
static void adopt_peer(neo_runtime *r, uint32_t now_ms) {
    if (!atomic_load_explicit(&r->peer_pending, memory_order_acquire))
        return;
    const uint8_t *p = r->peer_mailbox;
    uint32_t sequence = get32(p + 4);
    uint32_t delta = sequence - r->peer.sequence;
    if (!r->have_peer_sequence || (delta != 0 && delta <= 0x7fffffffu)) {
        neo_peer peer = {0};
        peer.sequence = sequence;
        peer.received_ms = now_ms;
        peer.valid = (p[3] & 1u) != 0;
        peer.ready = (p[3] & 2u) != 0;
        peer.sample.grid_synced = (p[3] & 4u) != 0;
        peer.sample.pv_mask = (uint8_t)get32(p + 12);
        for (unsigned i = 0; i < 4; i++) {
            peer.sample.pv_mv[i] = (int32_t)get32(p + 16 + 4u * i);
            peer.sample.pv_ma[i] = (int32_t)get32(p + 32 + 4u * i);
        }
        peer.sample.lv_bus_mv = (int32_t)get32(p + 48);
        peer.sample.hv_bus_mv = (int32_t)get32(p + 52);
        peer.sample.grid_rms_mv = (int32_t)get32(p + 56);
        peer.sample.grid_rms_ma = (int32_t)get32(p + 60);
        peer.sample.grid_millihz = (int32_t)get32(p + 64);
        peer.sample.temperature_mc = (int32_t)get32(p + 68);
        peer.permission_mw = get32(p + 72);
        peer.upstream_limit_mw = get32(p + 76);
        peer.delivered_mw = get32(p + 80);
        peer.faults = get32(p + 84);
        if (peer.permission_mw > 5000000 || peer.upstream_limit_mw > 5000000 ||
            peer.delivered_mw > 5000000 || peer.sample.lv_bus_mv < 0 ||
            peer.sample.lv_bus_mv > 100000 || peer.sample.hv_bus_mv < 0 ||
            peer.sample.hv_bus_mv > 500000 || peer.sample.grid_rms_mv < 0 ||
            peer.sample.grid_rms_mv > 300000 || peer.sample.grid_rms_ma < 0 ||
            peer.sample.grid_rms_ma > 30000 || peer.sample.grid_millihz < 0 ||
            peer.sample.grid_millihz > 70000 || peer.sample.temperature_mc < -40000 ||
            peer.sample.temperature_mc > 125000)
            peer.valid = false;
        for (unsigned i = 0; i < 4; i++)
            if (peer.sample.pv_mv[i] < 0 || peer.sample.pv_mv[i] > 60000 ||
                peer.sample.pv_ma[i] < -100 || peer.sample.pv_ma[i] > 20000)
                peer.valid = false;
        r->peer = peer;
        r->have_peer_sequence = true;
    }
    atomic_store_explicit(&r->peer_pending, false, memory_order_release);
}
static void pack_peer(neo_runtime *r, uint8_t p[NEO_PEER_BYTES], uint32_t now_ms) {
    memset(p, 0, NEO_PEER_BYTES);
    p[0] = 0xc3;
    p[1] = 1;
    p[2] = (uint8_t)r->domain;
    p[3] = (r->sample.valid ? 1u : 0u) | (r->control.request.permit ? 2u : 0u) |
           (r->sample.grid_synced ? 4u : 0u);
    put32(p + 4, ++r->peer_tx_sequence);
    put32(p + 8, now_ms); /* Diagnostic sender time; freshness uses LOCAL receive time. */
    put32(p + 12, r->sample.pv_mask);
    for (unsigned i = 0; i < 4; i++) {
        put32(p + 16 + i * 4u, (uint32_t)r->sample.pv_mv[i]);
        put32(p + 32 + i * 4u, (uint32_t)r->sample.pv_ma[i]);
    }
    put32(p + 48, (uint32_t)r->sample.lv_bus_mv);
    put32(p + 52, (uint32_t)r->sample.hv_bus_mv);
    put32(p + 56, (uint32_t)r->sample.grid_rms_mv);
    put32(p + 60, (uint32_t)r->sample.grid_rms_ma);
    put32(p + 64, (uint32_t)r->sample.grid_millihz);
    put32(p + 68, (uint32_t)r->sample.temperature_mc);
    put32(p + 72, r->permission_mw);
    put32(p + 76, r->upstream_limit_mw);
    put32(p + 80, r->delivered_mw);
    put32(p + 84, r->control.faults);
}
void neo_runtime_peer_encode(neo_runtime *r, uint8_t p[NEO_PEER_BYTES], uint32_t now_ms) {
    pack_peer(r, p, now_ms);
    uint16_t crc = neo_crc16(p, 90);
    p[90] = (uint8_t)crc;
    p[91] = (uint8_t)(crc >> 8);
}
#if NEO_DOMAIN == 1
static float root(float x) {
    if (x <= 0)
        return 0;
    float a = x > 1 ? x : 1;
    for (unsigned i = 0; i < 12; i++)
        a = .5f * (a + x / a);
    return a;
}
#endif
static bool local_sample(neo_runtime *r, uint32_t now_ms) {
    neo_sample *s = &r->sample;
    s->valid = false;
    s->synchronized = false;
    s->age_ms = 0;
    s->hardware_arm = (r->hw->gpio[3]->IDR & (1u << 3)) != 0;
    s->hardware_trip = !(r->hw->gpio[0]->IDR & (1u << 12));
    s->peer_age_ms = r->have_peer_sequence ? age(now_ms, r->peer.received_ms) : UINT32_MAX;
    s->peer_permit = r->peer.valid && r->peer.ready && !r->peer.faults && s->peer_age_ms <= 50 &&
                     (r->hw->gpio[4]->IDR & 1u);
    /* Acquisition/timing failures stop watchdog feeding and require reset. A
     * debug CLEAR cannot advertise READY while that fatal reset gate persists. */
    if (!r->calibration_valid || (r->errors & (NEO_RT_OVERRUN | NEO_RT_DEADLINE)))
        return false;
    if (!neo_calibration_convert(r->calibration, r->raw, r->converted)) {
        fault(r, NEO_RT_ADC, NEO_SENSOR);
        return false;
    }
    const int32_t *v = r->converted;
#if NEO_DOMAIN == 0
    s->pv_mask = (uint8_t)r->calibration->pv_mask;
    uint32_t observed = 0, remainder = 0, permission = 0;
    for (unsigned i = 0; i < 4; i++) {
        s->pv_mv[i] = v[i];
        s->pv_ma[i] = v[i + 4u];
        if (!(s->pv_mask & (1u << i)))
            continue;
        if (s->pv_mv[i] < 0 || s->pv_mv[i] > 60000 || s->pv_ma[i] < -100 || s->pv_ma[i] > 20000) {
            fault(r, NEO_RT_ADC, NEO_PV);
            return false;
        }
        if (s->pv_ma[i] > 0) {
            uint32_t product = (uint32_t)s->pv_mv[i] * (uint32_t)s->pv_ma[i];
            observed += product / 1000u;
            remainder += product % 1000u;
        }
    }
    for (unsigned i = 0; i < 4; i++)
        if ((s->pv_mask & (1u << i)) && s->pv_mv[i] >= 16000)
            permission += (uint32_t)s->pv_mv[i] * 18u;
    r->permission_mw = (permission * 900u) / 1000u;
    r->observed_pv_mw = observed + remainder / 1000u;
    s->lv_bus_mv = v[NEO_ADC_BUS_SENSE_INDEX];
    s->hv_bus_mv = r->peer.valid ? r->peer.sample.hv_bus_mv : 0;
    s->grid_rms_mv = r->peer.valid ? r->peer.sample.grid_rms_mv : 0;
    s->grid_rms_ma = r->peer.valid ? r->peer.sample.grid_rms_ma : 0;
    s->grid_millihz = r->peer.valid ? r->peer.sample.grid_millihz : 0;
    s->grid_synced = r->peer.valid && r->peer.sample.grid_synced;
    r->upstream_limit_mw = r->peer.valid ? r->peer.upstream_limit_mw : 0;
    int32_t psfb_ma = v[NEO_ADC_PSFB_I_SENSE_INDEX];
    if (psfb_ma < 0 || psfb_ma > 55000) {
        fault(r, NEO_RT_ADC, NEO_SENSOR);
        return false;
    }
    float input[20] = {0};
    for (unsigned i = 0; i < 4; i++) {
        input[i] = (float)s->pv_mv[i] / 1000.0f;
        input[4u + i] = (float)s->pv_ma[i] / 1000.0f;
        input[8u + i] = (float)r->control.request.pv_ref_mv[i] / 1000.0f;
    }
    input[12] = (float)s->lv_bus_mv / 1000.0f;
    input[13] = (float)s->hv_bus_mv / 1000.0f;
    input[14] = (float)r->upstream_limit_mw / 1000.0f;
    input[15] = r->control.request.boost && r->control.request.psfb ? 1 : 0;
    input[16] = s->hardware_trip || r->control.faults ? 1 : 0;
    input[17] = s->peer_permit ? 1 : 0;
    input[18] = 0;
    input[19] = (float)psfb_ma / 1000.0f;
    neo_lv_sample(&r->lv, input, r->lv_output);
    if (r->lv_output[5] > .5f)
        fault(r, 0, NEO_LV_BUS);

#else
    s->pv_mask = r->peer.valid ? r->peer.sample.pv_mask : 0;
    for (unsigned i = 0; i < 4; i++) {
        s->pv_mv[i] = r->peer.valid ? r->peer.sample.pv_mv[i] : 0;
        s->pv_ma[i] = r->peer.valid ? r->peer.sample.pv_ma[i] : 0;
    }
    s->lv_bus_mv = r->peer.valid ? r->peer.sample.lv_bus_mv : 0;
    s->hv_bus_mv = v[NEO_ADC_BUS_SENSE_INDEX];
    int32_t dc_ma = v[NEO_ADC_DC_I_SENSE_INDEX];
    if (dc_ma < 0 || dc_ma > 25000 || s->hv_bus_mv < 0 || s->hv_bus_mv > 450000) {
        fault(r, NEO_RT_ADC, NEO_SENSOR | NEO_HV_BUS);
        return false;
    }
    uint32_t bus_mv = (uint32_t)s->hv_bus_mv;
    uint32_t delivered =
        (bus_mv / 1000u) * (uint32_t)dc_ma + ((bus_mv % 1000u) * (uint32_t)dc_ma) / 1000u;
    if (delivered > 5000000u) {
        fault(r, NEO_RT_ADC, NEO_HV_BUS);
        return false;
    }
    r->delivered_mw = (uint32_t)delivered;
    r->permission_mw = r->peer.valid ? r->peer.permission_mw : 0;
    float current = (float)v[NEO_ADC_GRID_I_SENSE_INDEX] / 1000.0f;
    r->current_square_lp += .002f * (current * current - r->current_square_lp);
    if (age(now_ms, r->last_step_ms) >= 1u)
        s->grid_rms_ma = (int32_t)(root(r->current_square_lp) * 1000.0f);
    float input[11] = {(float)v[NEO_ADC_GRID_V_SENSE_INDEX] / 1000.0f,
                       current,
                       (float)s->hv_bus_mv / 1000.0f,
                       (float)r->permission_mw / 1000.0f,
                       (float)r->control.request.power_limit_mw / 1000.0f,
                       0,
                       r->control.state == NEO_RUN ? 1 : 0,
                       s->hardware_trip || r->control.faults ? 1 : 0,
                       s->peer_permit ? 1 : 0,
                       (float)r->delivered_mw / 1000.0f,
                       (float)r->control.reactive_mvar / 1000.0f};
    if (r->grid.nominal_hz != r->control.grid_hz && !r->control.armed)
        neo_grid_init(&r->grid, r->control.grid_hz);
    neo_grid_sample(&r->grid, input, r->grid_output);
    s->grid_rms_mv = (int32_t)(r->grid_output[8] * 1000.0f);
    s->grid_millihz = (int32_t)(r->grid_output[3] * 1000.0f);
    s->grid_synced = r->grid.locked && !r->grid.tripped;
    r->upstream_limit_mw = (uint32_t)(bounded(r->grid_output[9], 0, 3000) * 1000.0f);
    if (r->grid_output[5] > .5f)
        fault(r, 0, NEO_GRID);
#endif
    s->temperature_mc = v[NEO_ADC_TEMP_SENSE_INDEX];
    if (s->temperature_mc < -40000 || s->temperature_mc >= 80000 || s->lv_bus_mv < 0 ||
        s->lv_bus_mv > 88000 || s->hv_bus_mv < 0 || s->hv_bus_mv > 450000) {
        fault(r, NEO_RT_ADC, NEO_SENSOR);
        return false;
    }
    s->valid = s->synchronized = true;
    return true;
}
static void compare_transport(neo_runtime *r) {
    /* The intention mask is diagnostics only: never written to OENR in this build. */
    r->shadow_enable_mask = 0;
#if NEO_DOMAIN == 1
    bool enabled = r->control.request.bridge && !r->control.faults && r->grid_output[4] > .5f;
    float duty = enabled ? r->grid_output[1] : .5f;
    duty = bounded(duty, .025f, .975f);
    HRTIM_Timerx_TypeDef *a = &r->hw->hrtim->sTimerxRegs[0];
    HRTIM_Timerx_TypeDef *b = &r->hw->hrtim->sTimerxRegs[1];
    a->CMP1xR = (uint32_t)((float)a->PERxR * duty);
    b->CMP1xR = (uint32_t)((float)b->PERxR * (1.0f - duty));
    if (enabled)
        r->shadow_enable_mask = 0xf;
#else
    uint32_t channels = (uint32_t)r->lv_output[8];
    for (unsigned i = 0; i < 4; i++) {
        HRTIM_Timerx_TypeDef *t = &r->hw->hrtim->sTimerxRegs[i];
        bool enabled = r->control.request.boost && !r->control.faults && (channels & (1u << i)) &&
                       r->lv_output[i] > 0;
        /* CAD OUT1 is the HIGH switch; the algorithm returns LOW switch duty.
         * A zero algorithm command inhibits BOTH channels via the intended mask. */
        float high = enabled ? 1.0f - bounded(r->lv_output[i], .02f, .88f) : .5f;
        t->CMP1xR = (uint32_t)((float)t->PERxR * high);
        if (enabled)
            r->shadow_enable_mask |= 3u << (2u * i);
    }
    HRTIM_Timerx_TypeDef *a = &r->hw->hrtim->sTimerxRegs[4];
    HRTIM_Timerx_TypeDef *b = &r->hw->hrtim->sTimerxRegs[5];
    bool active = r->control.request.psfb && !r->control.faults && r->lv_output[4] > 0;
    uint32_t shift = active ? (uint32_t)(.5f * bounded(r->lv_output[4], 0, .94f) * b->PERxR) : 0;
    a->CMP1xR = a->PERxR / 2u;
    /* Atzero phase, coincident50% legs request zero primary voltage and both
     * pairs are inhibited. Compare points below256ticks are also inhibited. */
    if (shift >= 256u) {
        b->CMP1xR = shift;
        b->CMP2xR = shift + b->PERxR / 2u;
        r->shadow_enable_mask |= 0xf00u;
    } else {
        b->CMP1xR = 256u;
        b->CMP2xR = 256u + b->PERxR / 2u;
    }
#endif
    neo_hw_apply(r->hw, &r->control); /* Mandatory final physical mask. */
}
static void reply(neo_runtime *r, int result, uint32_t now_ms) {
    uint8_t p[24] = {0x5a, 1, (uint8_t)r->control.state, (uint8_t)(-result)};
    put32(p + 4, r->control.sequence);
    put32(p + 8, r->control.faults);
    put32(p + 12, r->control.request.power_limit_mw);
    put32(p + 16, now_ms);
    p[20] = 0;
    p[21] = r->calibration_valid ? 1 : 0;
    if (!atomic_load_explicit(&r->response_pending, memory_order_acquire)) {
        memcpy(r->response_mailbox, p, sizeof(p));
        atomic_store_explicit(&r->response_pending, true, memory_order_release);
    } else
        r->errors |= NEO_RT_UART;
}
void neo_runtime_init(neo_runtime *r, neo_hw *h, enum neo_domain domain,
                      const neo_calibration *calibration, bool allow_model, uint32_t now_ms) {
    memset(r, 0, sizeof(*r));
    r->hw = h;
    r->domain = domain;
    r->calibration = calibration;
    r->calibration_valid =
        neo_calibration_valid(calibration, domain, NEO_ADC_BINDING_COUNT, allow_model);
    r->errors = r->calibration_valid ? 0 : NEO_RT_CALIBRATION;
    r->last_step_ms = now_ms;
    r->last_frame_ms = now_ms;
    r->last_peer_tx_ms = now_ms;
    /* Reserve256cycles for vector entry/exit/FPU stacking before the full frame deadline. */
    r->deadline_cycles = NEO_CPU_HZ / (domain == NEO_LV ? 50000u : 40000u) - 256u;
    neo_init(&r->control, domain, now_ms);
    neo_grid_init(&r->grid, 50);
    neo_lv_init(&r->lv);
    queue_init(&r->debug_uart);
    queue_init(&r->link_uart);
    atomic_init(&r->command_pending, false);
    atomic_init(&r->peer_pending, false);
    atomic_init(&r->telemetry_pending, false);
    atomic_init(&r->response_pending, false);
    neo_hw_force_off(h);
}
void neo_runtime_dma_irq(neo_runtime *r, uint32_t now_ms, uint32_t now_us) {
    neo_hw *h = r->hw;
    uint32_t status = h->dma_controller->ISR;
    h->dma_controller->IFCR = DMA_IFCR_CGIF1;
    uint32_t events = status & (DMA_ISR_HTIF1 | DMA_ISR_TCIF1);
    uint32_t remaining = h->dma->CNDTR;
    if ((status & DMA_ISR_TEIF1) || (h->adc->ISR & ADC_ISR_OVR)) {
        h->adc->ISR = ADC_ISR_OVR;
        fault(r, NEO_RT_ADC | NEO_RT_OVERRUN, NEO_SENSOR | NEO_TIMING);
        return;
    }
    if (!events)
        return;
    bool second = (events & DMA_ISR_TCIF1) != 0;
    if (events == (DMA_ISR_HTIF1 | DMA_ISR_TCIF1) || second != r->expected_second ||
        (!second && remaining > NEO_ADC_BINDING_COUNT) ||
        (second && remaining && remaining <= NEO_ADC_BINDING_COUNT) ||
        (r->have_frame && age(now_us, r->last_frame_us) > (r->domain == NEO_LV ? 60u : 75u))) {
        fault(r, NEO_RT_OVERRUN, NEO_TIMING);
        return;
    }
    unsigned offset = second ? NEO_ADC_BINDING_COUNT : 0;
    for (unsigned i = 0; i < NEO_ADC_BINDING_COUNT; i++)
        r->raw[i] = h->samples[offset + i];
    r->expected_second = !second;
    r->have_frame = true;
    r->last_frame_us = now_us;
    r->last_frame_ms = now_ms;
    r->frames++;
    uint32_t link_errors = atomic_load_explicit(&r->link_uart.errors, memory_order_acquire);
    if (link_errors != r->irq_link_errors) {
        r->irq_link_errors = link_errors;
        r->errors |= NEO_RT_UART;
        if (r->control.armed)
            fault(r, NEO_RT_PEER, NEO_PEER);
    }
    adopt_peer(r, now_ms);
    bool was_armed = r->control.armed;
    bool good = local_sample(r, now_ms);
    if (r->sample.hardware_trip)
        fault(r, 0, NEO_TRIP);
    if (was_armed && !r->sample.hardware_arm)
        fault(r, 0, NEO_ARM_LOST);
    if (was_armed && (!good || !r->sample.peer_permit || r->sample.peer_age_ms > 50))
        fault(r, NEO_RT_PEER, good ? NEO_PEER : NEO_SENSOR);
    if (atomic_load_explicit(&r->command_pending, memory_order_acquire)) {
        int result = neo_command(&r->control, &r->sample, r->command_mailbox, 16);
        if (result == 0 && r->command_mailbox[2] == 3) {
            /* Both peers may restart after a deliberate discharged-bus CLEAR.
             * A restarted sender cannot reset the sequence window while armed. */
            r->have_peer_sequence = false;
            r->peer.valid = r->peer.ready = false;
            neo_grid_init(&r->grid, r->control.grid_hz);
            neo_lv_init(&r->lv);
        }
        reply(r, result, now_ms);
        atomic_store_explicit(&r->command_pending, false, memory_order_release);
    }
    if (age(now_ms, r->last_step_ms) >= 1u) {
        r->last_step_ms = now_ms;
        neo_step(&r->control, &r->sample, now_ms);
    }
#if NEO_DOMAIN == 1
    if (good && r->control.armed && !r->control.faults && r->sample.peer_permit &&
        (r->control.state == NEO_PRECHARGE || r->control.state == NEO_WAIT_GRID)) {
        bool pv_voltage = false;
        for (unsigned channel = 0; channel < 4; channel++)
            if ((r->sample.pv_mask & (1u << channel)) && r->sample.pv_mv[channel] >= 20000)
                pv_voltage = true;
        /* Explicit bounded startup probe, NOT a measured available/delivered power
         * claim. Taper at420V avoids charging the DC link throughout grid settling. */
        uint32_t cap = r->control.requested_mw < 350000u ? r->control.requested_mw : 350000u;
        float watts = pv_voltage ? bounded(5.0f * (420.0f - (float)r->sample.hv_bus_mv / 1000.0f),
                                           0, (float)cap / 1000.0f)
                                 : 0;
        r->upstream_limit_mw = (uint32_t)(watts * 1000.0f);
    }
#endif
    compare_transport(r);
    if (age(now_ms, r->last_peer_tx_ms) >= 10u) {
        r->last_peer_tx_ms = now_ms;
        if (!atomic_load_explicit(&r->telemetry_pending, memory_order_acquire)) {
            pack_peer(r, r->telemetry_mailbox, now_ms);
            atomic_store_explicit(&r->telemetry_pending, true, memory_order_release);
        } else
            r->errors |= NEO_RT_UART;
    }
}
void neo_runtime_finish_isr(neo_runtime *r, uint32_t elapsed_cycles) {
    if (elapsed_cycles > r->max_isr_cycles)
        r->max_isr_cycles = elapsed_cycles;
    if (elapsed_cycles > r->deadline_cycles)
        fault(r, NEO_RT_DEADLINE, NEO_TIMING);
}
void neo_runtime_check_progress(neo_runtime *r, uint32_t now_ms) {
    if (age(now_ms, r->last_frame_ms) > 2u) {
        r->sample.valid = r->sample.synchronized = false;
        r->sample.age_ms = age(now_ms, r->last_frame_ms);
        fault(r, NEO_RT_OVERRUN, NEO_TIMING | NEO_SENSOR);
    }
}

bool neo_runtime_time_snapshot(uint32_t ms_before, uint32_t pending_before, uint32_t value,
                               uint32_t pending_after, uint32_t ms_after, uint32_t *now_ms,
                               uint32_t *now_us) {
    const uint32_t pending_tick = 1u << 26, reload = NEO_CPU_HZ / 1000u - 1u;
    if (ms_before != ms_after || ((pending_before ^ pending_after) & pending_tick) ||
        value > reload)
        return false;
    uint32_t ms = ms_before + ((pending_after & pending_tick) ? 1u : 0u);
    *now_ms = ms;
    *now_us = ms * 1000u + (reload - value) / (NEO_CPU_HZ / 1000000u);
    return true;
}
