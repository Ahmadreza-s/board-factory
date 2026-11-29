import type { Project } from '../project';
import { remoteCircuitForKey, remoteKeys } from '../learning/examples';

export const remoteCarrierHz = 3333333 / 88;
export const remoteSources = [
  'https://ww1.microchip.com/downloads/en/DeviceDoc/ATtiny1614-16-17-DataSheet-DS40002204A.pdf',
  'https://ww1.microchip.com/downloads/en/Appnotes/AN2933-DC-Motor-Control-with-Touch-Interface-and-IR00002933A.pdf',
  'https://www.vishay.com/docs/81010/tsal6200.pdf',
];
export function irFrame(address: number, command: number) {
  const bytes = [address & 255, 255 ^ (address & 255), command & 255, 255 ^ (command & 255)];
  const pulses = [
    { mark: true, us: 9000 },
    { mark: false, us: 4500 },
  ];
  for (const b of bytes)
    for (let i = 0; i < 8; i++)
      pulses.push({ mark: true, us: 562 }, { mark: false, us: b & (1 << i) ? 1687 : 562 });
  pulses.push({ mark: true, us: 562 });
  return { bytes, pulses, durationUs: pulses.reduce((total, p) => total + p.us, 0) };
}
export function keyProfile(p: Project) {
  const wanted = remoteCircuitForKey().parts,
    actual = p.circuit.parts;
  if (
    actual.length !== wanted.length ||
    wanted.some(
      (e) => !actual.some((a) => a.id === e.id && a.type === e.type && a.p === e.p && a.n === e.n),
    ) ||
    p.circuit.output !== 'adc_key'
  )
    throw Error(
      'Remote firmware requires the three-key reference connections. Restore the reference wiring or adapt its key decoder.',
    );
  const value = (id: string) => actual.find((e) => e.id === id)!.value;
  if (Math.abs(value('V1') - 3.3) > 0.001)
    throw Error('The ACQ4 remote core requires the 3.3 V supply profile.');
  const pullup = value('R1');
  const keys = remoteKeys.map((k, i) => {
    const r = value(k.resistor);
    if (!(r >= 100 && pullup >= 100 && r <= 100000 && pullup <= 100000))
      throw Error('Key resistances must be between 100 Ω and 100 kΩ for this prototype.');
    const adc = Math.round((1023 * r) / (pullup + r));
    const low = Math.max(0, Math.floor((1023 * (0.95 * r)) / (1.05 * pullup + 0.95 * r)) - 6);
    const high = Math.min(1023, Math.ceil((1023 * (1.05 * r)) / (0.95 * pullup + 1.05 * r)) + 6);
    return { ...k, ohms: r, adc, low, high, command: p.remote?.commands[i] ?? k.command };
  });
  if (
    keys.some(
      (k, i) =>
        k.high >= 1004 || keys.some((o, j) => j !== i && k.low <= o.high && o.low <= k.high),
    )
  )
    throw Error(
      'ADC windows overlap or approach the idle level. Choose more widely separated resistor ratios.',
    );
  return { keys, address: p.remote?.address ?? 0, pullup };
}
export function remoteFirmware(p: Project) {
  const { keys, address } = keyProfile(p);
  return `/* Board Factory three-key IR remote. ATtiny1614, ACQ4 hardware, factory 20 MHz / 6.
 * PA4/AIN4: filtered keypad input. PB2/WO2: IR emitter through 680 ohms.
 * One NEC frame per stable press. Use codes measured for the target receiver.
 */
#ifndef F_CPU
#define F_CPU 3333333UL
#endif
#include <avr/io.h>
#include <stdint.h>
#include <util/delay.h>

static const uint8_t address = ${address};
static const uint8_t commands[3] = {${keys.map((k) => k.command).join(', ')}};
static const uint16_t low[3] = {${keys.map((k) => k.low).join(', ')}};
static const uint16_t high[3] = {${keys.map((k) => k.high).join(', ')}};

static void carrier(uint8_t on) {
    TCA0.SINGLE.CTRLB = TCA_SINGLE_WGMODE_SINGLESLOPE_gc | (on ? TCA_SINGLE_CMP2EN_bm : 0);
}
static void mark_bit(void) {
    carrier(1); _delay_us(562); carrier(0);
}
static void transmit_byte(uint8_t value) {
    for (uint8_t i = 0; i < 8; i++) {
        mark_bit();
        if (value & 1) { _delay_us(1687); } else { _delay_us(562); }
        value >>= 1;
    }
}
static void transmit(uint8_t command) {
    carrier(1); _delay_ms(9); carrier(0); _delay_us(4500);
    transmit_byte(address); transmit_byte((uint8_t)~address);
    transmit_byte(command); transmit_byte((uint8_t)~command);
    mark_bit();
}
static uint8_t read_key(void) {
    ADC0.COMMAND = ADC_STCONV_bm;
    while (!(ADC0.INTFLAGS & ADC_RESRDY_bm)) {}
    uint16_t value = ADC0.RES;
    ADC0.INTFLAGS = ADC_RESRDY_bm;
    for (uint8_t i = 0; i < 3; i++)
        if (value >= low[i] && value <= high[i]) return i;
    return value >= 1005 ? 3 : 4; /* Released or unrecognized voltage */
}
int main(void) {
    PORTB.OUTCLR = PIN2_bm;
    PORTB.DIRSET = PIN2_bm;
    PORTA.PIN4CTRL = PORT_ISC_INPUT_DISABLE_gc;
    ADC0.CTRLC = ADC_PRESC_DIV16_gc | ADC_REFSEL_VDDREF_gc;
    ADC0.SAMPCTRL = 16;
    ADC0.MUXPOS = ADC_MUXPOS_AIN4_gc;
    ADC0.CTRLA = ADC_ENABLE_bm;
    TCA0.SINGLE.PER = 87;
    TCA0.SINGLE.CMP2 = 29;
    carrier(0);
    TCA0.SINGLE.CTRLA = TCA_SINGLE_CLKSEL_DIV1_gc | TCA_SINGLE_ENABLE_bm;
    uint8_t armed = 0;
    for (;;) {
        uint8_t a = read_key();
        _delay_ms(20);
        if (a != read_key()) continue;
        if (a == 3) armed = 1;
        else if (a < 3 && armed) { transmit(commands[a]); armed = 0; }
        _delay_ms(3);
    }
}
`;
}
export const remoteMakefile =
  'MCU = attiny1614\nCC = avr-gcc\nOBJCOPY = avr-objcopy\n\nall: remote.hex\nremote.elf: main.c\n\t$(CC) -mmcu=$(MCU) -DF_CPU=3333333UL -Os -std=gnu11 -Wall -Wextra -Werror -o $@ $<\nremote.hex: remote.elf\n\t$(OBJCOPY) -O ihex -R .eeprom $< $@\nclean:\n\trm -f remote.elf remote.hex\n';
