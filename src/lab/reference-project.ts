import type { Project } from './contracts.generated';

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
