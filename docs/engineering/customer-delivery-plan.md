# Customer engineering delivery

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

The new standalone product exposes project-bound role outputs after exact archive review. For a custom project, the local engineering workspace shows the five deliverables on the approved run. Each output describes its revision, source package digest, and validation scope.

## Phase A · Delivery contract

- **Design** delivers an editable KiCad project, schematic, PCB, and the recorded manufacturing exports.
- **Simulate** delivers the executable ngspice deck and evidence, plus MATLAB source that creates a Simulink model for the supported circuit. Retain a generated `.slx` and native result when a licensed execution passes.
- **Schematic** delivers the KiCad-to-Altium import handoff and connectivity evidence. A Windows Altium session qualifies the native project and its `.SchDoc` files.
- **BOQ / BOM** delivers the FreeCAD enclosure and STEP assembly, the mechanical quantities, and the electronics BOM from the accepted design revision. Supplier observations remain an opt-in lookup.
- **Test & Debug** delivers the recorded ERC, DRC, simulation, firmware and mechanical evidence and a bench bring-up record. The record distinguishes measured hardware from software evidence.

## Phase B · Build the download packages

Generate each sample ZIP from the verified PIR carrier package and its related simulation and firmware evidence. Preserve native CAD dependencies, source data, validation scopes, and SHA-256 checks. For a custom supported STM32 run, obtain its current accepted package through the export-approval gate, verify its revision and contents, and prepare the corresponding role ZIPs from their allowlisted outputs.

## Phase C · Publish and verify

Show the five reference downloads at the top of Fabrication in the protected GitHub Pages preview. Show the role list for the chosen reviewed run in the local companion UI. Test a successful download of each reference ZIP from the deployed site, the correct role output and revision on a native run, and the rejection of an unapproved or altered package. Push the implementation to `stm32-functional-firmware` and verify that the original Pages branch stays at its existing revision.

## Phase D · Qualify vendor-native and hosted operation

- Run the supplied model-builder on licensed MATLAB/Simulink and verify its `.slx` and numeric trace.
- Import the package on licensed Windows Altium and qualify its native schematic against the KiCad connectivity and required checks.
- Operate a hosted engineering worker and authenticated run-artifact service when a native tool host and deployment destination are available. The current Pages preview publishes the verified downloads selected at build time. Custom native jobs and their release approvals run through the local companion.
- Attach bench evidence to a hardware revision when hardware and instruments are available.

## Build the verified sample

```sh
python3 scripts/engineering/prepare_customer_samples.py \
  --archive /path/to/Board-Factory-PIR-Virtual.zip \
  --sha256 RECORDED_ARCHIVE_SHA256 --output /path/to/new-sample-directory

BOARD_FACTORY_CUSTOMER_OUTPUTS_DIR=/path/to/new-sample-directory \
  NEXT_PUBLIC_BASE_PATH=/board-factory-preview npm run build:pages
node scripts/protected-pages/build.mjs out /path/to/new-deployment \
  /board-factory-preview/ /path/to/local-login-file
```

Use the resulting encrypted directory for the separate preview repository. The existing source repository's `gh-pages` branch serves the original site.
