# STM32 reference verification

This is a Board Factory engineering skill, executed by the local service's reviewed `fixed-stm32-v1` handler. It is not a shell command provider or a model instruction source.

Input: the canonical, unchanged `stm32f030k6-reference` engineering model and its frozen native source bundle. The generated `input.schema.json` and `output.schema.json` describe the language-neutral contracts.

Procedure: validate the model and all dependency hashes, locate the pinned tools, execute native KiCad checks and exports, verify the reset RC circuit with ngspice, build the matching Cortex-M0 firmware, validate headless FreeCAD solids, then publish an attempt-scoped hash manifest and review archive.

Preconditions and postconditions in `skill.json` are mapped to deterministic checks by the handler. Every tool invocation uses an argument array and a bounded process supervisor. Source text cannot select executables or add arguments. Editing a manifest does not install a new handler; code review and registry changes are required.

Native warnings remain visible. Successful execution means engineering checks ran successfully on this fixture. Engineering approval and physical testing remain open. No programming command is executed on a physical probe.

Retries create isolated attempts with a maximum of three attempts per run. After an interrupted worker's lease expires, the old attempt is abandoned and replayed from its immutable inputs in a new directory. Its partial outputs are never promoted to successful artifacts.
