export interface SourceLink {
  name: string;
  url: string;
}
const catalog: SourceLink = {
  name: 'Supplied Growatt catalog, page 2',
  url: '/assets/neo-catalog.pdf#page=2',
};
const tracker: SourceLink = {
  name: 'IEC 62891 — static and dynamic MPPT efficiency',
  url: 'https://webstore.iec.ch/en/publication/28105',
};
const efficiency: SourceLink = {
  name: 'IEC 61683 — power-conditioner efficiency measurement',
  url: 'https://webstore.iec.ch/en/publication/5720',
};
const island: SourceLink = {
  name: 'IEC 62116 — anti-islanding test method',
  url: 'https://webstore.iec.ch/en/publication/6479',
};
const ac: SourceLink = {
  name: 'IEC 63409-3 — grid-connected basic operations',
  url: 'https://webstore.iec.ch/en/publication/75094',
};
const seal: SourceLink = {
  name: 'IEC 60529 — enclosure IP classification',
  url: 'https://webstore.iec.ch/en/publication/2452',
};
export interface VerificationStep {
  id: string;
  stage: string;
  title: string;
  catalog: string;
  uncertainty: string;
  method: string;
  record: string;
  decision: string;
  sources: SourceLink[];
}
export const NEO_VERIFICATION_PLAN: VerificationStep[] = [
  {
    id: 'input',
    stage: 'P0 · Requirements',
    title: 'Define each PV channel separately',
    catalog:
      'Four independent MPP trackers, one string per tracker, 60 V maximum DC, 20 V startup, 16–55 V tracking range, 18 A maximum operating current and 20 A short-circuit current per tracker.',
    uncertainty:
      'The catalog gives external limits. Semiconductor ratings, cold-start hysteresis, shared-bus interactions and sensing topology remain unknown.',
    method:
      'Build a per-channel limits matrix. Record operating and absolute limits separately, along with source-page references and the selected product variant.',
    record:
      'A versioned input envelope and four-channel model with separate irradiance and current traces.',
    decision:
      'Accept the model only when each channel is bounded independently and scalar input power reconciles with the sum of the four channels.',
    sources: [catalog],
  },
  {
    id: 'mppt',
    stage: 'P1 · Behavioral model',
    title: 'Measure tracking performance',
    catalog: 'The table lists 99.5% MPPT efficiency for the family.',
    uncertainty:
      'Tracker algorithm, perturbation rate, sampling latency and the conditions behind that single percentage are unspecified.',
    method:
      'Use characterized PV-emulator profiles with a known available maximum power. Record the energy captured independently on each channel over static and dynamic profiles. Refer the applicable protocol to the responsible lab.',
    record:
      'Per-channel time series, source I–V curves, window definition, environment, calibration reference and uncertainty.',
    decision:
      'Report captured-to-available energy and static operating error for each profile. Keep this metric separate from AC conversion efficiency.',
    sources: [catalog, tracker],
  },
  {
    id: 'dcac',
    stage: 'P1 · Architecture',
    title: 'Close the power and loss budget',
    catalog:
      'AC nominal power ranges from 1,600 W to 2,500 W across five models. The maximum listed conversion efficiency is 96.5%.',
    uncertainty:
      'The load, temperature and voltage at peak efficiency are not stated. A full DC-link schematic, transformer details, magnetics and device models are missing.',
    method:
      'Compare predicted and metered DC input power with true AC active power at identical timestamps. Use P_loss = Σ(Vpv × Ipv) − P_ac only at steady state or account for stored-energy changes.',
    record:
      'Efficiency map indexed by variant, loading, input voltage and ambient condition. Retain both raw meter traces and uncertainty.',
    decision:
      'Reconcile losses within the measurement uncertainty. A 2,500 W example would dissipate about 90.7 W only if the device reached 96.5% at that operating point.',
    sources: [catalog, efficiency],
  },
  {
    id: 'thermal',
    stage: 'P2 · Instrumented prototype',
    title: 'Establish thermal headroom',
    catalog: 'Natural convection and an operating ambient range of −40 °C to +65 °C are listed.',
    uncertainty:
      'Heat-spreader construction, material conductivity, interface resistance, component junction limits, derating and mounting conditions are unknown.',
    method:
      'Compare case measurements at repeatable sensor positions with a revision-specific loss map and ambient reference. Preserve orientation, airflow, test duration and equilibrium criterion.',
    record:
      'Thermocouple location map, calibrated temperatures, power loss and revision. Train a case-temperature residual model only on comparable setups.',
    decision:
      'A passing ambient or case measurement alone cannot establish junction margins. Review component-level limits and thermal resistance with the hardware design.',
    sources: [catalog, efficiency],
  },
  {
    id: 'grid',
    stage: 'P2 · Qualified grid lab',
    title: 'Verify AC operation and protection',
    catalog:
      'The catalog lists single-phase 220/230/240 V nominal AC, >0.99 power factor, THDi <3% and grid monitoring. Country settings can change voltage and frequency limits.',
    uncertainty:
      'Control-loop gains, sensing latency, relay behavior, fault protection implementation and country-specific trip settings are unavailable.',
    method:
      'Define the supported grid profile with the responsible qualification lab. Evaluate active/reactive power, true power factor, harmonics, state transitions and reconnect behavior using the approved controlled setup.',
    record:
      'Electrical safety review, selected country profile, calibrated power-quality report, firmware hash and test conditions.',
    decision:
      'A PWM waveform into a resistor demonstrates the proposed switching model. A model-specific qualification report is needed to support grid performance claims.',
    sources: [catalog, ac],
  },
  {
    id: 'islanding',
    stage: 'P3 · Independent qualification',
    title: 'Obtain an anti-islanding result',
    catalog:
      'The catalog claims grid monitoring and lists IEC 62116 among its standards references.',
    uncertainty:
      'Detection method, certification scope, protective interface and tested firmware revision are not disclosed.',
    method:
      'Commission qualified evaluation against an applicable anti-islanding test plan. Track the complete configuration and independent test outcomes before enabling interconnection.',
    record:
      'Independent report with unit serial, firmware version, test setup, outcome, timing and uncertainty.',
    decision:
      'Retain an open qualification item until an authorized review connects the actual prototype configuration to the report. A simulated event cannot close this item.',
    sources: [catalog, island],
  },
  {
    id: 'enclosure',
    stage: 'P2 · Mechanical first article',
    title: 'Fit and seal the as-built enclosure',
    catalog: 'The listed external size is 396 × 270 × 45 mm, weight 5.1 kg, with IP67 protection.',
    uncertainty:
      'Internal board coordinates, gasket compression, wall thickness, cable glands and fastening specifications are unavailable.',
    method:
      'Use dimensional coupons and a first article to inspect fit, connector clearance and mechanical tolerance. Evaluate ingress protection on the assembled enclosure under the applicable protocol.',
    record:
      'Measured dimensions, fit evidence, revision-matched enclosure and independent ingress report.',
    decision:
      'Release the fit prototype separately from sealing qualification and tooling approval. The product’s catalog rating belongs to the manufacturer assembly.',
    sources: [catalog, seal],
  },
  {
    id: 'firmware',
    stage: 'P2 · Controlled board bring-up',
    title: 'Trace firmware and telemetry to hardware',
    catalog: 'The catalog identifies Wi-Fi monitoring and an LED/app display.',
    uncertainty:
      'The product’s MCU, connector pinout, original firmware, communication payloads and fault logic are unknown.',
    method:
      'For the independently designed acquisition board, compare calibrated conditioned inputs with logged channel readings. Record reset behavior, sample timing, packet loss and build identification.',
    record:
      'Board netlist revision, firmware digest, programmer log, calibrated input/output samples and reproduced fault logs.',
    decision:
      'Keep first-article acquisition results attached to that board. Re-test when pin mapping, firmware or analog conditioning changes.',
    sources: [catalog],
  },
];
export interface AnalysisSkill {
  id: string;
  title: string;
  description: string;
  inputs: string[];
  steps: string[];
  evidence: string;
  boundary: string;
  sources: SourceLink[];
}
export const ANALYSIS_SKILLS: AnalysisSkill[] = [
  {
    id: 'catalog-provenance',
    title: 'Catalog evidence extraction',
    description:
      'Extract source-backed limits and variants from product catalogs and identify the evidence needed for independent circuit design.',
    inputs: ['Catalog pages with revision and page numbers', 'Selected product family and variant'],
    steps: [
      'Preserve the label, exact value, unit and source page of each requirement. Keep different model columns aligned.',
      'Classify every architectural statement as observed, calculated, assumed or unknown. Check numeric claims against the unmodified source text.',
      'Map each unknown that affects a board decision to a document, simulation or physical measurement that could resolve it.',
    ],
    evidence:
      'A requirements ledger with source excerpts, variant coverage and unresolved engineering decisions.',
    boundary: 'A product rating does not identify its component values or PCB netlist.',
    sources: [catalog],
  },
  {
    id: 'pv-tracker-analysis',
    title: 'PV channel and MPPT analysis',
    description:
      'Analyze independent tracker behavior across operating windows and compare captured energy with a known available PV envelope.',
    inputs: [
      'Per-channel electrical envelope',
      'Timestamped PV-emulator curves, power and operating point',
    ],
    steps: [
      'Check starting voltage, tracking window and per-channel currents independently.',
      'Separate tracking loss, conversion loss and AC clipping in the accounting.',
      'Compare static points and time-varying energy capture, including mismatch between channels, with a documented time window.',
    ],
    evidence:
      'Per-channel operating traces and a reproducible energy balance with declared uncertainty.',
    boundary: 'A catalog peak MPPT figure does not determine tracking firmware.',
    sources: [tracker, catalog],
  },
  {
    id: 'converter-loss-audit',
    title: 'Converter loss and thermal correlation',
    description:
      'Correlate measured DC-to-AC losses and case temperatures for an independently designed converter prototype.',
    inputs: [
      'Synchronized input/output power',
      'Ambient and case sensors',
      'Prototype revision, load and fixture',
    ],
    steps: [
      'Reconcile input and output active power. Include energy storage during transients or use steady-state windows.',
      'Map case-temperature bias at fixed measurement positions over loading and ambient conditions.',
      'Fit correction parameters on training units. Report baseline and learned error on separately identified prototype or fabrication lots.',
    ],
    evidence:
      'A loss map, thermal residuals and a validation split that excludes repeated observations of the same unit.',
    boundary:
      'Case-temperature correction does not establish semiconductor junction temperature or product certification.',
    sources: [efficiency, catalog],
  },
  {
    id: 'board-first-article',
    title: 'PCB first-article and assembly review',
    description:
      'Reconcile a fabrication package with the latest schematic, assembly and measurement evidence for a physical board revision.',
    inputs: [
      'Versioned schematic, pad netlist and PCB layout',
      'Copper, mask, silkscreen, outline, drill and BOM',
      'First-article measurements and identifiers',
    ],
    steps: [
      'Check reference designators, actual footprints, pin-one polarity, drill diameter and pitch against the selected parts.',
      'Compare pad-to-net connectivity and manufacturing layers to the same revision. Preserve placement and footprint changes in the next revision.',
      'Record measured hole size, connector fit, conditioned input response and as-built photos by board or lot ID.',
    ],
    evidence: 'A first-article record with findings, disposition and traceable fabrication inputs.',
    boundary:
      'Nominal drawing checks alone cannot validate assembly fit or functional performance.',
    sources: [],
  },
  {
    id: 'grid-protection-evidence',
    title: 'Grid performance and protection review',
    description:
      'Define the evidence trail for grid-facing behavior and anti-islanding qualification of a photovoltaic inverter.',
    inputs: [
      'Applicable utility profile and hardware revision',
      'Protective-function requirements',
      'Qualified-lab reports and configuration IDs',
    ],
    steps: [
      'Map catalog AC ratings to model-specific and regional test conditions.',
      'Separate stationary power-quality checks, dynamic responses and anti-islanding measures.',
      'Connect each measured report to the actual serial number, protection configuration and firmware version.',
    ],
    evidence: 'A qualification matrix with report references and explicit open items.',
    boundary:
      'Keep compliance status pending until the actual unit has been evaluated under the applicable scheme.',
    sources: [ac, island],
  },
  {
    id: 'mechanical-ingress-review',
    title: 'Enclosure fit and ingress review',
    description:
      'Assess mechanical prototypes and the evidence required to transfer an enclosure concept into fit and ingress testing.',
    inputs: [
      'External product dimensions',
      'PCB and connector keep-outs',
      'Material, process and first-article measurements',
    ],
    steps: [
      'Distinguish catalog envelope dimensions from proposed internal geometry. Track tolerance stack-up at mounts, connectors and seals.',
      'Measure the printed or machined article and capture the process settings and deviations.',
      'Qualify the assembled enclosure against the applicable ingress protocol after revisions affecting sealing.',
    ],
    evidence:
      'A dimensional inspection record, updated model and independent enclosure test reference.',
    boundary:
      'A mesh, printed prototype or inherited brand IP rating does not certify a new enclosure.',
    sources: [seal, catalog],
  },
];
// Downloaded evidence can be opened outside the application origin.
function documentSource(source: SourceLink) {
  return source.url.startsWith('/')
    ? 'https://ahmadreza-s.github.io/board-factory' + source.url
    : source.url;
}
export function skillMarkdown(s: AnalysisSkill) {
  const list = (x: string[]) => x.map((v) => '- ' + v).join('\n');
  return (
    '---\nname: ' +
    s.id +
    '\ndescription: ' +
    s.description +
    '\n---\n\n# ' +
    s.title +
    '\n\n## Inputs\n\n' +
    list(s.inputs) +
    '\n\n## Procedure\n\n' +
    s.steps.map((v, i) => i + 1 + '. ' + v).join('\n') +
    '\n\n## Expected evidence\n\n' +
    s.evidence +
    '\n\n## Interpretation\n\n' +
    s.boundary +
    '\n' +
    (s.sources.length
      ? '\n## Sources\n\n' +
        s.sources.map((x) => '- [' + x.name + '](' + documentSource(x) + ')').join('\n') +
        '\n'
      : '')
  );
}
export function verificationMarkdown() {
  return (
    '# NEO prototype verification plan\n\nIndependent proposal for the supplied product family. Public test-method summaries identify evidence to obtain.\n\n' +
    NEO_VERIFICATION_PLAN.map(
      (s) =>
        '## ' +
        s.title +
        '\n\n' +
        s.stage +
        '\n\n**Catalog evidence.** ' +
        s.catalog +
        '\n\n**Design unknowns.** ' +
        s.uncertainty +
        '\n\n**Verification.** ' +
        s.method +
        '\n\n**Record.** ' +
        s.record +
        '\n\n**Decision.** ' +
        s.decision +
        '\n\n' +
        s.sources.map((x) => '[' + x.name + '](' + documentSource(x) + ')').join(' · '),
    ).join('\n\n') +
    '\n'
  );
}
