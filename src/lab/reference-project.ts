import type { Project } from './contracts.generated';
import { deliverableRoleLabels } from './deliverable-roles';
import type { SourceStudyRoleInput } from './source-study-exports';

export const REFERENCE_DOCUMENT_ID = 'neo-x2-wifi-source';

export type ReferenceFact = {
  id: string;
  category: string;
  label: string;
  value: string | number | boolean | null;
  unit: string | null;
  page: number;
  evidence: 'source_claim';
  notes: string;
};

export type ReferenceBlock = {
  id: string;
  title: string;
  role: string;
  provenance: 'source_claim' | 'candidate';
  source_pages: number[];
  functional_instances: number | null;
  quantity: number | null;
  unknown: string[];
};

export type ReferenceVariant = {
  model: string;
  ac_nominal_power_w: number;
  max_apparent_power_va: number;
  recommended_pv_module_power_label: string;
  nominal_ac_current_a: { '220V': number; '230V': number; '240V': number };
  maximum_output_current_a: number;
  page: number;
  evidence: 'source_claim';
};

export type ReferenceInterface = {
  id: string;
  name: string;
  known: { label: string; value: string | number | null; page: number }[];
  unknown: string[];
  pins: unknown[];
};

export type ReferenceAnalysis = {
  schema_version: number;
  id: string;
  title: string;
  manufacturer: string;
  document_id: string;
  classification: string;
  source: {
    filename: string;
    sha256: string;
    page_count: number;
    official_url: string;
    extracted_text: string;
    text_sha256: string;
    version_label: string;
    product_url: string;
  };
  status: {
    kind: 'reference_analysis';
    native_design: 'not_available';
    bom: 'not_available';
    pinout: 'not_provided';
    physical_validation: 'not_performed';
    engineering_approved: false;
    manufacturing_ready: false;
  };
  variants: ReferenceVariant[];
  facts: ReferenceFact[];
  interfaces: ReferenceInterface[];
  blocks: ReferenceBlock[];
  connections: { from: string; to: string; signal: string; status: 'candidate' }[];
  missing_deliverables: unknown[];
  decisions: unknown[];
  questions: unknown[];
  external_sources: { id: string; title: string; url: string; finding: string; status: string }[];
};

export type ReferenceStudy = {
  schema_version: number;
  method_version: string;
  source_sha256: string;
  source_text_sha256: string;
  analysis_sha256: string;
  scope: {
    kind: string;
    native_simulation: false;
    native_design: false;
    internal_bom: false;
    physical_validation: false;
    engineering_approved: false;
    manufacturing_ready: false;
    limitations: string[];
  };
  assumptions: {
    id: string;
    label: string;
    value: unknown;
    unit: string;
    provenance: string;
    source_fact_ids: string[];
    limitations: string | string[];
  }[];
  tools: {
    id: string;
    title: string;
    formula: string;
    assumption_ids: string[];
    limitations: string | string[];
    source_fact_ids: string[];
  }[];
  calculations: {
    id: string;
    model: string;
    tool_id: string;
    inputs: Record<string, unknown>;
    result: number;
    unit: string;
    source_pages: number[];
    status: 'consistent' | 'conditional';
    notes: string;
  }[];
  variant_summaries: {
    model: string;
    nominal_current_max_error_a: number;
    minimum_mpp_voltage_for_nameplate_v: number;
    pf_08_real_power_w: number;
    pf_08_reactive_abs_var: number;
    rated_loss_at_peak_efficiency_w: number;
  }[];
  plan: { role: string; tasks: string[]; required_inputs: string[]; status: string }[];
  checks: { id: string; title: string; status: 'passed' | 'open'; detail: string }[];
  requirements: {
    id: string;
    title: string;
    source_fact_ids: string[];
    decision: string;
    status: string;
    verification_method: string;
    evidence_outputs: string[];
    gap_ids: string[];
  }[];
  part_information_gaps: {
    id: string;
    title: string;
    status: string;
    quantity: null;
    selected_mpn: null;
    source_fact_ids: string[];
    needed: string[];
  }[];
};

