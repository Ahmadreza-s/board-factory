import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProject, projectFile, sampleProject } from '../src/lib/project';
import { exampleProject } from '../src/lib/project-catalog';
import { EXAMPLE_CATALOGS } from '../src/lib/learning/examples';
import { thermalBudget, toleranceStudy } from '../src/lib/analysis/variation';
import { keyProfile, irFrame, remoteFirmware } from '../src/lib/remote/transmitter';
import { remoteCoreFiles, remoteFirmwareFiles } from '../src/lib/remote/files';
import { stockHex, stockSource } from '../src/lib/remote/stock-image';
import { circuitBoardInfo, circuitBoardFiles } from '../src/lib/cad/circuit-pcb';
import { trackKey } from '../src/lib/cad/trace-edits';
import { paths } from '../src/lib/navigation';

test('all four source catalogs create editable and routable examples, including all three remote keys', () => {
  for (const e of EXAMPLE_CATALOGS) {
    const p = exampleProject(e.id),
      restored = normalizeProject(JSON.parse(projectFile(p)).project);
    assert.equal(restored.exampleId, e.id);
    assert.equal(restored.circuit.output, p.circuit.output);
    assert(circuitBoardInfo(p.circuit).ok, e.title);
  }
  assert.deepEqual(
    Object.values(paths).sort(),
    [
      '/',
      '/build-guide/',
      '/circuit-lab/',
      '/design-intelligence/',
      '/fabrication/',
      '/mechanics/',
      '/simulation/',
    ].sort(),
  );
});
test('remote firmware stock image matches generated source, revised resistor mapping and command bytes require a matching build', () => {
  const p = exampleProject('tv-remote'),
    files = remoteFirmwareFiles(p),
    h = remoteCoreFiles(p);
  assert.equal(files['firmware/remote.hex'], stockHex);
  assert.equal(remoteFirmware(p), stockSource);
  assert(!Object.keys(h).some((k) => k.endsWith('.hex') || k.includes('firmware/')));
  assert(h['REMOTE-ASSEMBLY.md'].includes('680 Ω'));
  assert.deepEqual(
    keyProfile(p).keys.map((x) => x.adc),
    [93, 327, 614],
  );
  const frame = irFrame(67, 169);
  assert.deepEqual(frame.bytes, [67, 188, 169, 86]);
  assert.equal(frame.pulses.length, 67);
  assert.equal(frame.pulses[0].us, 9000);
  p.remote!.commands[0] = 11;
  assert.equal(remoteFirmwareFiles(p)['firmware/remote.hex'], undefined);
  p.circuit.parts.find((x) => x.id === 'R2')!.value = 2200;
  assert.equal(keyProfile(p).keys[0].adc, 184);
  p.circuit.parts.find((x) => x.id === 'R2')!.value = 4700;
  assert.throws(() => remoteFirmware(p), /overlap/);
});
test('thermal analysis and tolerance distribution reflect the active setup', () => {
  const t = thermalBudget(2500, {});
  assert(Math.abs(t.lossW - 90.673575) < 0.00002);
  assert(Math.abs(t.baseC - 80.8031) < 0.001);
  assert(thermalBudget(2500, { efficiencyPct: 92 }).marginC < t.marginC);
  const p = exampleProject('reference-divider');
  const fixed = toleranceStudy(p.circuit, { resistorPct: 0 });
  assert.equal(fixed.dc.low, fixed.dc.high);
  assert(Math.abs(fixed.dc.low - 2.5) < 1e-9);
  const wide = toleranceStudy(p.circuit, { resistorPct: 5 });
  assert(wide.dc.low < 2.5 && wide.dc.high > 2.5);
  assert.deepEqual(toleranceStudy(p.circuit, { resistorPct: 5 }), wide);
});
test('a validated individual copper edit persists in the native board and Gerber artwork', () => {
  const p = sampleProject(),
    base = circuitBoardInfo(p.circuit);
  assert(base.ok);
  const t = base.layout.tracks.find(
    (t) =>
      t.side === 'F' &&
      Math.hypot(t.points[0][0] - t.points[1][0], t.points[0][1] - t.points[1][1]) > 5,
  )!;
  const id = trackKey(t);
  p.circuit.traceEdits = { [id]: { width: 0.31, offset: 0.1 } };
  const edited = circuitBoardInfo(p.circuit);
  assert(edited.ok, edited.reason);
  assert(edited.layout.tracks.length > base.layout.tracks.length);
  const f = circuitBoardFiles(p.circuit);
  assert(
    Object.entries(f).some(([name, data]) => name.endsWith('.gtl') && data.includes('C,0.31*')),
  );
  assert(
    Object.entries(f).some(
      ([name, data]) => name.endsWith('.kicad_pcb') && data.includes('(width 0.31)'),
    ),
  );
  const round = normalizeProject(JSON.parse(projectFile(p)).project);
  assert.deepEqual(round.circuit.traceEdits, p.circuit.traceEdits);
  const invalid = { ...p.circuit, traceEdits: { [id]: { width: 0.31, offset: 15 } } };
  const outcome = circuitBoardInfo(invalid);
  assert(!outcome.ok);
  assert(!circuitBoardInfo({ ...p.circuit, traceEdits: { [id]: { width: -1, offset: 0 } } }).ok);
});

test('mechanical files use the actual PCB hole pattern for single-board and dual-board prototypes', async () => {
  const { mountingPlan } = await import('../src/lib/mounting');
  const { mechFiles } = await import('../src/lib/package');
  const r = exampleProject('tv-remote'),
    plan = mountingPlan(r);
  assert.equal(plan.problem, '');
  assert.equal(plan.posts.length, 8);
  assert.equal(plan.boards.length, 2);
  const release = mechFiles(r),
    params = JSON.parse(String(release['mechanical/parameters.json']));
  assert.deepEqual(params.pcb.posts, plan.posts);
  assert.equal(JSON.parse(String(release['mechanical/board-mounts.json'])).name, 'ACQ4 + Keypad');
  const p = exampleProject('reference-divider'),
    signal = circuitBoardInfo(p.circuit);
  assert(signal.ok);
  const mounting = mountingPlan(p);
  assert.equal(mounting.problem, '');
  assert.equal(mounting.posts[0].x, signal.layout.holes[0].at[0] - signal.width / 2);
  r.mechanical.depth = 75;
  r.mechanical.width = 100;
  assert(mountingPlan(r).problem);
  assert.throws(() => mechFiles(r));
});
