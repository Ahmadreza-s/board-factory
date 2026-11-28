# Three-key infrared TV remote

Source: Three-key infrared TV remote.txt
Variant: Three-key infrared TV remote

## Requirements
- Engineering brief — independent low-voltage prototype (catalog p. 1)
- Supply voltage — 3.3 V (catalog p. 1)
- Analog input — PA4 via J1 pin 2 (catalog p. 1)
- ADC resolution — 10 bits (catalog p. 1)
- ADC reference — supply voltage (catalog p. 1)
- R1 keypad pull-up — 10 kΩ (catalog p. 1)
- Power key series resistance — 1.0 kΩ (catalog p. 1)
- Volume up key series resistance — 4.7 kΩ (catalog p. 1)
- Volume down key series resistance — 15 kΩ (catalog p. 1)
- Switch interface — three independent normally open contacts to ground (catalog p. 1)
- Emitter control — PB2 via J2 pin 4 (catalog p. 1)
- Infrared emitter — TSAL6200, 940 nm peak (catalog p. 1)
- Emitter series resistance — 680 Ω (catalog p. 1)
- Carrier frequency — 38 kHz nominal (catalog p. 1)
- Receiver protocol — configure address and command bytes for the intended receiver (catalog p. 1)
- User controls — Power, Volume up, Volume down (catalog p. 1)
- Controller — external ATtiny1614 ACQ4 board (catalog p. 1)

## Functional design
- Three-key resistor keypad — One pull-up and three switched resistors encode single button presses as distinct ADC voltages. [Design proposal · p. 1]
- Key decoder and command timing — The ACQ4 reads PA4 and selects the configured command for the intended receiver. [Design proposal · p. 1]
- Infrared output — A separate 3.3 V PB2 emitter harness uses a 680 Ω series resistor and a TSAL6200. Characterize the receiving margin on the bench. [Design proposal · p. 1]

## Open engineering items
- Capture ADC distributions across key tolerances and repeated presses.
- Confirm receiver address, commands, optical alignment and usable distance on the intended television.

## Design basis
The 3.3 V keypad uses R1 as a 10 kΩ ADC pull-up. S1, S2 and S3 connect 1.0 kΩ, 4.7 kΩ and 15 kΩ branches to ground. With one key closed, the nominal 10-bit ADC codes are 93, 327 and 614. Idle is 1023. External switch ports connect the three physical contacts. The emitter and MCU belong to the separate ACQ4 assembly. · Catalog page 1

## Review notes
No review notes recorded.
