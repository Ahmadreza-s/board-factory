# Board Factory interface rules

The product is an engineering design studio. Use shared tokens in `src/app/globals.css`: quiet light-neutral application chrome and technical canvases, readable raised surfaces and restrained blue/cyan selection accents. The user's latest preference requires board, enclosure and system-model backgrounds to match the light application theme. Preserve actual component/package materials. Use Geist for reading/controls and monospace only for identifiers, coordinates, units and measured values.

- Give the design canvas the largest useful area. Keep the project library, technical brief, engineering review, execution and release as distinct purposeful surfaces. A long form must not squeeze the board into a narrow illustration column.
- Make project identity, current brief/run revision, saved/unsaved state and next action clear. Preserve edits when navigating or explicitly ask before discarding them. Keep historical run identity separate from the current draft.
- Use the shared Base UI Select/Combobox controls in `src/lab/ui/`. Project, run, component and net selectors must search when their lists are large. Keep selected labels, descriptions, disabled/empty states and keyboard focus legible. Bound popups within the viewport and support portals inside native dialogs.
- Selection synchronizes the model, accessible component list and inspector. Expose exact part reference, MPN, package, pin/net identity, coordinates and evidence scope. Give property groups sufficient width and put units next to numerical values.
- Distinguish model placement from generated native PCB, schematic and assembly evidence. Board assembly envelopes and enclosure fit assumptions must be labeled; visual polish never establishes physical qualification.
- Use real native files and project-derived geometry. Library cards may show concept/specification previews only with honest template/draft labels; an unexecuted template must not look like a completed or verified board.
- Keep circuit, PCB and mechanical source identity consistent. Native changes invalidate previous validation rather than silently rewriting evidence. Show conflicts with a reason and retain the previous accepted version.
- Prefer compact, clear text hierarchy and intentional spacing over tiny labels, heavy borders and repeated status panels. Use tabular numerals for measurements and wrap/shorten long identifiers with the full value available.
- Pair status color with text or an icon. Provide clear empty/loading/error states and one primary action per task. Keep advanced evidence available without flooding the routine design flow with implementation details.
- Support keyboard navigation, visible focus, mobile inspector disclosure, safe-area insets and reduced motion. Never use decorative continuous animations over technical work.
- Run actual custom-control keyboard tests, the production build, project workflow tests and desktop/mobile native browser acceptance. Inspect the rendered PCB, assembly and popup bounds rather than relying only on pass flags.

The adjacent Baseline UI, Fixing Accessibility and Fixing Motion Performance guides come from [UI Skills](https://www.ui-skills.com/). Their license is included. The current product-specific light design direction above supersedes the previous dark technical-canvas treatment.
