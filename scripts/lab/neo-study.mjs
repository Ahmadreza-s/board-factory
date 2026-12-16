/** Reproducible source-bound NEO envelope arithmetic, usable in Node and browsers. */

export const METHOD_VERSION = 'neo-envelope-v1';
const PDF_SHA = '5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb';
const TEXT_SHA = 'afed448d56a6363ec5397a8d1b0f246a2c88349ee9ce39149445db55c0560a42';
const RATINGS = [1600, 1800, 2000, 2250, 2500];
const CURRENTS = [
  [7.27, 6.96, 6.67],
  [8.18, 7.83, 7.5],
  [9.09, 8.7, 8.33],
  [10.23, 9.78, 9.38],
  [11.36, 10.87, 10.42],
];

export function canonicalJson(value) {
  function normalize(item) {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new Error('Canonical JSON requires finite numbers.');
      return item;
    }
    if (Array.isArray(item)) return item.map(normalize);
    if (
      typeof item !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(item))
    ) {
      throw new Error('Canonical JSON accepts plain JSON values only.');
    }
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, normalize(item[key])]),
    );
  }
  return JSON.stringify(normalize(value));
}

export async function sha256Text(text) {
  if (typeof text !== 'string') throw new Error('Hash input must be text.');
  if (!globalThis.crypto?.subtle)
    throw new Error('SHA-256 requires a secure browser context or supported Node runtime.');
  const bytes = new TextEncoder().encode(text);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

const rounded = (value) => {
  if (!Number.isFinite(value)) throw new Error('A calculation produced a non-finite result.');
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
};

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function numberArray(value, label, minimum, maximum) {
  requireCondition(
    Array.isArray(value) && value.length > 0 && value.length <= 20,
    `Invalid ${label} scenarios.`,
  );
  requireCondition(
    value.every((n) => Number.isFinite(n) && n >= minimum && n <= maximum),
    `Invalid ${label} scenario value.`,
  );
  requireCondition(new Set(value).size === value.length, `Duplicate ${label} scenarios.`);
  return value;
}

async function validateSource(analysis) {
  requireCondition(
    analysis?.id === 'neo-x2-wifi-reference' && analysis.document_id === 'neo-x2-wifi-source',
    'This method requires the reviewed NEO source project.',
  );
  requireCondition(
    analysis.source?.sha256 === PDF_SHA &&
      analysis.source.text_sha256 === TEXT_SHA &&
      analysis.source.page_count === 2,
    'The reviewed NEO PDF identity changed.',
  );
  requireCondition(
    (await sha256Text(analysis.source.extracted_text)) === TEXT_SHA,
    'The source text differs from the reviewed PDF extraction.',
  );
  requireCondition(
    Array.isArray(analysis.facts) &&
      new Set(analysis.facts.map((f) => f.id)).size === analysis.facts.length,
    'Source facts must have unique IDs.',
  );
  const facts = new Map(analysis.facts.map((fact) => [fact.id, fact]));
  for (const [id, value, unit] of [
    ['mppt-count', '4', ''],
    ['dc-current', '18', 'A'],
    ['dc-short', '20', 'A'],
    ['dc-max', '60', 'V'],
    ['dc-start', '20', 'V'],
    ['mppt-range', '16-55', 'V'],
    ['ac-voltage-range', '180-275', 'V'],
    ['efficiency', '96.5', '%'],
    ['power-factor-adjustable', '0.8 leading to 0.8 lagging', ''],
    ['strings-per-mppt', '1/1', ''],
    ['ac-frequency', '50 Hz: 45-55; 60 Hz: 55-60', 'Hz'],
  ]) {
    const fact = facts.get(id);
    requireCondition(
      fact?.value === value &&
        fact.unit === unit &&
        fact.evidence === 'source_claim' &&
        [1, 2].includes(fact.page),
      `Reviewed source fact changed: ${id}.`,
    );
  }
  requireCondition(
    Array.isArray(analysis.variants) && analysis.variants.length === 5,
    'The source has exactly five model columns.',
  );
  analysis.variants.forEach((variant, index) => {
    const rating = RATINGS[index];
    requireCondition(
      variant.model === `NEO ${rating}M-X2` &&
        variant.ac_nominal_power_w === rating &&
        variant.max_apparent_power_va === rating &&
        variant.page === 2 &&
        variant.evidence === 'source_claim',
      'A reviewed model rating or model column changed.',
    );
    [220, 230, 240].forEach((voltage, column) =>
      requireCondition(
        variant.nominal_ac_current_a?.[`${voltage}V`] === CURRENTS[index][column],
        'A reviewed nominal-current cell changed.',
      ),
    );
    requireCondition(
      variant.maximum_output_current_a === CURRENTS[index][0],
      'A reviewed maximum-output-current value changed.',
    );
  });
  requireCondition(
    analysis.status?.engineering_approved === false &&
      analysis.status.manufacturing_ready === false &&
      analysis.status.native_design === 'not_available',
    'A reference calculation cannot grant native or engineering approval.',
  );
  requireCondition(
    analysis.blocks.every((block) => block.quantity === null),
    'Internal component quantities must remain unknown.',
  );
  requireCondition(
    analysis.numerical_study?.method_version === METHOD_VERSION,
    'Numerical study method is missing or changed.',
  );
  return facts;
}

export async function computeReferenceStudy(input) {
  const analysis = JSON.parse(canonicalJson(input));
  await validateSource(analysis);
  const definition = analysis.numerical_study;
  requireCondition(
    Array.isArray(definition.part_information_gaps) &&
      definition.part_information_gaps.every(
        (gap) => gap.quantity === null && gap.selected_mpn === null,
      ),
    'Unknown internal parts cannot acquire invented quantities or MPNs.',
  );
  const scenarios = definition.scenarios;
  const pvVoltages = numberArray(scenarios.mpp_voltage_v, 'MPP voltage', 16, 55);
  const gridVoltages = numberArray(scenarios.grid_voltage_v, 'grid voltage', 180, 275);
  const powerFactors = numberArray(scenarios.power_factor_magnitude, 'power factor', 0.8, 1);
  const efficiencies = numberArray(scenarios.conversion_efficiency, 'efficiency', 0.01, 0.965);
  const loads = numberArray(scenarios.output_load_fraction, 'load fraction', 0.01, 1);
  const rises = numberArray(
    scenarios.assumed_temperature_rise_k,
    'temperature-rise budget',
    0.01,
    200,
  );
  requireCondition(
    scenarios.disputed_generic_efficiency === 0.973,
    'The unresolved generic-page comparison must remain distinct from WiFi efficiency.',
  );
  requireCondition(
    efficiencies.includes(0.965) && powerFactors.includes(0.8) && powerFactors.includes(1),
    'Peak-efficiency, unity-PF and PF 0.8 reference cases are required.',
  );
  const roundingTolerance = 0.005;
  const calculations = [];
  const ids = new Set();
  const summaries = [];
  function add(
    id,
    model,
    toolId,
    inputs,
    result,
    unit,
    notes,
    status = 'conditional',
    diagnostics = {},
  ) {
    const key = `${model}:${id}`;
    requireCondition(!ids.has(key), 'Calculation IDs must be unique.');
    ids.add(key);
    calculations.push({
      id: key,
      model,
      tool_id: toolId,
      inputs,
      result: rounded(result),
      unit,
      source_pages: [2],
      status,
      notes,
      ...diagnostics,
    });
  }
  const tools = [
    {
      id: 'nominal-current',
      title: 'Nominal-current consistency',
      formula: 'I = P / V; absolute difference <= 0.005 A',
      assumption_ids: ['unity-pf', 'current-rounding'],
      source_fact_ids: ['ac-voltage', 'power-factor'],
      limitations: [
        'Table arithmetic and transcription only; printed current precision does not permit extra operating current.',
      ],
    },
    {
      id: 'pv-envelope',
      title: 'Conditional PV input/output envelope',
      formula:
        'Pdc = 4 * Vmpp * 18; Pac_ceiling = min(Pnom, Smax, Pdc * 0.965); Irequired = Pnom / (4 * Vmpp * 0.965)',
      assumption_ids: ['all-trackers', 'constant-peak-efficiency', 'pv-samples'],
      source_fact_ids: ['mppt-count', 'dc-current', 'mppt-range', 'efficiency'],
      limitations: [
        'All four logical trackers are assumed active at the sampled voltage/current.',
        'This is not a device efficiency curve, startup simulation, module-count assertion or validated MPPT model.',
      ],
    },
    {
      id: 'ac-envelope',
      title: 'Conditional grid-current and P/Q/S envelope',
      formula:
        'S_cap = min(Smax, Vgrid * Imax); P_cap = min(Pnom, S_cap * PF); |Q| = S_cap * sqrt(1 - PF^2)',
      assumption_ids: ['grid-samples', 'pf-samples', 'literal-current-limit'],
      source_fact_ids: ['ac-voltage-range', 'power-factor-adjustable'],
      limitations: [
        'Assumes printed current and apparent-power limits apply simultaneously; actual country and control envelopes are unknown.',
        'Q is an absolute boundary value; leading/lagging control behavior is not verified.',
      ],
    },
    {
      id: 'loss-thermal',
      title: 'Conditional loss and thermal-budget sensitivity',
      formula:
        'Pout = Pnom * load; Pin = Pout / eta; Ploss = Pout * (1/eta - 1); Rtheta_required = assumed_deltaT / Ploss',
      assumption_ids: ['efficiency-sensitivity', 'load-samples', 'thermal-rise-budget'],
      source_fact_ids: ['efficiency', 'cooling', 'temperature'],
      limitations: [
        '95% and 90% are analyst sensitivity cases, not vendor curves.',
        'Temperature-rise budgets are assumptions, not safe case/junction/touch limits or a verified heatsink design.',
      ],
    },
    {
      id: 'efficiency-discrepancy',
      title: 'Unresolved efficiency-claim comparison',
      formula:
        'Ploss_disputed = Pnom * (1/0.973 - 1); difference = Pnom * (1/0.965 - 1) - Ploss_disputed',
      assumption_ids: ['efficiency-conflict'],
      source_fact_ids: ['efficiency'],
      external_source_ids: ['growatt-product'],
      limitations: [
        '97.3% belongs to the generic family web page and remains unresolved for the supplied WiFi revision.',
        'Neither maximum-efficiency value is established at nameplate output.',
      ],
    },
  ];
  for (const variant of analysis.variants) {
    const model = variant.model;
    const nominal = variant.ac_nominal_power_w;
    const apparent = variant.max_apparent_power_va;
    const currentLimit = variant.maximum_output_current_a;
    let largestError = 0;
    for (const voltage of [220, 230, 240]) {
      const printed = variant.nominal_ac_current_a[`${voltage}V`];
      const result = nominal / voltage;
      const error = Math.abs(result - printed);
      largestError = Math.max(largestError, error);
      requireCondition(
        error <= roundingTolerance + 1e-10,
        'The source current table is inconsistent with the reviewed rounding criterion.',
      );
      add(
        `nominal-current:${voltage}`,
        model,
        'nominal-current',
        {
          nominal_power_w: nominal,
          grid_voltage_v: voltage,
          source_current_a: printed,
          assumed_pf: 1,
          rounding_tolerance_a: roundingTolerance,
        },
        result,
        'A',
        'All current comparisons concern table arithmetic, not physical performance.',
        'consistent',
        { absolute_difference_a: rounded(error) },
      );
    }
    for (const voltage of pvVoltages) {
      const inputs = {
        trackers: 4,
        assumed_voltage_per_tracker_v: voltage,
        assumed_current_per_tracker_a: 18,
        assumed_conversion_efficiency: 0.965,
        nominal_power_w: nominal,
        max_apparent_power_va: apparent,
      };
      const inputPower = 4 * voltage * 18;
      add(
        `pv-dc:${voltage}`,
        model,
        'pv-envelope',
        inputs,
        inputPower,
        'W',
        'Conditional logical-channel sum; not a physical bus or conductor-sizing result.',
      );
      add(
        `pv-ac:${voltage}`,
        model,
        'pv-envelope',
        inputs,
        Math.min(nominal, apparent, inputPower * 0.965),
        'W',
        'Steady-state arithmetic ceiling only; 16 V scenarios do not model the separately printed 20 V startup behavior.',
      );
      add(
        `pv-required-current:${voltage}`,
        model,
        'pv-envelope',
        inputs,
        nominal / (4 * voltage * 0.965),
        'A per tracker',
        'Required current under the stated assumptions; compare with the 18 A claim, not an instruction to exceed it.',
      );
    }
    const minimumVoltage = nominal / (4 * 18 * 0.965);
    add(
      'pv-nameplate-voltage',
      model,
      'pv-envelope',
      {
        nominal_power_w: nominal,
        trackers: 4,
        assumed_current_per_tracker_a: 18,
        assumed_conversion_efficiency: 0.965,
      },
      minimumVoltage,
      'V',
      'Conditional minimum to reach nameplate power; not a manufacturer-rated minimum voltage.',
    );
    for (const voltage of gridVoltages) {
      for (const pf of powerFactors) {
        const inputs = {
          nominal_power_w: nominal,
          max_apparent_power_va: apparent,
          grid_voltage_v: voltage,
          source_max_current_a: currentLimit,
          assumed_pf: pf,
        };
        const cap = Math.min(apparent, voltage * currentLimit);
        const real = Math.min(nominal, cap * pf);
        const reactive = cap * Math.sqrt(Math.max(0, 1 - pf * pf));
        const notes =
          'Conditional boundary using literal printed limits. Small nominal discrepancies can reflect two-decimal current rounding; no extra current is authorized.';
        add(`ac-apparent:${voltage}:${pf}`, model, 'ac-envelope', inputs, cap, 'VA', notes);
        add(`ac-real:${voltage}:${pf}`, model, 'ac-envelope', inputs, real, 'W', notes);
        add(
          `ac-reactive:${voltage}:${pf}`,
          model,
          'ac-envelope',
          inputs,
          reactive,
          'var absolute',
          'Absolute Q at the same apparent-power boundary; actual leading/lagging capability remains unverified.',
        );
        add(
          `ac-required-current:${voltage}:${pf}`,
          model,
          'ac-envelope',
          inputs,
          nominal / (voltage * pf),
          'A',
          'Nameplate real-power current demand may exceed both current and VA envelopes; this is a clarification need, not a noncompliance finding.',
        );
      }
    }
    for (const efficiency of efficiencies) {
      for (const load of loads) {
        const output = nominal * load;
        const loss = output * (1 / efficiency - 1);
        const inputs = {
          nominal_power_w: nominal,
          assumed_output_load_fraction: load,
          output_power_w: output,
          assumed_efficiency: efficiency,
        };
        add(
          `loss:${efficiency}:${load}`,
          model,
          'loss-thermal',
          inputs,
          loss,
          'W',
          'Conditional dissipation, not a measured loss or manufacturer part-load curve.',
        );
        add(
          `dc-demand:${efficiency}:${load}`,
          model,
          'loss-thermal',
          inputs,
          output / efficiency,
          'W',
          'Steady-state input-demand sensitivity; auxiliary/startup/fault behavior is not modeled.',
        );
        for (const rise of rises) {
          add(
            `thermal-budget:${efficiency}:${load}:${rise}`,
            model,
            'loss-thermal',
            { ...inputs, assumed_temperature_rise_k: rise },
            rise / loss,
            'K/W',
            'Required lumped thermal resistance for an assumed rise budget; component temperature limits and thermal paths are absent.',
          );
        }
      }
    }
    const nominalS = Math.min(apparent, 230 * currentLimit);
    const disputedLoss = nominal * (1 / 0.973 - 1);
    const lossDifference = nominal * (1 / 0.965 - 1) - disputedLoss;
    add(
      'disputed-page-loss',
      model,
      'efficiency-discrepancy',
      { output_power_w: nominal, disputed_generic_efficiency: 0.973 },
      disputedLoss,
      'W',
      'Comparison of an unresolved generic-page assertion only; not the WiFi product efficiency.',
      'conditional',
      { external_source_ids: ['growatt-product'] },
    );
    add(
      'efficiency-loss-difference',
      model,
      'efficiency-discrepancy',
      {
        output_power_w: nominal,
        wifi_source_efficiency: 0.965,
        disputed_generic_efficiency: 0.973,
      },
      lossDifference,
      'W difference',
      'Sensitivity to the conflicting claims, not a measured thermal improvement.',
      'conditional',
      { external_source_ids: ['growatt-product'] },
    );
    summaries.push({
      model,
      nominal_current_max_error_a: rounded(largestError),
      minimum_mpp_voltage_for_nameplate_v: rounded(minimumVoltage),
      pf_08_real_power_w: rounded(Math.min(nominal, nominalS * 0.8)),
      pf_08_reactive_abs_var: rounded(nominalS * 0.6),
      rated_loss_at_peak_efficiency_w: rounded(nominal * (1 / 0.965 - 1)),
      disputed_generic_page_loss_w: rounded(disputedLoss),
      efficiency_claim_loss_difference_w: rounded(lossDifference),
      scope: 'Conditional screening; no verified device operating envelope.',
    });
  }
  const methodCounts = Object.fromEntries(
    tools.map((tool) => [tool.id, calculations.filter((row) => row.tool_id === tool.id).length]),
  );
  return {
    schema_version: 1,
    method_version: METHOD_VERSION,
    source_sha256: analysis.source.sha256,
    source_text_sha256: analysis.source.text_sha256,
    analysis_sha256: await sha256Text(canonicalJson(analysis)),
    scope: {
      kind: 'source_bound_conditional_numerical_study',
      native_simulation: false,
      native_design: false,
      internal_bom: false,
      physical_validation: false,
      engineering_approved: false,
      manufacturing_ready: false,
      limitations: [
        'Source-document assertions and analytical assumptions are separate.',
        'These results are numerical screening, not SPICE, control-loop, magnetics, RF, thermal-CAD or hardware validation.',
        'All original source ambiguities remain open.',
      ],
    },
    assumptions: definition.assumptions,
    scenarios,
    tools,
    calculations,
    variant_summaries: summaries,
    requirements: definition.requirements,
    part_information_gaps: definition.part_information_gaps,
    plan: definition.plan,
    checks: [
      {
        id: 'source-identity',
        title: 'Exact reviewed source identity and extraction',
        status: 'passed',
        detail:
          'PDF/text identities and required literal claims match the reviewed source contract.',
      },
      {
        id: 'current-table',
        title: 'All fifteen nominal-current cells',
        status: 'passed',
        detail:
          'P/V agrees within 0.005 A printed precision; this is transcription arithmetic only.',
      },
      {
        id: 'finite-cases',
        title: 'Finite reproducible results',
        status: 'passed',
        detail: `${calculations.length} explicitly parameterized numerical rows across five variants.`,
      },
      {
        id: 'source-ambiguities',
        title: 'Manufacturer and source ambiguities',
        status: 'open',
        detail: analysis.ambiguities.map((item) => item.id).join(', '),
      },
      {
        id: 'engineering-evidence',
        title: 'Internal design and physical qualification',
        status: 'open',
        detail:
          'Native CAD, exact component BOM, pinout, control/magnetics models and actual test evidence are absent.',
      },
    ],
    execution: {
      command: 'node scripts/lab/analyze-neo.mjs --check',
      operations: tools.map((tool) => ({
        id: tool.id,
        title: tool.title,
        computed_rows: methodCounts[tool.id],
        status: 'computed',
        scope: 'analytical_arithmetic_only',
      })),
      calculation_count: calculations.length,
    },
  };
}

export function referenceStudyCsv(study) {
  const columns = [
    'id',
    'model',
    'tool_id',
    'status',
    'result',
    'unit',
    'inputs_json',
    'source_pages',
    'notes',
  ];
  const quote = (value) => `"${String(value).replaceAll('"', '""')}"`;
  const rows = study.calculations.map((row) => [
    row.id,
    row.model,
    row.tool_id,
    row.status,
    row.result,
    row.unit,
    canonicalJson(row.inputs),
    row.source_pages.join(';'),
    row.notes,
  ]);
  return [columns, ...rows].map((row) => row.map(quote).join(',')).join('\n') + '\n';
}

export function referenceStudyMarkdown(study) {
  const lines = [
    '# NEO X2-WiFi reproducible numerical study',
    '',
    `Method: ${study.method_version}.`,
    '',
    `Source PDF SHA-256: ${study.source_sha256}`,
    '',
    `Source text SHA-256: ${study.source_text_sha256}`,
    '',
    `Canonical analysis SHA-256: ${study.analysis_sha256}`,
    '',
    `${study.calculations.length} numerical rows cover all five variants. Results are conditional source-based arithmetic, not native simulation or hardware approval.`,
    '',
    '## Variant summaries',
    '',
  ];
  for (const variant of study.variant_summaries)
    lines.push(
      `- **${variant.model}:** maximum nominal-current rounding difference ${variant.nominal_current_max_error_a} A; conditional full-power MPP voltage ${variant.minimum_mpp_voltage_for_nameplate_v} V; at 230 V / PF 0.8, real-power boundary ${variant.pf_08_real_power_w} W and absolute reactive boundary ${variant.pf_08_reactive_abs_var} var; conditional rated loss at 96.5% efficiency ${variant.rated_loss_at_peak_efficiency_w} W.`,
    );
  lines.push('', '## Methods and limitations', '');
  for (const tool of study.tools)
    lines.push(`- **${tool.title}:** ${tool.formula}. ${tool.limitations.join(' ')}`);
  lines.push('', '## Assumptions', '');
  for (const assumption of study.assumptions)
    lines.push(
      `- **${assumption.label}:** ${JSON.stringify(assumption.value)} ${assumption.unit || ''}; ${assumption.provenance}. ${assumption.limitations.join(' ')}`,
    );
  lines.push('', '## Requirements and evidence gaps', '');
  for (const requirement of study.requirements)
    lines.push(
      `- **${requirement.id} / ${requirement.title}:** ${requirement.status}. ${requirement.decision} Verification: ${requirement.verification_method}`,
    );
  lines.push(
    '',
    '## Reproduction',
    '',
    'Run `node scripts/lab/analyze-neo.mjs` to regenerate JSON, CSV and this report. Run `node scripts/lab/analyze-neo.mjs --check` to verify checked-in outputs. The browser uses the same pure calculator and compares the entire canonical result to its reviewed study.',
    '',
    'No numerical result supplies an internal component quantity, pinout, circuit, operating permission or engineering/manufacturing approval.',
    '',
  );
  return lines.join('\n');
}
