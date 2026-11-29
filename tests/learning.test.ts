import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleProject, type Project } from '../src/lib/project';
import { projectContext, suggestedNominal } from '../src/lib/learning/context';
import {
  createExampleAnalysis,
  EXAMPLE_CATALOGS,
  remoteCircuitForKey,
  remoteKeys,
  remoteProfile,
} from '../src/lib/learning/examples';
import {
  CSV_COLUMNS,
  datasetId,
  datasetJson,
  emptyBoard,
  FEATURE_COUNT,
  importMeasurementCsv,
  mergeMeasurements,
  parseDataset,
  predict,
  readMeasurement,
  syntheticMeasurements,
  TARGETS,
  trainFeedback,
  type Measurement,
  type Target,
} from '../src/lib/learning/feedback';
import {
  ANALYSIS_SKILLS,
  NEO_VERIFICATION_PLAN,
  skillMarkdown,
  verificationMarkdown,
} from '../src/lib/learning/skills';
import { learningFiles } from '../src/lib/learning/evidence-export';
import { reviewBoard } from '../src/lib/learning/review';
import { proposeRcRevision, rcTopology, revisionPatch } from '../src/lib/learning/rc-revision';
import { circuitBoardFiles, circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { simulateCircuit } from '../src/lib/labs/circuit-lab';

function filterProject(id = 'source'): Project {
  const p = sampleProject();
  p.kind = 'generic';
  p.id = id;
  p.title = 'First-order filter';
  return p;
}
function syntheticBenchRows(p: Project): Measurement[] {
  const board = projectContext(p, 'cutoff');
  // Numeric fixtures exercise the measured-only data path; none ship as user observations.
  return Array.from({ length: 32 }, (_, i) => {
    const unit = 1 + Math.floor(i / 4),
      run = i % 4,
      nominal = [1100, 1450, 1800, 2200][run],
      ambient = 22 + (i % 6);
    return readMeasurement({
      id: 'row-' + i,
      project: p.id,
      target: 'cutoff',
      unitId: 'unit-' + unit,
      revision: 'Rev A',
      provenance: 'measured',
      instrument: 'test fixture ' + i,
      timestamp: '2026-05-01T00:00:00Z',
      condition: 0.8 + 0.1 * run,
      ambient,
      nominal,
      measured: nominal * 1.045 + 1.2 * (ambient - 24) + 0.03 * Math.sin(i),
      board,
    });
  });
}
test('each sample catalog produces its own simulated and routed circuit and matching design evidence', () => {
  for (const e of EXAMPLE_CATALOGS) {
    const { catalog, analysis, seed } = createExampleAnalysis(e.id);
    assert.ok(seed);
    assert.equal(catalog.pages.length, 1);
    assert.equal(analysis.title, e.title);
    assert.ok(catalog.pages[0].text.includes(seed.evidence!));
    assert.equal(circuitBoardInfo(seed.circuit).ok, true, e.id);
    assert.ok(Object.keys(circuitBoardFiles(seed.circuit)).some((f) => f.endsWith('.kicad_pcb')));
    assert.equal(simulateCircuit(seed.circuit).error, '');
  }
  const divider = createExampleAnalysis('reference-divider').seed!.circuit;
  assert.equal(simulateCircuit(divider).dc?.[divider.output], 2.5);
  assert.throws(() => createExampleAnalysis('unlisted'));
});
test('remote ADC solves four independent physical switch states and stable component references', () => {
  for (const key of [null, ...remoteKeys]) {
    const c = remoteCircuitForKey(key?.id ?? null);
    const result = simulateCircuit(c);
    assert.deepEqual(result.dcError, '');
    assert.equal(Math.round(((result.dc?.adc_key || 0) * 1023) / 3.3), key?.adc ?? 1023);
    assert.equal(c.parts.filter((x) => x.type === 'S' && x.value === 1).length, key ? 1 : 0);
  }
  assert.deepEqual(
    remoteKeys.map((k) => [k.resistor, k.ohms]),
    [
      ['R2', 1000],
      ['R3', 4700],
      ['R4', 15000],
    ],
  );
  assert.equal(remoteProfile.emitterResistorOhm, 680);
});
test('deterministic grouped holdout compares actual engineering targets with a train-only validator', () => {
  const p = filterProject(),
    rows = syntheticBenchRows(p),
    e = trainFeedback(rows);
  assert.equal(e.points.length, e.nTest);
  assert.equal(e.nTrain + e.nTest, 32);
  assert.ok(e.nTest >= 2 && e.testUnits.length >= 2);
  assert.ok(e.beatsBaseline);
  assert.ok(e.modelMae < 0.06 * e.baselineMae);
  assert.equal(e.trained.coefficients.length, FEATURE_COUNT);
  assert.ok(e.trainUnits.every((g) => !e.testUnits.includes(g)));
  assert.deepEqual(trainFeedback([...rows].reverse()), e);
  const modified = rows.map((r) =>
    e.testUnits.includes(r.unitId) ? { ...r, measured: r.measured + 600 } : r,
  );
  const e2 = trainFeedback(modified);
  assert.deepEqual(
    e2.points.map((p) => p.predicted),
    e.points.map((p) => p.predicted),
  );
  assert.ok(e2.modelMae > 500);
  assert.notEqual(e2.trained.intercept, e.trained.intercept);
  const id = rows[0].unitId.toUpperCase();
  const variants = trainFeedback([{ ...rows[0], id: 'new-experiment', unitId: id }, ...rows]);
  assert.equal(variants.trained.units, 8);
  const original = rows[0],
    estimate = predict(e.trained, original);
  assert.ok(Math.abs(estimate.value - original.measured) < 4);
  assert.equal(estimate.outOfDomain.length, 0);
  assert.ok(
    predict(e.trained, { ...original, ambient: 80 }).outOfDomain.includes('Ambient temperature'),
  );
  const exact = trainFeedback(rows.map((r) => ({ ...r, measured: r.nominal })));
  assert.equal(exact.baselineMae, 0);
  assert.equal(exact.beatsBaseline, false);
});
test('training rejects mixed projects, targets, duplicate IDs, incompatible data and inadequate groups', () => {
  const rows = syntheticBenchRows(filterProject());
  assert.throws(() => trainFeedback([]), /distinct/);
  assert.throws(() => trainFeedback(rows.slice(0, 5)), /distinct/);
  assert.throws(
    () => trainFeedback(rows.map((r, i) => (i ? { ...r, project: 'other' } : r))),
    /one project/,
  );
  assert.throws(() => trainFeedback([rows[0], ...rows]), /unique/);
  assert.throws(
    () => trainFeedback(rows.map((r, i) => (i ? r : { ...r, provenance: 'synthetic' }))),
    /provenance/,
  );
  assert.throws(() => readMeasurement({ ...rows[0], measured: NaN }));
  assert.throws(() => readMeasurement({ ...rows[0], board: { ...emptyBoard, viaCount: -1 } }));
  assert.throws(() => readMeasurement({ ...rows[0], instrument: '' }));
  for (const t of Object.keys(TARGETS) as Target[]) {
    const demo = syntheticMeasurements('demo', t, emptyBoard);
    assert.ok(demo.every((r) => r.provenance === 'synthetic'));
    const e = trainFeedback(demo);
    assert.ok(Number.isFinite(e.modelMae) && e.modelMae < e.baselineMae);
  }
});
test('structured and quoted CSV round-trip preserves units, board features, references and idempotent imports', () => {
  const p = filterProject(),
    rows = syntheticBenchRows(p),
    e = trainFeedback(rows);
  assert.deepEqual(parseDataset(JSON.parse(datasetJson(rows, e))), rows);
  assert.equal(datasetId(rows), e.trained.dataId);
  const csv = CSV_COLUMNS.join(',') + '\r\nA1,R2,1600,1672,1,25,"Meter 42, cal ""A"""\r\n';
  const read = () => importMeasurementCsv(csv, p.id, 'cutoff', projectContext(p, 'cutoff')),
    first = read(),
    again = read();
  assert.equal(first[0].instrument, 'Meter 42, cal "A"');
  assert.equal(mergeMeasurements(first, again).length, 1);
  assert.equal(first[0].board.family, 'single-pole-rc');
  assert.throws(
    () => importMeasurementCsv(csv + 'broken\r\n', p.id, 'cutoff', emptyBoard),
    /column count/,
  );
  assert.throws(() => importMeasurementCsv('x\n1', p.id, 'cutoff', emptyBoard), /header/);
  assert.throws(() => importMeasurementCsv(csv + '"broken', p.id, 'cutoff', emptyBoard), /quote/);
  assert.throws(
    () =>
      parseDataset({ format: 'board-factory-feedback', version: 1, records: [rows[0], rows[0]] }),
    /Duplicate/,
  );
});
test('validated hardware model previews and applies a standard capacitor on a compatible new design', () => {
  const p = filterProject(),
    dest = filterProject('future'),
    rows = syntheticBenchRows(p),
    e = trainFeedback(rows),
    b = projectContext(dest, 'cutoff');
  const result = proposeRcRevision(dest, b, rows, e, 1400, 1, 25);
  assert.ok(result.option, result.reason);
  assert.ok(Math.abs(result.option.predictedHz - 1400) < Math.abs(result.option.currentHz - 1400));
  assert.ok(result.option.improvementHz > e.modelMae);
  assert.equal(result.option.ref, 'C1');
  assert.equal(result.option.newF, 120e-9);
  const change = revisionPatch(dest, result.option);
  assert.equal(rcTopology(change.circuit)?.cap.value, 120e-9);
  assert.ok(circuitBoardInfo(change.circuit).ok);
  assert.match(change.notes, /first article/);
  assert.equal(rcTopology(dest.circuit)?.cap.value, 100e-9);
  assert.throws(
    () => revisionPatch({ ...dest, circuit: change.circuit }, result.option!),
    /changed/,
  );
  assert.match(proposeRcRevision(dest, b, rows, e, 1400, 1, 60).reason, /exceeds/);
  assert.match(
    proposeRcRevision(dest, { ...b, family: undefined }, rows, e, 1400, 1, 25).reason,
    /single-source/,
  );
  const wrong = rows.map((r) => ({ ...r, board: { ...r.board, resistanceOhm: 4700 } }));
  assert.equal(
    proposeRcRevision(dest, b, wrong, trainFeedback(wrong), 1400, 1, 25).option,
    undefined,
  );
  const exact = rows.map((r) => ({ ...r, measured: r.nominal }));
  assert.equal(
    proposeRcRevision(dest, b, exact, trainFeedback(exact), 1400, 1, 25).option,
    undefined,
  );
  const synth = syntheticMeasurements(p.id, 'cutoff', b);
  assert.equal(
    proposeRcRevision(dest, b, synth, trainFeedback(synth), 1400, 1, 25).option,
    undefined,
  );
  const remote = { ...p, circuit: remoteCircuitForKey('power') };
  assert.equal(rcTopology(remote.circuit), null);
  assert.equal(proposeRcRevision(remote, b, rows, e, 1400, 1, 25).option, undefined);
});
test('board analysis, physical prototype stages and exact reproducible downloadable skill files', () => {
  const p = sampleProject(),
    f = reviewBoard(p);
  assert.equal(f.length, 6);
  assert.equal(f.find((r) => r.skill === 'grid-protection-evidence')?.status, 'Open');
  assert.equal(projectContext(p, 'efficiency').componentCount, 0);
  assert.ok(projectContext(p, 'cutoff').areaCm2 > 0);
  assert.ok(suggestedNominal(p, 'cutoff') > 1591 && suggestedNominal(p, 'cutoff') < 1592);
  for (const s of ANALYSIS_SKILLS)
    assert.equal(
      readFileSync(
        new URL('../public/analysis-skills/' + s.id + '/SKILL.md', import.meta.url),
        'utf8',
      ),
      skillMarkdown(s),
    );
  assert.equal(
    readFileSync(new URL('../public/analysis-skills/neo-verification.md', import.meta.url), 'utf8'),
    verificationMarkdown(),
  );
  assert.equal(new Set(NEO_VERIFICATION_PLAN.map((s) => s.id)).size, 8);
  const files = learningFiles(p);
  assert.equal(Object.keys(files).length, 9);
  assert.equal(JSON.parse(files['verification/neo-test-plan.json']).length, 8);
  assert.equal(JSON.parse(files['verification/board-analysis.json']).findings.length, 6);
  assert.equal(Object.keys(learningFiles(filterProject())).length, 4);
});