export const remoteHarness = `# Three-key remote assembly

Use the editable keypad board and the independent 62 × 38 mm ACQ4 controller together. The low-current 940 nm emitter is an external two-wire harness. The positions of the hand-held keys and emitter depend on the prototype enclosure. Verify fit before fabrication.

## Connections

- Supply a single regulated 3.3 V source to ACQ4 J2.1 (3V3) and J2.2 (GND). Join keypad input supply and reference to the same rails. Confirm polarity against its pin-to-net file.
- Connect the keypad output adc_key to ACQ4 J1.2 (IN1) and common GND to J1.1. Attach one normally-open momentary switch to each of the three designated switch ports. The keypad fabrication package lists the port-to-simulation-reference mapping.
- Connect J2.4 (PB2) through a 680 Ω series resistor to the anode of a Vishay TSAL6200. Connect its cathode to GND. Confirm diode polarity against its manufacturer drawing. The short-range optical path needs receiver testing.
- Use J2.3 (UPDI), GND and target voltage reference for a 3.3 V-compatible programmer. Build the remote firmware with the supplied Makefile. Program the ATtiny1614 and verify flash contents. The factory 20 MHz oscillator and divide-by-six prescaler are assumed.

## Acceptance

Confirm supply and key voltages on the assembled board before driving the emitter. Check all three key ranges against profile.json. Use one key at a time. Simultaneous key combinations can produce ambiguous ADC levels. Capture J2.4 with an oscilloscope. Expect approximately 37.88 kHz during marks, a 9 ms leading mark, a 4.5 ms space and 32 LSB-first bits. One stable press generates one frame. Receiver address and key bytes are illustrative until verified against the intended receiver. Check optical range at the actual distance, alignment and ambient light.

## Parts outside the two boards

Three normally-open momentary switches, one 680 Ω resistor (1/8 W or greater), one TSAL6200 and insulated leads. The remote shares the ACQ4 hardware and uses a dedicated firmware image. Power and release tests for the ACQ4 telemetry firmware apply only when that firmware is installed.

## Engineering sources

${remoteSources.join('\n')}
`;
