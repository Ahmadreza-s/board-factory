/* Host execution of the target adapter with a limited shadow register model. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <libopencm3/cm3/common.h>

static volatile uint32_t *model_access(uint32_t address);
static void model_commit(void);
static void model_halt(void);

#undef MMIO32
#define MMIO32(address) (*model_access(address))
#define BF_DISABLE_INTERRUPTS() model_commit()
#define BF_ENABLE_INTERRUPTS() model_commit()
#define BF_HALT() model_halt()
#define main firmware_entry_point
#include "main.c"
#undef main

static unsigned checks;
#define CHECK(expression) do { \
    ++checks; \
    if (!(expression)) { \
        fprintf(stderr, "Register model failure at line %d: %s\n", __LINE__, #expression); \
        exit(EXIT_FAILURE); \
    } \
} while (0)

#define ADC_STATUS (ADC1 + 0x00U)
#define ADC_CONTROL (ADC1 + 0x08U)
#define ADC_DATA (ADC1 + 0x40U)
#define SERIAL_STATUS (USART1 + 0x1CU)
#define SERIAL_CLEAR (USART1 + 0x20U)
#define SERIAL_RECEIVE (USART1 + 0x24U)
#define SERIAL_TRANSMIT (USART1 + 0x28U)
#define BUS_CONTROL (I2C1 + 0x00U)
#define BUS_TRANSFER (I2C1 + 0x04U)
#define BUS_STATUS (I2C1 + 0x18U)
#define BUS_CLEAR (I2C1 + 0x1CU)
#define BUS_RECEIVE (I2C1 + 0x24U)
#define BUS_TRANSMIT (I2C1 + 0x28U)
#define GPIO_OUTPUT(port) ((port) + 0x14U)
#define GPIO_SET_RESET(port) ((port) + 0x18U)
#define WATCHDOG_KEY 0x40003000U

typedef struct { uint32_t address; volatile uint32_t value; } shadow_register;
static shadow_register registers[64];
static shadow_register *pending;
static size_t register_count;
static uint32_t prior_value, serviced_at;
static uint16_t analog[2];
static unsigned adc_index, adc_starts, watchdog_feeds, watchdog_starts;
static unsigned bus_starts, bus_reads, bus_aborts;
static unsigned first_second_frames, lease_duration_ms;
static bool overrun, nack, bus_reading, bus_active;
static char serial[4096];
static size_t serial_length;

static shadow_register *bank(uint32_t address) {
    for (size_t i = 0; i < register_count; ++i)
        if (registers[i].address == address) return &registers[i];
    CHECK(register_count < sizeof(registers) / sizeof(*registers));
    shadow_register *entry = &registers[register_count++];
    entry->address = address;
    return entry;
}
#define RAW(address) (bank(address)->value)

static void model_halt(void) {
    fprintf(stderr, "Unexpected firmware fault handler in register model\n");
    exit(EXIT_FAILURE);
}

static void adc_result(void) {
    if (adc_index == BF_ADC_COUNT) {
        RAW(ADC_CONTROL) &= ~ADC_CR_ADSTART;
        RAW(ADC_STATUS) = ADC_ISR_EOS;
        return;
    }
    unsigned physical = BF_ADC_COUNT == 1U ? BF_ADC0_CHANNEL : adc_index;
    CHECK(RAW(ADC1 + 0x28U) & (1U << physical));
    RAW(ADC_DATA) = analog[physical];
    RAW(ADC_STATUS) = ADC_ISR_EOC | (overrun ? ADC_ISR_OVR : 0U);
}

static void bus_transfer(uint32_t value) {
    if (!(value & I2C_CR2_START)) return;
    ++bus_starts;
    RAW(BUS_TRANSFER) &= ~I2C_CR2_START;
    CHECK((value & 0x3FFU) == 0x90U);
    if (nack) {
        RAW(BUS_STATUS) = BF_I2C_NACK | BF_I2C_STOP;
        bus_active = true;
        return;
    }
    if (value & I2C_CR2_RD_WRN) {
        CHECK(bus_active && !bus_reading && (RAW(BUS_STATUS) & BF_I2C_TC));
        CHECK(((value >> 16) & 255U) == 2U && (value & I2C_CR2_AUTOEND));
        bus_reading = true;
        bus_reads = 0;
        RAW(BUS_RECEIVE) = 0x12U;
        RAW(BUS_STATUS) = BF_I2C_RXNE | BF_I2C_BUSY;
    } else {
        CHECK(!bus_active && ((value >> 16) & 255U) == 1U && !(value & I2C_CR2_AUTOEND));
        bus_active = true;
        RAW(BUS_STATUS) = BF_I2C_TXIS | BF_I2C_BUSY;
    }
}

static void model_write(uint32_t address, uint32_t value) {
    switch (address) {
    case RCC_BASE:
        if (value & RCC_CR_HSION) RAW(address) |= RCC_CR_HSIRDY;
        break;
    case RCC_BASE + 0x34U:
        if (value & RCC_CR2_HSI14ON) RAW(address) |= RCC_CR2_HSI14RDY;
        break;
    case RCC_BASE + 0x24U:
        if (value & RCC_CSR_LSION) RAW(address) |= RCC_CSR_LSIRDY;
        break;
    case ADC_CONTROL:
        if (value & ADC_CR_ADCAL) RAW(address) &= ~ADC_CR_ADCAL;
        else if (value & ADC_CR_ADSTP) RAW(address) &= ~(ADC_CR_ADSTART | ADC_CR_ADSTP);
        else if ((value & ADC_CR_ADSTART) && !(prior_value & ADC_CR_ADSTART)) {
            adc_index = 0;
            ++adc_starts;
            adc_result();
        } else if (value & ADC_CR_ADEN) RAW(ADC_STATUS) |= ADC_ISR_ADRDY;
        break;
    case ADC_STATUS:
        RAW(address) = prior_value & ~value;
        break;
    case GPIO_SET_RESET(GPIOA):
    case GPIO_SET_RESET(GPIOB):
        RAW(address - 4U) = (RAW(address - 4U) | (value & 0xFFFFU)) & ~(value >> 16);
        RAW(address) = 0;
        break;
    case SERIAL_CLEAR:
        RAW(SERIAL_STATUS) &= ~value;
        RAW(address) = 0;
        break;
    case SERIAL_TRANSMIT:
        CHECK(value <= 255U && serial_length + 1U < sizeof(serial));
        serial[serial_length++] = (char)value;
        serial[serial_length] = '\0';
        break;
    case BUS_TRANSFER:
        bus_transfer(value);
        break;
    case BUS_TRANSMIT:
        CHECK(value == 0xA5U && bus_active && !bus_reading && (RAW(BUS_STATUS) & BF_I2C_TXIS));
        RAW(BUS_STATUS) = BF_I2C_TC | BF_I2C_BUSY;
        break;
    case BUS_CONTROL:
        if (!value && bus_active) {
            ++bus_aborts;
            bus_active = bus_reading = false;
            RAW(BUS_STATUS) = 0;
        }
        break;
    case BUS_CLEAR:
        RAW(BUS_STATUS) &= ~value;
        RAW(address) = 0;
        break;
    case WATCHDOG_KEY:
        if (value == 0xAAAAU) ++watchdog_feeds;
        if (value == 0xCCCCU) ++watchdog_starts;
        RAW(address) = 0;
        break;
    }
}

/* Apply write side effects before the next access. Data-register reads consume data. */
static void model_commit(void) {
    if (!pending) return;
    uint32_t address = pending->address;
    uint32_t value = pending->value;
    if (address == ADC_DATA) {
        CHECK(RAW(ADC_STATUS) & ADC_ISR_EOC);
        ++adc_index;
        adc_result();
    } else if (address == SERIAL_RECEIVE) RAW(SERIAL_STATUS) &= ~USART_ISR_RXNE;
    else if (address == BUS_RECEIVE) {
        CHECK(bus_active && bus_reading && (RAW(BUS_STATUS) & BF_I2C_RXNE));
        if (++bus_reads == 2U) {
            bus_active = bus_reading = false;
            RAW(BUS_STATUS) = BF_I2C_STOP;
        } else RAW(BUS_RECEIVE) = 0xABU;
    } else if (value != prior_value) model_write(address, value);
    pending = NULL;
}

