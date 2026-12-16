#ifndef NEO_GRID_H
#define NEO_GRID_H
#include <stddef.h>
#include <stdint.h>
/* Portable 40kHz averaged-control candidate. No GPIO/peripheral writes here. */
typedef struct {
    float phase, omega, alpha, beta, pll_i, amplitude, phase_error_lp;
    float bus_lp, bus_i, power_w, upstream_limit_w, reactive_var, resonator_v1, resonator_v2,
        last_reference;
    uint32_t ticks, lock_ticks, phase_bad_ticks;
    uint16_t nominal_hz;
    uint8_t locked, tripped, was_enabled;
} neo_grid;
void neo_grid_init(neo_grid *g, unsigned nominal_hz);
size_t neo_grid_sizeof(void);
/* APIv3 Input float[11]:vgrid[V instantaneous],igrid[A instantaneous],vbus[V],
 * upperDCpermission[W],ACpowerrequest[W],sample age[us],enabled[0/1],trip[0/1],peerREADY[0/1],
 * ACTUALdeliveredDCpower[W] from qualified DCvoltage/current measurement,
 * signedQ[var,positiveinductive/lagging].
 * Input3 is an upper permission envelope, not a measured available/delivered power claim.
 * Output float[11]:vinverter[V],duty[0..1],theta[rad],frequency[Hz],activeLocked[0/1],
 * tripped[0/1],currentref[A],buspowercap[W],estimatedgridRMS[V],upstreamDCpowerlimit[W],actualQsetpoint[var].
 * Incomplete/invalid samples or explicit trip latch until reinitialization. */
void neo_grid_sample(neo_grid *g, const float input[11], float output[11]);
#endif
