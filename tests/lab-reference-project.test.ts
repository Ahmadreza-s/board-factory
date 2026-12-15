import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import analysisData from '../engineering/projects/neo-x2-wifi.analysis.json';
import importData from '../engineering/projects/neo-x2-wifi.import.json';
import type { Project } from '../src/lab/contracts.generated';
import {
  isReferenceProject,
  referenceGraph,
  referenceMarkdown,
  referenceReport,
  referenceSourceBinding,
  referenceValue,
  sourceUrl,
  type ReferenceAnalysis,
} from '../src/lab/reference-project';

const analysis = analysisData as ReferenceAnalysis;
function project(): Project {
  return {
    id: 'reference-project-test',
    title: importData.title,
    version: 1,
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    state: 'unsupported',
    latest_run_id: null,
    request: structuredClone(importData.request),
    assessment: {
      status: 'unsupported',
      request_hash: '0'.repeat(64),
      spec: null,
      design: null,
      facts: [],
      questions: [],
      unsupported: ['Mains-connected microinverter reference study'],
      decisions: [],
    },
    plan: null,
    runs: [],
  };
}

test('only the exact source-document identity selects the reference workspace', () => {
  assert.equal(isReferenceProject(project().request.documents), true);
  assert.equal(isReferenceProject(undefined), false);
  assert.equal(isReferenceProject(null), false);
  assert.equal(isReferenceProject([{ id: 'neo-x2-wifi-source-copy' }]), false);
  assert.equal(isReferenceProject([{ id: 'NEO-X2-WIFI-SOURCE' }]), false);
});

test('the actual imported source is bound to the reviewed excerpt and PDF metadata', () => {
  const saved = project();
  assert.deepEqual(referenceSourceBinding(saved, analysis), {
    matches: true,
    reason: 'Saved excerpt matches the reviewed source.',
  });
  assert.equal(
    createHash('sha256').update(analysis.source.extracted_text).digest('hex'),
    analysis.source.text_sha256,
  );
  assert.equal(analysis.source.page_count, 2);
  assert.match(analysis.source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(analysis.classification.includes('solar microinverter'), true);
  assert.equal(
    analysis.facts.every((fact) => fact.evidence === 'source_claim'),
    true,
  );
});

test('modified excerpts, execution states and fabricated pinouts cannot become reviewed analysis', () => {
  const changed = project();
  changed.request.documents![0].text += '\nChanged limit';
  assert.equal(referenceSourceBinding(changed, analysis).matches, false);
  assert.throws(() => referenceReport(changed, analysis), /differs from the reviewed analysis/);
  const executed = project();
  executed.runs = [{}] as Project['runs'];
  assert.equal(referenceSourceBinding(executed, analysis).matches, false);
  const generated = project();
  generated.assessment!.status = 'ready';
  assert.equal(referenceSourceBinding(generated, analysis).matches, false);
  const invented = structuredClone(analysis);
  invented.interfaces[0].pins = [{ number: 1, signal: 'invented' }];
  assert.equal(referenceSourceBinding(project(), invented).matches, false);
});

test('out-of-document pages and unbound system links are rejected', () => {
  const outsidePage = structuredClone(analysis);
  outsidePage.facts[0].page = 3;
  assert.equal(referenceSourceBinding(project(), outsidePage).matches, false);
  const unboundLink = structuredClone(analysis);
  unboundLink.connections[0].to = 'unreviewed-stage';
  assert.equal(referenceSourceBinding(project(), unboundLink).matches, false);
});

test('all five model-specific columns remain distinct and source-cited', () => {
  assert.deepEqual(
    analysis.variants.map((variant) => variant.ac_nominal_power_w),
    [1600, 1800, 2000, 2250, 2500],
  );
  assert.equal(new Set(analysis.variants.map((variant) => variant.model)).size, 5);
  assert.equal(
    analysis.variants.every((variant) => variant.page === 2),
    true,
  );
  const model2000 = analysis.variants.find((variant) => variant.model === 'NEO 2000M-X2')!;
  assert.deepEqual(model2000.nominal_ac_current_a, { '220V': 9.09, '230V': 8.7, '240V': 8.33 });
  assert.equal(model2000.maximum_output_current_a, 9.09);
});

test('ambiguous printed rows and unknown quantities are preserved without numerical invention', () => {
  const strings = analysis.facts.find((fact) => fact.id === 'strings-per-mppt')!;
  assert.equal(referenceValue(strings.value, strings.unit), '1/1');
  assert.match(strings.notes, /Ambiguous/);
  assert.equal(analysis.facts.find((fact) => fact.id === 'topology')!.value, 'Transformer');
  assert.equal(analysis.facts.find((fact) => fact.id === 'efficiency')!.value, '96.5');
  assert.equal(
    analysis.blocks.every((block) => block.quantity === null),
    true,
  );
  assert.equal(referenceValue(null), 'Not specified');
  const inventedQuantity = structuredClone(analysis);
  inventedQuantity.blocks[0].quantity = 4;
  assert.equal(referenceSourceBinding(project(), inventedQuantity).matches, false);
});

test('JSON and Markdown exports are source-bound analysis without raw PDF or extracted text', () => {
  const report = referenceReport(project(), analysis);
  assert.equal(report.kind, 'source_backed_reference_analysis');
  assert.equal('extracted_text' in report.source, false);
  assert.equal(report.source.sha256, analysis.source.sha256);
  assert.equal(report.status.native_design, 'not_available');
  assert.equal(report.status.bom, 'not_available');
  assert.equal(report.status.physical_validation, 'not_performed');
  assert.equal(report.status.engineering_approved, false);
  assert.equal(report.status.manufacturing_ready, false);
  assert.equal('artifacts' in report, false);
  assert.equal('download_path' in report, false);
  const markdown = referenceMarkdown(project(), analysis);
  assert.match(markdown, /PV strings per MPP tracker: 1\/1 \(source claim, page 2\)/);
  assert.equal(markdown.includes(analysis.source.sha256), true);
  assert.equal(markdown.includes(analysis.source.extracted_text), false);
  assert.match(
    markdown,
    /Internal resistor, capacitor, semiconductor and material counts are not supplied/,
  );
});

test('system-study positions cover real analysis blocks with bounded nonoverlapping cards', () => {
  const graph = referenceGraph(analysis);
  assert.deepEqual(
    new Set(graph.positions.map(({ block }) => block.id)),
    new Set(analysis.blocks.map((block) => block.id)),
  );
  for (const [index, position] of graph.positions.entries()) {
    assert(Number.isFinite(position.x) && Number.isFinite(position.y));
    assert(position.x >= 0 && position.y >= 0);
    assert(position.x + 190 <= graph.width && position.y + 130 <= graph.height);
    for (const other of graph.positions.slice(index + 1))
      assert(Math.abs(position.x - other.x) >= 190 || Math.abs(position.y - other.y) >= 130);
  }
  assert.equal(
    analysis.connections.every((connection) => connection.status === 'candidate'),
    true,
  );
});

test('manufacturer links require HTTPS and cannot embed credentials or executable schemes', () => {
  assert.equal(sourceUrl('javascript:alert(1)'), null);
  assert.equal(sourceUrl('https://operator:secret@example.com/source'), null);
  assert.equal(sourceUrl('http://example.com/source'), null);
  assert.equal(sourceUrl(analysis.source.product_url), analysis.source.product_url);
});
