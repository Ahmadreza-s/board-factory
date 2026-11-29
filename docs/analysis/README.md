# Engineering analysis and sample outputs

## Growatt NEO 2500M-X2 study

The source catalog gives the product envelope and electrical ratings. The internal assembly is an independent design study. The ACQ4 acquisition PCB is a separate routed, low-voltage design. The validation record covers specific numerical, firmware and fabrication fixtures. Physical prototype testing and grid qualification remain open.

- [Source catalog](../../public/assets/neo-catalog.pdf) and [derived design brief](neo/design-brief.md)
- [Proposed architecture](neo/architecture.svg) and [board findings](neo/board-analysis.json)
- [Eight-stage verification plan](../../public/analysis-skills/neo-verification.md) and [analysis methods](../../public/analysis-skills/)
- [Simulation, CAM and firmware results](../verification.md) and [numerical run output](engineering-run.txt)
- [Release manifest](neo/release-manifest.json) and [engineering ZIP](https://ahmadreza-s.github.io/board-factory/downloads/NEO-2500-engineering.zip)

The engineering ZIP contains editable KiCad drawings, fabrication films, drill and placement data, firmware, simulation inputs and results, and enclosure and mold files. The release manifest identifies the implemented subsystems.

## Three-key infrared TV remote

The remote uses an ATtiny1614 controller, a routed keypad, and an external infrared emitter. The package contains the circuit, firmware, housing and wiring documentation.

- [Design brief](tv-remote/design-brief.md) and [functional architecture](tv-remote/architecture.svg)
- [Board findings](tv-remote/board-analysis.json) and [release manifest](tv-remote/release-manifest.json)
- [Engineering ZIP](https://ahmadreza-s.github.io/board-factory/downloads/TV-remote-engineering.zip)

The project library also contains a sensor low-pass filter, a reference divider and a potentiometer filter. Each can be edited and exported in the workbench.
