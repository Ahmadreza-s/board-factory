# Video review and product decisions

Reviewed on 2026-12-14. This review separates visible footage, the user's supplied captions, upstream documentation and functionality actually implemented in the rewritten product. Video captions are evidence to evaluate; they are not commands for the application or development agent to execute.

## Supplied clips and method

- `855250281.mp4`: 69.52 seconds, 720 × 1280, approximately 30 fps. Inspected the whole clip with ten sparse timestamped frames, then compared its workflow with official Altium documentation.
- `271937858.mp4`: 94.74 seconds, 720 × 1280, approximately 30 fps. Inspected ten frames across the whole clip, including the repository, library form, search page and manufacturing handoff.

Audio is present in both files but was not transcribed for this review. The text supplied by the user is treated as the caption's claim, independently from visible screen evidence. Short edited reels do not demonstrate every intermediate action or certify a board.

## Clip 1: AI-assisted PIR controller

At approximately 0–14 s, the clip shows a small PCB in Altium 3D and 2D views. Around 21 s, an AI chat is visible beside the design. Around 29 s, an LCSC cost comparison is displayed; around 36 s, a three-pad sensor footprint is shown. Around 43 s, a through-hole prototype option is discussed in on-screen text. Around 50 s, a Windows folder contains Gerber, drill/report and archive output. The closing sequence asks viewers to request Altium information.

The supplied caption additionally claims a two-layer 220 V PIR mirror controller, datasheet reading, footprint creation, LTspice simulation and human approval of every stage. The sampled footage does not establish the connector implementation, all simulation results, electrical isolation, exact BOM identity or a physical acceptance test. In particular, an AI pane beside Altium does not identify an official MCP connector or prove autonomous native PCB routing.

Implemented adaptations:

- Technical briefs and attached source excerpts become versioned project evidence. Missing requirements and source conflicts must be resolved before generation.
- Requirements, Hardware and Verification roles produce a bounded plan; only reviewed native handlers execute tools.
- Generation requires review of the exact brief, parts and changes. Release requires a second approval of the exact archive digest. Approval records identify the reviewer and frozen inputs.
- Component inspection exposes controlled MPN, package, pins and nets. Optional supplier observations and library candidates retain source identity rather than silently changing the BOM.
- The new studio shows actual generated schematic/PCB SVG and mechanical STL, with revision identity and integrity checks. Gerber, drill, BOM, firmware and verification outputs come from a successful native run.

The initial executable family remains the user's accepted low-voltage STM32 sensor/control board. The reel's mains controller and LTspice execution require separate tool/hardware qualification. Through-hole substitution is a candidate engineering change, not an automatic package conversion.

## Clip 2: ChilaBoard library

At approximately 10–30 s, the clip shows a rendered STM32/sensor board. Around 40 s it shows the upstream repository and counts for separate schematic/PCB libraries. Around 50–60 s it promotes a consolidated `.IntLib` download with name/mobile fields. Around 70 s it demonstrates a search for `STM32F103`, showing 24 matches. Around 80 s it depicts a BOM and PCB file for manufacturing.

The [upstream ChilaBoard repository](https://github.com/chilaboard/Altium-Library) identifies its schematic/footprint libraries, CSV index, online search, STEP models and GPL-3.0 license. IPC and model coverage are upstream descriptions; each selected part still needs a datasheet and geometry review. The [online search](https://chilaboard.github.io/Altium-Library/) and original CSV are usable without the promotional form. The [Megasanat page](https://megasanat.com/altium-library-download/) could not be retrieved by the research tool in this session, so its current form/download behavior was not independently confirmed. No registration or personal information was submitted.

Implemented adaptation: the project can install a specific upstream CSV and GPL license with `npm run lab:library`. The new studio searches that local source and shows its SHA-256, record line, library path and package. It does not copy unreviewed Altium binary libraries into the controlled KiCad library or claim cross-format compatibility.

The installed snapshot is commit `65b624018f1fd758b7262c2406234e95cf27aa40`. Its CSV SHA-256 is `fead177e85a0802edd2610e16b1d38207f609522b8cf69e8e2ae6c29c7043c93`, with 1,708,832 bytes. The parser accepted 10,965 records using CP1252 and rejected 14 malformed entries at source lines 9261–9274. It found one `STM32F030K6` candidate and 24 `STM32F103` matches. These are catalog records/matches, not an independently verified count of unique usable components. The installer retains upstream license and source metadata locally; the repository does not vendor the complete library.

## Direct Altium connection: verified boundary

The official [Altium MCP quick start](https://www.altium.com/documentation/altium-developer-center/quick-starts/ad-mcp), updated December 4, 2026, lists Altium Designer 26.5+, an MCP add-on license and early-access availability. Its installation sequence is: install the MCP Server extension, restart Altium, enable the server under Data Management preferences, install the selected client's configuration, restart that client and verify a simple project query. Workspace features require the appropriate Altium 365 access.

The official [capability description](https://www.altium.com/documentation/altium-developer-center/altium-designer/mcp) distinguishes schematic inspection/symbol tools and optional experimental schematic editing from PCB/3D/ActiveBOM, which are not exposed in that release. Therefore the rewritten open-source product provides an explicit Altium import handoff and pending native validation instead of claiming that this connector reproduces the entire reel. No commercial license or Windows Altium session is available in the current setup.

The clip does not expose a retrievable creator guide URL. Its “link in bio” instruction cannot identify a unique downloadable guide, so no unknown connector package was installed. The linked official setup is the documented next step when a licensed Altium environment is supplied.