static volatile uint32_t *model_access(uint32_t address) {
    model_commit();
    pending = bank(address);
    if (address == SERIAL_TRANSMIT || address == BUS_TRANSMIT) pending->value = UINT32_MAX;
    prior_value = pending->value;
    return &pending->value;
}

static void model_step(void) {
    step(&serviced_at);
    model_commit();
}

static void drain_serial(void) {
    for (size_t i = 0; i < sizeof(tx.data) && tx.head != tx.tail; ++i) model_step();
    CHECK(tx.head == tx.tail);
}

static void tick(void) {
    SysTick_Handler();
    model_commit();
    model_step();
    drain_serial();
}

static void clear_serial(void) { serial_length = 0; serial[0] = '\0'; }

static void command(const char *text, const char *expected) {
    clear_serial();
    for (; *text; ++text) {
        RAW(SERIAL_RECEIVE) = (uint8_t)*text;
        RAW(SERIAL_STATUS) |= USART_ISR_RXNE;
        model_step();
    }
    drain_serial();
    CHECK(strcmp(serial, expected) == 0);
}

static bool output_high(void) {
    return (RAW(GPIO_OUTPUT(BF_CONTROL_PORT)) & (1U << BF_CONTROL_PIN)) != 0;
}

static void pin_mode(uint32_t port, unsigned pin, uint32_t mode, uint32_t af) {
    CHECK(((RAW(port) >> (pin * 2U)) & 3U) == mode);
    CHECK(((RAW(port + (pin < 8U ? 0x20U : 0x24U)) >> ((pin % 8U) * 4U)) & 15U) == af);
}