/** A source-document identity selects this workspace; a product title never does. */
export function isReferenceProject(
  documents: readonly { id: string }[] | null | undefined,
): boolean {
  return documents?.some((document) => document.id === REFERENCE_DOCUMENT_ID) ?? false;
}

export function referenceSourceBinding(project: Project, analysis: ReferenceAnalysis) {
  const document = project.request.documents?.find((item) => item.id === REFERENCE_DOCUMENT_ID);
  if (!document || analysis.document_id !== REFERENCE_DOCUMENT_ID)
    return { matches: false, reason: 'The reviewed source document is missing from this project.' };
  if (document.text !== analysis.source.extracted_text)
    return {
      matches: false,
      reason:
        'The saved source excerpt differs from the reviewed analysis. Review the changed document before using these findings.',
    };
  if (!/^[a-f0-9]{64}$/.test(analysis.source.sha256))
    return { matches: false, reason: 'The analysis source fingerprint is unavailable.' };
  if (
    analysis.status.kind !== 'reference_analysis' ||
    analysis.status.native_design !== 'not_available' ||
    analysis.status.bom !== 'not_available' ||
    analysis.status.pinout !== 'not_provided' ||
    analysis.status.physical_validation !== 'not_performed' ||
    analysis.status.engineering_approved !== false ||
    analysis.status.manufacturing_ready !== false ||
    project.runs.length !== 0 ||
    project.assessment?.status === 'ready'
  )
    return {
      matches: false,
      reason: 'This source study has an inconsistent engineering execution state.',
    };
  const validPage = (page: number) =>
    Number.isInteger(page) && page >= 1 && page <= analysis.source.page_count;
  const blocks = new Set(analysis.blocks.map((block) => block.id));
  if (
    !Number.isInteger(analysis.source.page_count) ||
    analysis.source.page_count <= 0 ||
    analysis.facts.some((fact) => fact.evidence !== 'source_claim' || !validPage(fact.page)) ||
    analysis.variants.some(
      (variant) => variant.evidence !== 'source_claim' || !validPage(variant.page),
    ) ||
    analysis.interfaces.some((item) => item.known.some((value) => !validPage(value.page))) ||
    analysis.interfaces.some((item) => item.pins.length !== 0) ||
    analysis.blocks.some(
      (block) => block.quantity !== null || block.source_pages.some((page) => !validPage(page)),
    ) ||
    analysis.connections.some(
      (connection) =>
        connection.status !== 'candidate' ||
        !blocks.has(connection.from) ||
        !blocks.has(connection.to),
    )
  )
    return {
      matches: false,
      reason: 'The analysis has an invalid source citation or system link.',
    };
  return { matches: true, reason: 'Saved excerpt matches the reviewed source.' };
}

export function referenceValue(value: unknown, unit?: string | null): string {
  if (value === null || value === undefined || value === '') return 'Not specified';
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number'
        ? String(value)
        : typeof value === 'boolean'
          ? value
            ? 'Yes'
            : 'No'
          : Array.isArray(value)
            ? value.map((item) => referenceValue(item)).join(' / ')
            : JSON.stringify(value);
  return text + (unit ? ' ' + unit : '');
}

export function sourceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function referenceItem(value: unknown): { title: string; detail: string } {
  if (typeof value === 'string') return { title: value, detail: '' };
  if (!value || typeof value !== 'object') return { title: referenceValue(value), detail: '' };
  const item = value as Record<string, unknown>;
  const title = item.title ?? item.question ?? item.label ?? item.statement ?? item.id;
  const detail = item.detail ?? item.reason ?? item.description ?? item.status;
  return { title: referenceValue(title), detail: detail ? referenceValue(detail) : '' };
}

