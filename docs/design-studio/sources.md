# Engineering and interface sources

Reviewed 2026-12-14. These sources support implementation choices and provenance; they do not grant hardware or engineering approval.

## Power and layout

The [STM32F030x4/x6/x8/xC datasheet, DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030f4.pdf), including the LQFP32 variant, describes supply decoupling and the ADC supply scheme. The layout rebuild checks actual supply-pad locality and preserves the accepted component/network scope. The [ST AN4080 hardware design guidance](https://www.st.com/resource/en/application_note/an4080-getting-started-with-stm32f0x1x2x8-hardware-development-stmicroelectronics.pdf) provides related functional-placement and supply-return guidance. Numerical acceptance distances are this project's reviewed engineering policy, not claimed limits quoted from ST.

## Native package models

Nine matching package STEP models are copied byte-for-byte from the project's checksum-pinned official KiCad 10.0.8 distribution. The [official KiCad Packages3D project](https://gitlab.com/kicad/libraries/kicad-packages3D) is the upstream library. Exact filenames, SHA-256 values and scope are recorded in `engineering/library/v1/package-models.json`; original attribution and the CC-BY-SA-4.0 license with the KiCad design exception are preserved in the controlled library. The stock electrical footprint geometry is unchanged by this model addition.

The imported STEP files retain original notice spacing. Their narrowly scoped Git attributes prevent newline conversion and tolerate upstream end-of-line spaces; all other files retain ordinary whitespace checks. Their exact byte hashes remain enforced by the library lock and independent source review.

These are standard-package inspection models. They do not qualify a purchased vendor part or its mechanical fit. The conservative engineering fit envelopes remain separate. Independent native checks validate each model's solids, units, courtyard/pad alignment and transform rather than trusting its filename.

## Accessible selectors

The shared controls use [Base UI Select](https://base-ui.com/react/components/select) and [Combobox](https://base-ui.com/react/components/combobox), pinned at version 1.9.0. Keyboard, dialog portal, disabled/empty/search and small-screen behavior are tested in this product.

Base UI's internal focus guards have a documented automated-accessibility exception in [upstream issue 5237](https://github.com/mui/base-ui/issues/5237) and [issue 4845](https://github.com/mui/base-ui/issues/4845). Tests exclude only the exact `[data-base-ui-focus-guard]` implementation elements, record their count, and separately verify actual Tab/ShiftTab/Escape/focus-redirection behavior. All application content and controls remain audited. No global accessibility rule is disabled, and this does not claim unperformed Safari/VoiceOver acceptance.
