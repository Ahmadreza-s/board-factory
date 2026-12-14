# Board Factory

Board Factory is an English-language electronics workbench built with Next.js 16.4.6, TypeScript 7.0.2, React 19.3.1 and Three.js. Start with the supplied Growatt NEO catalog or import another searchable PDF or text catalog. Inspect the evidence for a specification, edit the design, simulate a circuit and export the results from the same project.

**[Open the live workbench](https://ahmadreza-s.github.io/board-factory/)** · [3D assembly video](https://ahmadreza-s.github.io/board-factory/downloads/Assembly-motion.mp4) · [Engineering analysis and evidence](docs/analysis/README.md)

## Engineering automation

The [English implementation plan](docs/engineering/plan.md) and [phased roadmap](docs/engineering/roadmap.md) describe the STM32 engineering execution path. Phase 0 uses a fixed, source-pinned [STM32F030K6 reference](engineering/reference-stm32/README.md) to exercise actual KiCad checks and manufacturing exports, ngspice simulation, Arm firmware compilation and headless FreeCAD geometry.

The [Altium and ChilaBoard roadmap](docs/engineering/roadmap.md#reel-inspired-work) captures the two video workflows, the local ChilaBoard lookup command, and the Windows handoff and review phases.

The [hardware-free PIR mirror controller](docs/engineering/pir-virtual.md) runs in **Simulation**. Its engineering runner builds the two-layer KiCad carrier and STM32 firmware, checks the controller against ngspice input and load models, and packages the CAD handoff and local MCP evidence.

The [ONYXUN engineering integrations](docs/engineering/onyxun-integrations.md) add advisory agent planning, mandatory companion review, supplier lookup, specialty simulator references, and local document and evaluation tools.

On Apple Silicon macOS with Homebrew installed, run:

```sh
npm run engineering:bootstrap
npm run engineering:doctor
npm run engineering:phase0
```

CAD applications are installed into the ignored project-local `.tools/` directory from checksum-verified official disk images. The runner writes a unique evidence directory and ZIP under `dist/engineering/phase-0/`. Native ERC/DRC findings remain in the report; use `npm run engineering:phase0 -- --strict-native` to require zero native error findings as well as successful tool execution. Physical board operation and engineering approval are separate from this toolchain fixture. The existing browser workbench does not require these tools.

See the [validated Phase 0 baseline](docs/engineering/phase-0-results.md) for installed versions, native check results, simulation and firmware evidence, and remaining review items.

Phase 1 adds a persistent local engineering service and a **STM32 reference execution** panel in Fabrication. To install its pinned Python dependencies and start the web app, API and separate worker:

```sh
npm run engineering:setup
npm run engineering:dev
```

Open `http://127.0.0.1:3000/fabrication/`. Runs persist through page closure and API restart, with isolated attempts, cancellation/resume, checkpoint evidence and hash-checked downloads. The local queue defaults to `dist/engineering/service/`. This phase executes the reviewed fixed reference; prompt-driven design starts in Phase 2. See the [service operating guide](services/engineering/README.md) and [Phase 1 validation report](docs/engineering/phase-1-results.md).

Phase 2 adds **Design an STM32 sensor board** in Fabrication. Enter Persian or English requirements, resolve any missing range or pin conflict, review the supported specification, and generate a new native two-layer board. The reviewed family uses STM32F030K6, regulated 5 V input, 1–2 analog inputs within 0–3.0 V, I2C, UART, SWD and one logic control output. Native checks, nominal/tolerance ngspice runs, tested BF3 sensor/control firmware and a revision-bound review ZIP run in the background. Phase 3 adds ADC scaling/calibration, bounded UART commands and I2C reads, leased logic control, sanitized host tests, reproducible target images and separate pending physical bench records. Physical execution and engineering approval remain open.

Existing Phase 0 installations should add the checksum-pinned routing tool once:

```sh
npm run engineering:bootstrap-routing
npm run engineering:smoke:pilot
```

The full `engineering:bootstrap` command also installs routing. See the [Phase 2 report](docs/engineering/phase-2-results.md) for accepted prompt examples, actual output evidence, tested rejection cases and limits.

Phases 4 and 5 add a parametric FreeCAD enclosure, independent CAM readback, pending engineering-review records, native-edit/tamper detection and a versioned bilingual evaluation benchmark. See the [consolidated results](docs/engineering/phase-3-5-results.md), [Phase 4 report](docs/engineering/phase-4-results.md), [Phase 5 report](docs/engineering/phase-5-results.md), and the [Phase 3 report](docs/engineering/phase-3-results.md) and [firmware protocol](engineering/pilot-firmware/README.md) for software validation and physical boundaries. The host checks use the installed Clang C compiler (`cc`); no commercial CAD tool or cloud key is required. To run only the generated firmware path:

```sh
npm run engineering:firmware -- --output dist/engineering/firmware-local
# Alternate reviewed pins, two channels and fractional scheduling:
npm run engineering:firmware -- --dual --swap-adc --rate 37 --output dist/engineering/firmware-swapped
```

## Download Board Factory

Download [Board Factory 1.2.0](https://github.com/Ahmadreza-s/board-factory/releases/download/v1.2.0/Board-Factory-1.2.0.zip) from [Releases](https://github.com/Ahmadreza-s/board-factory/releases/latest). Extract the ZIP and install Node.js 22 or newer. On macOS, double-click **Start Board Factory.command**. On Windows, macOS or Linux, open a terminal in the extracted folder and run `npm start`, then open http://127.0.0.1:4173/.

The download includes the prebuilt app, bundled local API, source, documentation, example engineering archives and a `RELEASE.json` manifest with its source commit and file hashes. No dependency installation or build is required to run the downloaded app. Keep the terminal open while using it.

## Whole-board circuit study

**Circuit lab → Study board schematics** opens the board selector for the active project. ACQ4 includes every physical part and all 44 package/header pins, with six explicit MCU no-connects. Signal and keypad schematics use the generated PCB's actual references, footprint pins and nets, including physical headers for simulated sources and switches. Changes in the signal editor or controller filter selections appear in the study automatically.

Select a functional section or component to read its purpose, pin assignments, footprint, part number and PCB position. Trace a named net to highlight every connected terminal. Matching labels denote electrical continuity; highlighted dashed paths visualize connectivity rather than copper geometry. Drag to pan, use the zoom controls, and export the entire SVG sheet or connection JSON. Section focus does not crop downloaded sheets. **Inspect in 3D** opens the corresponding assembly.

The remote example also includes documented inter-board wiring, external switches, regulated supply and the infrared emitter harness. An incompatible edited keypad shows a review message instead of stale assembly instructions. The NEO inverter assembly contains a functional map of every modeled reference: its source material has no manufacturer electrical netlist, component values or package pinouts, so the app explicitly identifies this boundary and does not invent a power schematic.

## Run from source

Use Node.js 22 or newer. Run `npm ci` followed by `npm run dev`, then open the URL printed by the development server. For a production build served on localhost, run `npm run build` followed by `npm start`.

## GitHub Pages

The public site runs under `/board-factory/`. All seven workspaces, PDF import, the local feedback model and fabrication exports run in the browser. The optional hosted language-model integration requires the Node server described below. Project data is stored in the browser for this origin. Earlier browser workspaces are copied into the new namespace automatically. Project, circuit and feedback imports validate the document kind, version and payload independently of the original product name. Use a project JSON export to transfer a design from another installation.

`npm run build:pages` builds the Pages version into `out/`, including `.nojekyll`. To publish an update, commit the contents of `out/` to the root of `gh-pages` and push that branch. Source and verification records live on `main`. Run `npm run test:pages` to exercise the published site in Chromium. Set `BOARD_FACTORY_PAGES_URL` to test a different deployment URL with a trailing slash.

The separate [protected Pages preview](docs/engineering/protected-pages.md) uses an encrypted static export and a shared operator login.

The [customer delivery plan](docs/engineering/customer-delivery-plan.md) covers the five Fabrication downloads and the verified sample build.

On Pages, **Fabrication → Check requirements** loads a pinned Python WebAssembly runtime on demand. It runs the same STM32 intake rules and controlled library as the local service and can export a draft model. Native tool runs use the local engineering service.

## Start the built app

After `npm ci` and `npm run build`, run `npm start` or double-click **Start Board Factory.command** on macOS. Open http://127.0.0.1:4173/. The macOS launcher reopens a running workbench or uses the first available port starting at 4173. Keep the terminal open while using the app. Export the project JSON in Fabrication before moving between browsers, ports or computers.

## Try the NEO example

1. Open the assembly inspector. Drag to orbit, scroll to zoom, and select a part to learn its function. Switch between Assembled, Exploded and Housing views. Open Source & specifications to see the evidence and choose one of the five NEO variants.
2. Change the assembly to **ACQ4 acquisition PCB**. Inspect U1 to see its pin assignments. In Placement, change its coordinates or rotation and apply. Board Factory checks the placement and rebuilds the routes. Undo restores the previous layout. The component selector provides keyboard access to the same parts as the viewport.
3. Open **Circuit lab** to study complete per-board schematics. Select **Edit signal circuit** to place devices and connect pins. Run operating-point and small-signal AC analysis and inspect the generated signal board for supported topologies. The simulation lab also exposes solar operating assumptions and a switching power-stage fixture with downloadable SPICE models and waveforms.
4. Open the mechanical lab to change the enclosure dimensions, inspect the base, lid and two mold halves, and export the meshes. Check dimensions, fit, material, tolerances and printer capacity before printing. The mold geometry is for cold-casting studies.
5. Follow the build guide, then use **Fabrication** to export an individual subsystem or a ZIP. The release manifest explains which files were generated and which engineering checks remain. Restore the exported project JSON through the import dialog.

The NEO catalog specifies externally observable ratings and dimensions. The system assembly is an independent concept model. The separately designed ACQ4 is a two-layer, four-channel low-voltage acquisition board built around a bare ATtiny1614-SSNR. Its package includes editable KiCad design files, local footprints, Gerber, Excellon, BOM, placement data, electrical test records, firmware source and matching stock HEX. Rebuild firmware after changing its calibration or timing. The original inverter’s internal schematic, its control firmware, and grid qualification require additional engineering evidence.

## Manual design and manufacturing

Use **Circuit lab → Edit signal circuit** and its parts library to place devices on the schematic, wire two terminals by selecting them, rename nets, rotate symbols and change values. The PCB tab exposes both copper layers, placement coordinates, the outline, routing widths, clearance and via geometry. On the 3D workbench, inspect an individual pin to trace its entire net. A valid edit updates the manufacturing output. A failed route shows the design rule that failed.

In Fabrication, **Edit signal-board copper** lets you select a segment on either layer and change its width or introduce a local orthogonal jog. Preview the shape, run clearance/connectivity checks and apply it. Edits are tied to geometric endpoints. After a part move, the editor identifies edits whose original endpoints no longer exist. The exported KiCad source is available for further custom fabrication work.

Switch to **Simulation** to sweep a solar operating point, inspect ideal PWM and RMS waveforms, estimate an enclosure heat budget, or run a reproducible component tolerance study. Each tool exposes its model assumptions. The NEO verification plan ties eight engineering stages to the product catalog, the unresolved internal design and evidence needed from a real prototype.

## Project library

The project picker contains four editable catalog examples in addition to the NEO family. The 1 kHz sensor filter, 2.5 V reference divider and potentiometer noise filter connect their requirements to editable circuits. The three-key infrared remote includes a routed keypad board, an ATtiny1614 controller, an external infrared harness, a working key decoder and an NEC frame simulator. Set receiver-specific address and key commands in Simulation. The stock settings have an AVR-GCC-built HEX. Changing the decoder or the bytes requires compiling the included source. Download the actual input brief from Source catalog for each example.

## Learn from physical builds

Open **Design intelligence** in the active project. Choose an engineering target, then record the nominal prediction, measured value, instrument, physical unit or lot ID, revision and test conditions. The workbench snapshots geometry features with each record. Export your datasets to keep an independent backup or import a CSV from a measurement fixture. Synthetic examples are explicitly labeled.

Train the compact local ridge-regression model to predict the residual between ideal and measured behavior. Its seven inputs describe the design and test conditions. Validation holds back complete physical units. Compare its held-out error with the uncorrected engineering model before using its suggestions. The panel can propose an E24 capacitor change for a supported first-order RC design and preview the predicted cutoff. Application requires an eligible measured model, compatible geometry and operating conditions, confirmed fixture equivalence, and explicit selection. The browser can train and run this model without a remote AI service. Hardware evidence determines whether its error actually improves.

## Interface rules

See [Board Factory interface rules](design-skills/UI-RULES.md) for the color tokens, type, density, motion, keyboard behavior and manufacturing-state conventions. Analysis skills are available in the Design intelligence panel and in its downloadable engineering records.

## Catalog analysis

The browser extracts text and page numbers from PDF files. A local classifier and supported design templates run without a service account. Review the extracted values, architecture proposals and evidence before creating a project. Recognized divider and filter descriptions can initialize editable signal circuits. Other catalogs start with a functional proposal and a circuit editor. Scanned documents require a text layer or pasted text.

A server-side language model is optional. See `.env.example`. Set the relevant environment variables before starting the server, or create a local `.env` and start with:

```sh
node --env-file=.env scripts/serve.mjs
```

When a provider is configured, enable the model option in the import dialog to send the extracted catalog text for analysis. Credentials stay on the server. Ollama must be reachable from the server process. Access to a given OpenAI model depends on the configured account. The packaged tests use mocked provider responses.

## Develop and verify

Source formatting is managed by Prettier (two-space indentation, single quotes and a 100-column target). ESLint checks JavaScript, TypeScript, React, accessibility and Next.js conventions. Generated runtime/build files, exported engineering records and vendored libraries are excluded from these edits.

```sh
npm run format        # Format maintained source and documentation
npm run format:check  # Verify formatting without writing files
npm run lint          # Lint with no warnings allowed
npm run lint:fix      # Apply safe automatic lint fixes
npm run check         # Formatting, lint, types and automated tests
```

Development tooling requires Node.js 22.13+ or 24+. TypeScript 7 remains available through `tsc`; the `typescript` package alias provides the TypeScript 6 API required by ESLint and other JavaScript tools. See [Microsoft's side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0).

```sh
npm ci
npm run dev
npm test
npm run build
npm run typecheck
npm run test:ui
npm run test:schematics
npm run test:accessibility
```

Browser checks use a disposable Chromium profile and a private local test server. Install Chrome, or point CHROME_BIN at a Chromium executable. BOARD_FACTORY_SCREENSHOTS can point to a local directory for screenshots.

The development server uses http://127.0.0.1:3000/. The production build writes the Next.js export to `out/` and the Node API to `runtime/`. A clean source checkout requires `npm run build` before `npm start`. To build the Worker version after building the app, run `npm run build:site`. The interface uses a locally bundled Geist font, Motion and guidance from the MIT-licensed UI Skills resources in `design-skills/`.

See [Engineering verification](docs/verification.md) for the independent ngspice, CAM and AVR compiler results, numerical tolerances and reproduction commands. The verification covers the listed design fixtures. Prototype assembly, bench measurements and product qualification remain to be performed.

## Assembly motion

In the 3D workbench, drag to orbit and release for a short inertial settle. The curved-arrow buttons make eased 30° turns. **Play orbit** turns the board continuously at 0.5×, 1× or 2×. Dragging, choosing a camera view or entering placement takes control of the camera immediately. Switch among **Assembled**, **Exploded** and **Housing** during a transition to reverse or change direction from the current pose. The **Sequence** control plays the complete inspection cycle. The separation slider adjusts the exploded view directly. Reduced motion keeps the views usable with immediate transitions and manual rotation.

Orbiting keeps the same world scale. Use the mouse wheel, a two-finger pinch or the zoom buttons to change magnification; wheel events during a pointer drag are ignored. **Fit model** restores the default framing. The factory-and-circuit mark is shared by the navigation and browser icon.

**Design intelligence → Board evidence** stores calibrated top and bottom board photographs, component markings, continuity observations and instrument readings. **Simulation → Tracker dynamics** compares a proposed four-channel controller with a numerical maximum-power reference over time. The enclosure generator builds its posts from the physical PCB hole coordinates, including both the controller and keypad in the remote example.

Run `npm run test:motion` and `npm run test:training` after building for the animation and feedback-to-layout browser workflows.

## Package a release

Commit source changes, run `NEXT_PUBLIC_BASE_PATH= npm run build` for the localhost version, then run `python3 scripts/package-release.py --output /absolute/path/to/Board-Factory-1.2.0.zip`. The packager includes committed source files and `out/`, preserves launcher permissions, and excludes Git metadata, local environment files and installed dependencies. Use the separate `build:pages` command for GitHub Pages.