static void startup_and_telemetry(void) {
    RAW(SERIAL_STATUS) = USART_ISR_TXE;
    initialize();
    model_commit();
    CHECK(RAW(0xE000E010U) == 7U && RAW(0xE000E014U) == BF_CLOCK_HZ / 1000U - 1U);
    CHECK(RAW(USART1) == (USART_CR1_UE | USART_CR1_TE | USART_CR1_RE));
    CHECK(RAW(USART1 + 0x0CU) == (BF_CLOCK_HZ + BF_UART_BAUD / 2U) / BF_UART_BAUD);
    CHECK(RAW(I2C1 + 0x10U) == BF_I2C_TIMINGR && RAW(BUS_CONTROL) == I2C_CR1_PE);
    CHECK(RAW(ADC1 + 0x28U) == BF_ADC_MASK && RAW(ADC1 + 0x14U) == 7U);
    CHECK(RAW(0x40003004U) == 3U && RAW(0x40003008U) == 624U);
    CHECK(watchdog_starts == 1U && watchdog_feeds == 1U && !output_high());
    pin_mode(BF_CONTROL_PORT, BF_CONTROL_PIN, 1U, 0U);
    pin_mode(BF_LED_PORT, BF_LED_PIN, 1U, 0U);
    pin_mode(BF_UART_TX_PORT, BF_UART_TX_PIN, 2U, BF_UART_TX_AF);
    pin_mode(BF_UART_RX_PORT, BF_UART_RX_PIN, 2U, BF_UART_RX_AF);
    pin_mode(BF_I2C_SCL_PORT, BF_I2C_SCL_PIN, 2U, BF_I2C_SCL_AF);
    pin_mode(BF_I2C_SDA_PORT, BF_I2C_SDA_PIN, 2U, BF_I2C_SDA_AF);
    CHECK(RAW(BF_I2C_SCL_PORT + 4U) & (1U << BF_I2C_SCL_PIN));
    CHECK(RAW(BF_I2C_SDA_PORT + 4U) & (1U << BF_I2C_SDA_PIN));
    pin_mode(BF_ADC0_PORT, BF_ADC0_PIN, 3U, 0U);
    analog[BF_ADC0_CHANNEL] = 2048U;
#if BF_ADC_COUNT == 2
    pin_mode(BF_ADC1_PORT, BF_ADC1_PIN, 3U, 0U);
    analog[BF_ADC1_CHANNEL] = 3071U;
#endif
    command("OUT 1\n", "ERR UNSAFE\r\n");
    clear_serial();
    for (unsigned i = 0; i < 1000U; ++i) tick();
    CHECK(adc_starts == BF_SAMPLE_RATE_HZ && watchdog_feeds == 1001U);
    CHECK(serial_length == BF_ADC_COUNT * BF_SAMPLE_RATE_HZ * 9U);
    first_second_frames = (unsigned)(serial_length / 9U);
    const char expected[] =
        "A0 0800\r\n"
#if BF_ADC_COUNT == 2
        "A1 0BFF\r\n"
#endif
        ;
    for (size_t i = 0; i < serial_length; i += sizeof(expected) - 1U)
        CHECK(memcmp(serial + i, expected, sizeof(expected) - 1U) == 0);
    command("GET 0\n", "V0 2048 1650 N\r\n");
}