/** Exports are analysis documents; raw source text and native fabrication files are excluded. */
export function referenceReport(project: Project, analysis: ReferenceAnalysis) {
  const binding = referenceSourceBinding(project, analysis);
  if (!binding.matches) throw new Error(binding.reason);
  const { extracted_text: _sourceText, ...source } = analysis.source;
  return {
    schema_version: 1,
    kind: 'source_backed_reference_analysis',
    project: { id: project.id, version: project.version, title: project.title },
    title: analysis.title,
    manufacturer: analysis.manufacturer,
    classification: analysis.classification,
    source,
    status: analysis.status,
    quantity_policy:
      'Only source-reported quantities are known. Internal component and material counts remain unspecified.',
    variants: analysis.variants,
    facts: analysis.facts,
    interfaces: analysis.interfaces,
    blocks: analysis.blocks,
    connections: analysis.connections,
    missing_deliverables: analysis.missing_deliverables,
    decisions: analysis.decisions,
    questions: analysis.questions,
    external_sources: analysis.external_sources,
  };
}

export function referenceMarkdown(project: Project, analysis: ReferenceAnalysis): string {
  const report = referenceReport(project, analysis);
  const line = (value: string) => value.replaceAll('\r', '').replaceAll('\n', ' ');
  const items = (values: unknown[]) =>
    values.map((value) => {
      const item = referenceItem(value);
      return '- ' + line(item.title) + (item.detail ? ': ' + line(item.detail) : '');
    });
  return (
    [
      '# ' + line(project.title),
      '',
      'Source-backed microinverter reference study.',
      '',
      `Project: ${project.id} · revision ${project.version}`,
      `Source: ${line(report.source.filename)} · ${report.source.page_count} pages`,
      `Source SHA-256: ${report.source.sha256}`,
      '',
      '## Documented findings',
      '',
      ...analysis.facts.map(
        (fact) =>
          `- ${line(fact.label)}: ${line(referenceValue(fact.value, fact.unit))} (source claim, page ${fact.page})` +
          (fact.notes ? '. ' + line(fact.notes) : ''),
      ),
      '',
      '## System study',
      '',
      ...analysis.blocks.map(
        (block) =>
          `- ${line(block.title)}: ${line(block.role)} [${block.provenance}; source pages ${block.source_pages.join(', ') || 'not specified'}]`,
      ),
      '',
      'Connections describe a candidate functional model. Internal circuit topology remains unverified.',
      '',
      '## Interfaces',
      '',
      ...analysis.interfaces.flatMap((item) => [
        '### ' + line(item.name),
        '',
        ...item.known.map(
          (fact) =>
            `- ${line(fact.label)}: ${line(referenceValue(fact.value))} (page ${fact.page})`,
        ),
        ...item.unknown.map((unknown) => '- Unknown: ' + line(unknown)),
        '',
      ]),
      '## Engineering data still required',
      '',
      ...items(analysis.missing_deliverables),
      '',
      'Internal resistor, capacitor, semiconductor and material counts are not supplied by this datasheet.',
      '',
      '## Study decisions',
      '',
      ...items(analysis.decisions),
      '',
      '## Open questions',
      '',
      ...items(analysis.questions),
      '',
      'Native design, BOM and terminal pinout are unavailable. Physical validation has not been performed.',
      '',
    ].join('\n') + '\n'
  );
}

export function referenceStudyBinding(analysis: ReferenceAnalysis, study: ReferenceStudy) {
  const validPage = (page: number) =>
    Number.isInteger(page) && page > 0 && page <= analysis.source.page_count;
  const tools = new Set(study.tools.map((tool) => tool.id));
  const models = new Set(analysis.variants.map((variant) => variant.model));
  return (
    study.schema_version === 1 &&
    study.source_sha256 === analysis.source.sha256 &&
    study.source_text_sha256 === analysis.source.text_sha256 &&
    /^[a-f0-9]{64}$/.test(study.analysis_sha256) &&
    study.scope.native_simulation === false &&
    study.scope.native_design === false &&
    study.scope.internal_bom === false &&
    study.scope.physical_validation === false &&
    study.scope.engineering_approved === false &&
    study.scope.manufacturing_ready === false &&
    tools.size === study.tools.length &&
    study.calculations.length > 0 &&
    new Set(study.calculations.map((item) => item.id)).size === study.calculations.length &&
    study.calculations.every(
      (item) =>
        tools.has(item.tool_id) &&
        models.has(item.model) &&
        Number.isFinite(item.result) &&
        ['consistent', 'conditional'].includes(item.status) &&
        item.source_pages.every(validPage),
    ) &&
    study.variant_summaries.length === models.size &&
    new Set(study.variant_summaries.map((item) => item.model)).size === models.size &&
    study.variant_summaries.every((item) => models.has(item.model)) &&
    study.part_information_gaps.every(
      (item) => item.quantity === null && item.selected_mpn === null,
    )
  );
}

