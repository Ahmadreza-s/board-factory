# Specialty simulation

Board Factory can run three fixed reference models in installed specialty simulators, compare their results with independent calculations, and ingest reference traces produced on a separate workstation. The reusable JSON report carries the profile, tool, evidence type, measured error, trace coverage, units, and SHA-256 digests. Native and imported evidence can be attached to a review while engineering approval and physical testing remain pending.

## Detect and run

Run these commands from the repository root. Choose a new output directory for each run.

```sh
python3 scripts/engineering/specialty_simulations.py doctor
python3 scripts/engineering/specialty_simulations.py run simulink --output dist/engineering/simulink-reference
python3 scripts/engineering/specialty_simulations.py run simscape-electrical --output dist/engineering/simscape-reference
python3 scripts/engineering/specialty_simulations.py run ads --output dist/engineering/ads-reference
```

- **Simulink** runs a first-order plant with negative feedback and proportional gain 4. A unit step at 1 ms must approach 0.8 with a 2 ms time constant. Use MATLAB with Simulink. Discovery checks PATH and common macOS and Linux installation paths. Set `BOARD_FACTORY_MATLAB` to an absolute executable path when required. [MATLAB batch options](https://www.mathworks.com/help/matlab/matlab_env/startup-options.html) · [Simulink output logging](https://www.mathworks.com/help/simulink/slref/toworkspace.html)
- **Simscape Electrical** builds a physical 2 kΩ / 1 µF circuit around a 1 V step and a voltage sensor from the Electrical library. The reference checks the 2 ms RC response. Use MATLAB R2025a or later with Simulink, Simscape and Simscape Electrical. [Physical connections](https://www.mathworks.com/help/simscape/ref/simscape.addconnection.html) · [Electrical voltage sensor](https://www.mathworks.com/help/simscape/ref/voltagesensor.html)
- **Keysight ADS** runs a lumped, reciprocal 20 Ω / 10 nH series two-port using two 50 Ω reference ports. It checks all four complex S-parameters at ten frequencies between 100 MHz and 1 GHz. Run the adapter on a Linux ADS workstation with its licensed simulator environment loaded. Configure `BOARD_FACTORY_HPEESOFSIM` and `BOARD_FACTORY_ADS_PYTHON` to the simulator executable and an interpreter that can load `keysight.ads.dataset`. The latter exports the native `.ds` dataset. Layout EM, SI and PI take separate models and acceptance criteria. [ADS batch simulator](https://edadownload.software.keysight.com/eedl/ads/2011/pdf/cktsim.pdf#page=176) · [Keysight Python automation](https://edadownload.software.keysight.com/eedl/API_Doc/designenvironment/620/html/pydocs/concepts/execution.html) · [Supported ADS platforms](https://www.keysight.com/de/de/lib/resources/miscellaneous/keysight-eda-os-platform-support.html)

The doctor records executable detection. A native run must complete the engine invocation, write the expected native outputs, and pass the reference comparison to set `native_verified` to true. A missing executable records `unavailable`. License or simulation failures retain a diagnostic and the local tool log when one was produced. Fixed reference sources live under `engineering/specialty`. The batch command copies and executes those sources in a new directory. It accepts a profile name and an output path.

## Import a trace or run a local cross-check

```sh
python3 scripts/engineering/specialty_simulations.py import simulink --input control.csv --output dist/engineering/control-import
python3 scripts/engineering/specialty_simulations.py import ads --input response.s2p --output dist/engineering/ads-import
python3 scripts/engineering/specialty_simulations.py crosscheck ads --output dist/engineering/ads-ngspice
python3 scripts/engineering/specialty_simulations.py reference simscape-electrical --output dist/engineering/rc-synthetic
```

The control profiles import `time_s,value` CSV files. Export the scalar output fraction for Simulink and voltage in V for Simscape Electrical. Use strictly increasing time stamps covering 0 to 16 ms. For ADS, export a 50 Ω Touchstone 1.x two-port file with an explicit option line, such as `# Hz S RI R 50`. The reader also supports `MA` and `DB`. It interprets two-port rows in S11, S21, S12, S22 order. The import operation reads CSV or Touchstone data and records the external origin as unverified. [Keysight Touchstone format](https://helpfiles.keysight.com/csg/N1930xB/FilePrint/SnP_File_Format.htm) · [ADS data export](https://www.keysight.com/content/dam/keysight/en/doc/ungate/configuration-guides/5992-2514.pdf#page=55)

`crosscheck` runs the corresponding ngspice circuit locally. The control case implements the same feedback transfer function with an ideal behavioral source. The electrical case uses the corresponding passive RC circuit. The two-port case uses independent forward and reverse excitations to recover all four S-parameters from its loaded port voltages. All three profiles can generate a separate, explicitly synthetic analytic fixture using `reference`. Evidence from either operation leaves `native_verified` false for the specialty engine.

Results and raw artifacts are written alongside `specialty-evidence.json`. Exit code 0 means the selected comparison passed. Code 1 means the run or comparison failed. Code 2 means the native tool or its required interpreter was unavailable.

## Signal and power integrity examples

```sh
python3 scripts/engineering/specialty_integrity.py si --output dist/engineering/si-reflection
python3 scripts/engineering/specialty_integrity.py pi --output dist/engineering/pi-pdn
```

The SI example compares two lossless 50 Ω transmission lines with a 2 ns one-way delay. A 50 Ω termination serves as the matched control. A 100 Ω termination should reflect one-third of the incident wave. The checks measure launch amplitude, far-end arrival and the returning reflection in the ngspice traces. [Transmission line model](https://ngspice.sourceforge.io/docs/ngspice-43-manual.pdf#page=119)

The PI example measures the complex driving-point impedance of a lumped PDN with one regulator feed path and one decoupling branch. It checks the real and imaginary components against the analytical parallel impedance across 101 frequencies from 1 kHz to 100 MHz. [ngspice AC analysis](https://ngspice.sourceforge.io/docs/ngspice-manual.pdf#page=323)

Each run retains its deck, raw trace, log and SHA-256 evidence. The checks cover the declared ideal line and lumped PDN models. ADS execution, 3D fields, layout effects and physical qualification remain separate acceptance items.
