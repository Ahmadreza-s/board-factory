#ifndef NEO_LV_H
#define NEO_LV_H
#include <stddef.h>
#include <stdint.h>
/* Model-tested candidate, 50kHz coherent ADC frames. No peripheral writes here. */
typedef struct {
    float voltage_i[4], current_i[4], bus_i, psfb_i;
    uint8_t tripped, was_running;
} neo_lv;
size_t neo_lv_sizeof(void);
void neo_lv_init(neo_lv *state);
/* Input[20]: PV volts[0..3], inductor/input-path amps[4..7], PV reference volts[8..11],
 * LVbus volts[12], HVbus volts[13], permitted delivered HVDC watts[14], enabled[15],
 * trip[16], peer fresh/ready[17], coherent-frame age us[18], local PSFB DC-input amps[19].
 * Output[10]: boost LOW-switch duty[0..3], normalized PSFB phase[4], latched trip[5],
 * PSFB DC-input current reference[6], curtailed PV power budget[7], gate-pair mask[8],
 * PSFB input power budget[9]. A zero boost duty means BOTH gates inhibited, not high-sideON.
 * PSFB phase D =2*legB delay/T, with both legs 50%; D=0 gives zero primary differential.
 * Measured local DC-input current is not the bipolar transformer AC winding current.
 * Startup magnetics/auxiliaries and calibrated physical timing require separate qualification. */
void neo_lv_sample(neo_lv *state, const float input[20], float output[10]);
#endif
