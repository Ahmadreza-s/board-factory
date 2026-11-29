# Board Factory interface rules

Use the shared tokens in `src/app/globals.css`. The work surface is graphite, adjacent panels are one shade lighter, and thin neutral borders divide independent tools. Geist is used for reading and controls. Use monospace for identifiers, coordinates, units and measured values.

- Reserve lime for the current tool, a selected part, a primary action or an accepted state. Use copper and cyan to distinguish signal families and layers. Pair status color with a label or icon.
- Give the model or schematic the largest area. Place its inspector beside it on desktop and below it on narrow screens. Keep quantitative fields next to units, limits and the affected component.
- Selection must synchronize the viewport, the keyboard-accessible component list and the inspector. Identify hardware reference, pin, net, units and evidence scope wherever they affect a manufacturing decision.
- Use the same project state to drive 3D placement, circuit analysis and manufacturing output. A rejected change should show a reason and preserve the previous revision. Keep hypothesis, simulation and bench evidence distinguishable.
- Use short opacity or transform transitions for navigation and selection. Use spatial animation for board assembly and signals only when it explains a change. Support interruption, keyboard alternatives and reduced motion. Avoid looping decorations over text or controls.
- Give every interactive tool an accessible name, visible focus state and keyboard action. Keep actions reachable at mobile widths. Use `aria-live` for important changes and avoid announcing continuous sampled measurements.
- Run the interaction tests, production build, and the desktop/mobile browser smoke test before release. Check modal focus, component movement, responsive overflow, dark surfaces and reduced-motion behavior.

The adjacent Baseline UI, Fixing Accessibility and Fixing Motion Performance guides come from [UI Skills](https://www.ui-skills.com/). Their license is included.
