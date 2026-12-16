#include "neo_grid.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
int main(void) {
  const float pi = 3.14159265358979323846f;
  const unsigned voltages[] = {180, 230, 260};
  for (unsigned hz = 50; hz <= 60; hz += 10)
    for (unsigned vi = 0; vi < 3; vi++) {
      unsigned vrms = voltages[vi];
      neo_grid g;
      neo_grid_init(&g, hz);
      float in[11] = {0, 0, 420, 2000, 1500, 0, 1, 0, 1, 1500}, out[11];
      for (unsigned n = 0; n < 48000; n++) {
        in[0] = 1.414213562f * (float)vrms *
                sinf(2 * pi * (float)hz * (float)n / 40000.0f);
        neo_grid_sample(&g, in, out);
        assert(isfinite(out[0]) && out[1] >= .025f && out[1] <= .9751f);
        assert(!out[5]);
      }
      assert(out[4] && fabsf(out[3] - (float)hz) < .1f &&
             fabsf(out[8] - (float)vrms) < 2);
      in[5] = 51;
      neo_grid_sample(&g, in, out);
      assert(out[5] && !out[4] && out[0] == 0);
      in[5] = 0;
      neo_grid_sample(&g, in, out);
      assert(out[5]);
      neo_grid_init(&g, hz);
      in[7] = 1;
      neo_grid_sample(&g, in, out);
      assert(out[5] && out[0] == 0);
      neo_grid_init(&g, hz);
      in[7] = 0;
      in[0] = NAN;
      neo_grid_sample(&g, in, out);
      assert(out[5] && out[0] == 0);
    }
  /* A permission envelope never substitutes for measured delivered DC energy.
   */
  neo_grid dark;
  neo_grid_init(&dark, 50);
  float input[11] = {0, 0, 420, 2500, 2500, 0, 1, 0, 1, 0}, output[11];
  for (unsigned n = 0; n < 48000; n++) {
    input[0] = 1.414213562f * 230 * sinf(2 * pi * 50 * (float)n / 40000.0f);
    neo_grid_sample(&dark, input, output);
    assert(!output[5] && output[6] == 0 && output[7] == 0);
  }
  assert(output[4]);
  float largest_reference = 0;
  for (unsigned n = 48000; n < 64000; n++) {
    input[0] = 1.414213562f * 230 * sinf(2 * pi * 50 * (float)n / 40000.0f);
    input[9] = 1200.0f * (float)(n - 48000) / 16000.0f;
    neo_grid_sample(&dark, input, output);
    if (fabsf(output[6]) > largest_reference)
      largest_reference = fabsf(output[6]);
    assert(!output[5] && output[7] <= 2500);
  }
  assert(largest_reference > 5 && output[7] > 1000);
  for (unsigned hz = 50; hz <= 60; hz += 10)
    for (int sign = -1; sign <= 1; sign += 2) {
      neo_grid q;
      neo_grid_init(&q, hz);
      float qi[11] =
          {0, 0, 420, 2500, 2000, 0, 1, 0, 1, 2000, (float)sign * 1500},
            qo[11];
      for (unsigned n = 0; n < 48000; n++) {
        qi[0] =
            1.414213562f * 230 * sinf(2 * pi * (float)hz * (float)n / 40000.0f);
        neo_grid_sample(&q, qi, qo);
        assert(!qo[5] && fabsf(qo[6]) <= 16.066f);
      }
      assert(qo[4] && fabsf(qo[10] - (float)sign * 1500) < .01f);
      assert(qo[7] <= 2000.1f && qo[7] * qo[7] + qo[10] * qo[10] <= 6250500.0f);
      qi[10] = 1500.1f;
      neo_grid_sample(&q, qi, qo);
      assert(qo[5] && qo[6] == 0 && qo[10] == 0);
    }
  puts("{\"status\":\"passed\",\"pll_50_60hz_180_230_260v_cases\":6,\"stale_"
       "trip_nan_latch\":true,\"bounded_modulation\":true,\"zero_delivery_does_"
       "not_dispatch_permission\":true,\"measured_delivery_ramp\":true,"
       "\"reactive_50_60_leading_lagging_cases\":4,\"apparent_power_and_"
       "invalid_q_limit\":true,\"physical_hil\":false,\"closed_loop_lcl_test\":"
       "\"separate_root_grid_sil\"}");
  return 0;
}
