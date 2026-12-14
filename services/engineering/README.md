# Private native engineering engine

This directory is the reviewed execution library used directly by the new standalone Lab application. It is not the user-facing product or its public API. The application, projects, version history, consent and delivery endpoints live in `services/lab/lab_app`; run the product with `npm run dev` or `npm start`.

## Retained execution scope

The library contains the controlled STM32F030K6 model and component library, bounded bilingual intake, versioned skills, durable SQLite/LangGraph jobs, KiCad authoring/routing/native checks, ngspice evidence, functional firmware, FreeCAD/CAM and revision-bound archive verification. The fixed reference and hardware-free PIR workflow are CLI/test fixtures. They are not sample projects mixed into the new application's initial state.

The new Lab API directly uses these primitives. It does not mount or proxy the former companion app. Historical engine API fixtures remain private regression harnesses; old `/api/engineering`, `/intake`, bare `/runs` and Workbench routes are absent from the shipping application.

## Commands

```sh
npm run setup
npm run engineering:doctor
npm run engineering:library:check
npm run lab:contracts:check
npm run test:engineering-service
npm run test:engineering
npm run lab:smoke -- --output-dir dist/lab/acceptance-new
```

Standalone native fixtures remain available through `engineering:phase0`, `engineering:smoke`, `engineering:smoke:pilot`, `engineering:firmware`, `engineering:pir:verify` and `engineering:package:verify`. They write isolated evidence and never qualify physical hardware. The active product's acceptance uses the new Lab API and worker.

Source snapshots ignore known OS/Python metadata and detect genuine changed/extra native files. Source filtering is tested with `.DS_Store` files; Finder metadata must not create a new electrical revision. KiCad's embedded Python remains 3.9 compatible.

See [the active standalone plan](../../docs/rewrite/plan.md), [new application API](../lab/API.md), [firmware contract](../../engineering/pilot-firmware/README.md) and [evaluation](../../engineering/evaluation/README.md). Vendor-native and actual physical qualifications retain their explicit status.