/** Quoted CSV keeps source wording intact and prevents spreadsheet formula execution. */
export function referenceCsv(rows: readonly (readonly unknown[])[]) {
  return (
    rows
      .map((row) =>
        row
          .map((value) => {
            let text =
              value === null || value === undefined
                ? 'Unknown'
                : typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value);
            if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  );
}

export function referenceCalculationsCsv(study: ReferenceStudy) {
  return referenceCsv([
    ['id', 'model', 'tool', 'result', 'unit', 'status', 'inputs', 'source_pages', 'limitations'],
    ...study.calculations.map((item) => [
      item.id,
      item.model,
      item.tool_id,
      item.result,
      item.unit,
      item.status,
      item.inputs,
      item.source_pages.join(';'),
      item.notes,
    ]),
  ]);
}

/** Five different analysis packages retain the same role vocabulary as native projects. */
export function referenceRoleFiles(
  project: Project,
  analysis: ReferenceAnalysis,
  study: ReferenceStudy,
): SourceStudyRoleInput[] {
  const report = referenceReport(project, analysis);
  if (!referenceStudyBinding(analysis, study))
    throw new Error('The numerical study does not match this reviewed source.');
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
  const textFile = (path: string, content: string, media_type = 'text/markdown') => ({
    path,
    content,
    media_type,
  });
  const jsonFile = (path: string, value: unknown) =>
    textFile(path, json(value), 'application/json');
  const provenance = {
    project: report.project,
    source: report.source,
    scope: 'Source-backed analysis only; native engineering and manufacturing outputs pending.',
    qualification: report.status,
  };
  const sourceCsv = referenceCsv([
    ['id', 'category', 'finding', 'value', 'unit', 'page', 'evidence', 'notes'],
    ...analysis.facts.map((fact) => [
      fact.id,
      fact.category,
      fact.label,
      fact.value,
      fact.unit,
      fact.page,
      fact.evidence,
      fact.notes,
    ]),
  ]);
  const scope =
    `Project ${project.id}, brief v${project.version}.\n\nPDF SHA-256: ${analysis.source.sha256}\n\n` +
    'Analysis documents only. Native schematic, PCB, internal BOM, device simulation and physical test results are unavailable. Engineering approval and manufacturing readiness remain false.\n';
  const gapMarkdown = analysis.missing_deliverables
    .map((item) => {
      const value = referenceItem(item);
      return '- ' + value.title + ': ' + value.detail;
    })
    .join('\n');
  return [
    {
      id: 'design',
      label: deliverableRoleLabels.design,
      detail:
        'Functional architecture, source findings and traceable requirements. Native PCB pending.',
      files: [
        textFile('analysis/design-study.md', referenceMarkdown(project, analysis)),
        jsonFile('analysis/source-analysis.json', report),
        textFile('analysis/function-map.svg', referenceSystemSvg(analysis), 'image/svg+xml'),
        jsonFile('analysis/system-architecture.json', {
          ...provenance,
          blocks: analysis.blocks,
          candidate_connections: analysis.connections,
          requirements: study.requirements,
        }),
        textFile('analysis/source-findings.csv', sourceCsv, 'text/csv'),
      ],
    },
    {
      id: 'simulate',
      label: deliverableRoleLabels.simulate,
      detail:
        'Reproducible conditional calculations and explicit assumptions. Device simulation pending.',
      files: [
        jsonFile('analysis/numerical-study.json', study),
        textFile('analysis/calculations.csv', referenceCalculationsCsv(study), 'text/csv'),
        textFile(
          'analysis/simulation-scope.md',
          '# Numerical study\n\n' +
            scope +
            '\n## Reproduce\n\nRun `node scripts/lab/analyze-neo.mjs --check` in the source repository, or use Run source analysis in the project Execution step.\n\n' +
            study.tools
              .map(
                (tool) =>
                  '## ' +
                  tool.title +
                  '\n\n' +
                  tool.formula +
                  '\n\nLimitations: ' +
                  referenceValue(tool.limitations) +
                  '\n',
              )
              .join('\n'),
        ),
      ],
    },
    {
      id: 'schematic',
      label: deliverableRoleLabels.schematic,
      detail: 'External interface register and missing circuit data. Native pin-level CAD pending.',
      files: [
        jsonFile('analysis/interface-analysis.json', {
          ...provenance,
          interfaces: analysis.interfaces,
          native_schematic: 'not_available',
          terminal_pinout: 'not_provided',
        }),
        textFile(
          'analysis/interface-register.csv',
          referenceCsv([
            ['interface', 'source_finding', 'value', 'page', 'pin_assignments'],
            ...analysis.interfaces.flatMap((item) =>
              item.known.map((fact) => [item.name, fact.label, fact.value, fact.page, 'Unknown']),
            ),
          ]),
          'text/csv',
        ),
        textFile(
          'analysis/schematic-readiness.md',
          '# Schematic readiness\n\n' + scope + '\n' + gapMarkdown + '\n',
        ),
      ],
    },
    {
      id: 'boq-bom',
      label: deliverableRoleLabels['boq-bom'],
      detail:
        'Functional quantities and component-information gaps. Internal material quantities pending.',
      files: [
        textFile(
          'analysis/quantity-register.csv',
          referenceCsv([
            [
              'system_function',
              'source_function_count',
              'physical_component_quantity',
              'source_pages',
              'provenance',
            ],
            ...analysis.blocks.map((block) => [
              block.title,
              block.functional_instances,
              null,
              block.source_pages.join(';'),
              block.provenance,
            ]),
          ]),
          'text/csv',
        ),
        jsonFile('analysis/component-information-gaps.json', {
          ...provenance,
          gaps: study.part_information_gaps,
          component_count: null,
          internal_bom: 'not_available',
        }),
        textFile(
          'analysis/boq-bom-readiness.md',
          '# BOQ / BOM readiness\n\n' +
            scope +
            '\nMPPT count describes functions. It does not establish converter, IC, capacitor, resistor, connector or material quantities. Unknown quantities are never zero.\n',
        ),
      ],
    },
    {
      id: 'test-debug',
      label: deliverableRoleLabels['test-debug'],
      detail:
        'Analysis checks, verification methods and open qualification gates. Physical testing pending.',
      files: [
        jsonFile('analysis/verification-checks.json', { ...provenance, checks: study.checks }),
        jsonFile('analysis/verification-plan.json', {
          ...provenance,
          plan: study.plan,
          requirements: study.requirements,
          open_questions: analysis.questions,
        }),
        textFile(
          'analysis/requirements.csv',
          referenceCsv([
            [
              'id',
              'requirement',
              'status',
              'decision',
              'verification_method',
              'source_facts',
              'missing_inputs',
            ],
            ...study.requirements.map((item) => [
              item.id,
              item.title,
              item.status,
              item.decision,
              item.verification_method,
              item.source_fact_ids.join(';'),
              item.gap_ids.join(';'),
            ]),
          ]),
          'text/csv',
        ),
        textFile(
          'analysis/test-debug-scope.md',
          '# Verification scope\n\n' +
            scope +
            '\nArithmetic consistency is not evidence of electrical safety, efficiency, thermal performance, EMC, grid compliance or hardware qualification.\n',
        ),
      ],
    },
  ];
}

export function referenceGraph(analysis: ReferenceAnalysis) {
  const depths = new Map(analysis.blocks.map((block) => [block.id, 0]));
  for (let pass = 0; pass < analysis.blocks.length; pass++) {
    let changed = false;
    for (const link of analysis.connections) {
      const next = Math.min((depths.get(link.from) ?? 0) + 1, analysis.blocks.length - 1);
      if (next > (depths.get(link.to) ?? 0)) {
        depths.set(link.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const levels = [...new Set(depths.values())].sort((a, b) => a - b);
  const positions = analysis.blocks.map((block) => {
    const level = depths.get(block.id) ?? 0;
    const peers = analysis.blocks.filter((item) => depths.get(item.id) === level);
    const index = peers.indexOf(block);
    return { block, x: levels.indexOf(level) * 224 + 24, y: index * 168 + 28 };
  });
  return {
    positions,
    width: Math.max(960, levels.length * 224 + 30),
    height: Math.max(228, ...positions.map((position) => position.y + 152)),
  };
}

/** Native SVG export of this documented functional model, never a pin-level circuit claim. */
export function referenceSystemSvg(analysis: ReferenceAnalysis) {
  const graph = referenceGraph(analysis);
  const xml = (text: string) =>
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  const lines = (value: string) => {
    const rows: string[] = [];
    for (const word of value.split(' ')) {
      const last = rows.length - 1;
      if (last < 0 || rows[last].length + word.length > 23) rows.push(word);
      else rows[last] += ' ' + word;
    }
    return rows;
  };
  const positions = new Map(graph.positions.map((item) => [item.block.id, item]));
  const paths = analysis.connections.map((link) => {
    const from = positions.get(link.from)!;
    const to = positions.get(link.to)!;
    const x1 = from.x + 190;
    const x2 = to.x - 3;
    const y1 = from.y + 109;
    const y2 = to.y + 109;
    return `<path d="M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}" fill="none" stroke="#72859c" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#arrow)"/>`;
  });
  const nodes = graph.positions.map(({ block, x, y }) => {
    const title = lines(block.title)
      .map((line, index) => `<tspan x="${x + 14}" dy="${index ? 18 : 0}">${xml(line)}</tspan>`)
      .join('');
    return `<g><rect x="${x}" y="${y + 45}" width="190" height="130" rx="9" fill="${block.provenance === 'candidate' ? '#fffaf0' : '#fff'}" stroke="${block.provenance === 'candidate' ? '#987842' : '#457a7b'}"${block.provenance === 'candidate' ? ' stroke-dasharray="5 3"' : ''}/><text x="${x + 14}" y="${y + 72}" font-size="13" font-weight="600" fill="#17243a">${title}</text><text x="${x + 14}" y="${y + 134}" font-size="11" fill="#526176">${block.provenance === 'candidate' ? 'Candidate grouping' : 'Documented function'}</text><text x="${x + 14}" y="${y + 155}" font-size="10" fill="#526176">Source pages ${xml(block.source_pages.join(', '))}</text></g>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${graph.width}" height="${graph.height + 100}" viewBox="0 0 ${graph.width} ${graph.height + 100}" role="img" aria-labelledby="title desc"><title id="title">NEO X2-WiFi functional architecture</title><desc id="desc">Source-backed system study. Dashed relationships are candidate functional connections. Native circuit, PCB and internal quantities are unavailable.</desc><rect width="100%" height="100%" fill="#f5f8fb"/><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L7,4 L0,8" fill="#72859c"/></marker></defs><g font-family="Arial,sans-serif"><text x="24" y="26" font-size="15" font-weight="600" fill="#17243a">NEO X2-WiFi · source-backed functional architecture</text>${paths.join('')}${nodes.join('')}<text x="24" y="${graph.height + 78}" font-size="10" fill="#526176">Source PDF SHA-256 ${xml(analysis.source.sha256)} · native engineering approval pending</text></g></svg>\n`;
}