static void bus_and_faults(void) {
    command("OUT 1\n", "OK OUT 1\r\n");
    CHECK(output_high());
    RAW(SERIAL_RECEIVE) = 'O';
    RAW(SERIAL_STATUS) |= USART_ISR_RXNE | USART_ISR_FE;
    model_step();
    CHECK(!(RAW(SERIAL_STATUS) & (USART_ISR_RXNE | USART_ISR_FE)));
    CHECK(!output_high() && (app.faults & BF_FAULT_UART));
    command("UT 1\n", "ERR FRAME\r\n");
    command("CLEAR\n", "OK CLEAR\r\n");
    command("OUT 1\n", "OK OUT 1\r\n");
    CHECK(output_high());
    command("I2C 48 A5 2\n", "I 12 AB\r\n");
    CHECK(!output_high() && bus_starts == 2U && bus_reads == 2U && !bus_active);
    nack = true;
    command("I2C 48 A5 2\n", "ERR I2C 1\r\n");
    CHECK(!output_high() && bus_aborts == 1U && RAW(BUS_CONTROL) == I2C_CR1_PE);
    CHECK(RAW(BUS_TRANSFER) == 0);
    nack = false;
    command("CLEAR\n", "OK CLEAR\r\n");
    command("OUT 1\n", "OK OUT 1\r\n");
    CHECK(output_high());
    unsigned before = adc_starts;
    overrun = true;
    clear_serial();
    for (unsigned i = 0; i < 1000U && adc_starts == before; ++i) tick();
    CHECK(adc_starts == before + 1U && serial_length == 0);
    CHECK(!output_high() && !app.valid_mask && (app.faults & BF_FAULT_ADC));
    CHECK(!(RAW(ADC_STATUS) & (ADC_ISR_EOC | ADC_ISR_OVR)));
    overrun = false;
    before = adc_starts;
    for (unsigned i = 0; i < 1000U && adc_starts == before; ++i) tick();
    CHECK(adc_starts == before + 1U && app.valid_mask && !output_high());
    command("GET 0\n", "V0 2048 1650 N\r\n");
    command("CLEAR\n", "OK CLEAR\r\n");
}

static void lease_interrupt(void) {
    command("OUT 1\n", "OK OUT 1\r\n");
    CHECK(output_high());
    uint32_t started = milliseconds;
    clear_serial();
    for (unsigned i = 0; i < 999U; ++i) tick();
    CHECK(output_high());
    unsigned before = watchdog_feeds;
    SysTick_Handler(); /* The deadline is enforced even before the next main-loop step. */
    model_commit();
    CHECK(!output_high() && watchdog_feeds == before);
    lease_duration_ms = milliseconds - started;
    model_step();
    CHECK(watchdog_feeds == before + 1U);
}

int main(void) {
    startup_and_telemetry();
    bus_and_faults();
    lease_interrupt();
    printf("{\"status\":\"passed\",\"assertions\":%u,\"adc_channels\":%u,"
           "\"sample_rate_hz\":%u,\"uart_baud\":%u,\"physical_adc0_channel\":%u,"
           "\"modeled_telemetry_frames_first_second\":%u,\"modeled_output_lease_ms\":%u}\n",
           checks, BF_ADC_COUNT, BF_SAMPLE_RATE_HZ, BF_UART_BAUD, BF_ADC0_CHANNEL,
           first_second_frames, lease_duration_ms);
    return 0;
}
