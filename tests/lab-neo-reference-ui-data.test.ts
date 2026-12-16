import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project } from '../src/lab/contracts.generated';
import { buildNeoReferenceZip } from '../src/lab/neo-reference-zip';
import {
  NEO_REFERENCE_DOCUMENT_ID,
  canonicalNeoJson,
  checkedNeoArtifactBytes,
  checkNeoAssemblyBinding,
  checkNeoProject,
  checkNeoDownloadReceipt,
  consentNeoReference,
  loadNeoReference,
  loadNeoSchematicRegions,
  neoCrc32,
  neoSha256,
  neoSolverTraceArtifacts,
  parseNeoManifest,
  parseNeoSummary,
  safeNeoPath,
  verifiedNeoRole,
  verifiedNeoArtifactDownload,
  verifyNeoArtifacts,
  type NeoReferenceManifest,
} from '../src/lab/neo-reference-data';

const encoder = new TextEncoder();
const fixtureSeeds = new Map<
  string,
  { manifest: NeoReferenceManifest; files: Record<string, string> }
>();
async function fixture(variant = 'valid') {
  if (!fixtureSeeds.has(variant)) {
    const python = `import importlib.util,json,base64,tempfile,sys,gzip
from pathlib import Path
root=Path.cwd()
spec=importlib.util.spec_from_file_location('fixture',root/'tests/test_assemble_neo_reference.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
with tempfile.TemporaryDirectory() as folder:
 source=Path(folder);module.project_fixture(source)
 if sys.argv[1]=='large-manifest':
  for i in range(600):module.write(source,f'cad/unit/lib/native-controlled-reference-package-{i:04d}-'+('x'*145)+'.step',b'Synthetic native asset protocol fixture, not an actual STEP result.')
 module.write(source,'simulation/cases/unit/solver.tsv.gz',gzip.compress(b'time_s\\tvoltage_v\\n0\\t0\\n1\\t1\\n',mtime=0))
 schematic=module.write(source,'cad/unit/unit.kicad_sch',b'(kicad_sch (property "Reference" "U1") (property "Reference" "R1") (property "Reference" "T1"))'+(b'(property "Reference" "Q1")' if sys.argv[1]=='changed-native' else b''))
 cad=json.loads((source/'cad/manifest.json').read_text());board=cad['boards'][0]
 pcb=board['artifacts'][0].copy()
 pcb=module.write(source,'cad/unit/unit.kicad_pcb',(source/'cad/unit/unit.kicad_pcb').read_bytes())
 preview=board['artifacts'][0]
 index={'schema_version':1,'board_id':'unit','design_revision':'native-unit-v1','preview_sha256':preview['sha256'],'schematic_sha256':schematic['sha256'],'paper':'A2','view_box':[0,0,100,50],'default_region_id':'controller','regions':[{'id':'controller','title':'Synthetic source controller','bounds':[1,1,30,30],'references':['U1']}],'basis':'Synthetic native-source protocol fixture; no tool execution or physical qualification.'}
 mode=sys.argv[1]
 if mode=='bad-bounds':index['regions'][0]['bounds']=[99,1,30,30]
 if mode=='bad-reference':index['regions'][0]['references']=['U999']
 if mode=='bad-default':index['default_region_id']='unindexed'
 if mode=='bad-viewbox':index['view_box']=[0,0,200,50]
 if mode=='bad-source':index['schematic_sha256']='f'*64
 if mode=='duplicate-region':index['regions'].append(index['regions'][0].copy())
 regions=module.write(source,'cad/unit/preview/schematic-regions.json',index)
 board['artifacts'] += [{**schematic,'board_id':'unit','artifact_role':'native-schematic','media_type':'application/x-kicad-schematic'},{**pcb,'board_id':'unit','artifact_role':'native-pcb','media_type':'application/x-kicad-pcb'},{**regions,'board_id':'unit','artifact_role':'schematic-regions','media_type':'application/json'}]
 module.write(source,'cad/manifest.json',cad)
 manifest,private,public=module.release.assemble_files(source,module.PDF_SHA)
 print(json.dumps({'manifest':manifest,'files':{path:base64.b64encode(payload).decode()for path,payload in public.items()}}))
`;
    const result = spawnSync('python3', ['-c', python, variant], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    fixtureSeeds.set(variant, JSON.parse(result.stdout));
  }
  const seed = fixtureSeeds.get(variant)!;
  const data = new Map(
    Object.entries(seed.files).map(([path, value]) => [
      path,
      new Uint8Array(Buffer.from(value, 'base64')),
    ]),
  );
  const request: typeof fetch = async (input) => {
    const path = String(input).split('/lab/neo-reference/')[1];
    const bytes = data.get(path);
    return bytes
      ? new Response(new Uint8Array(bytes).buffer, {
          status: 200,
          headers: { 'content-length': String(bytes.length) },
        })
      : new Response('missing', { status: 404 });
  };
  const project = {
    id: 'neo-reference-ui-test',
    title: 'Isolated protocol fixture',
    version: 1,
    kind: 'reference_design',
    runs: [],
    request: {
      prompt: 'Unit fixture only',
      answers: {},
      documents: [
        {
          id: NEO_REFERENCE_DOCUMENT_ID,
          title: 'Independent test basis',
          text: seed.manifest.source_basis.text,
        },
      ],
    },
  } as unknown as Project;
  const release = await loadNeoReference(undefined, request);
  return { project, release, data, request };
}

test('fixed reference paths reject traversal, external URLs, encoded and private route tricks', () => {
  for (const path of [
    '../secret',
    '/absolute',
    'a//b',
    'a/./b',
    'https://example.com/a',
    'a%2fb',
    'a?x=1',
    'a#b',
    'a\\b',
    'a/,/../secret',
    'a/%2Cnative.step',
    'a/model,part.step?download=1',
    'a/model,part.step#fragment',
  ])
    assert.equal(safeNeoPath(path), false, path);
  assert.equal(safeNeoPath('cad/controller/preview/schematic.svg'), true);
  assert.equal(
    safeNeoPath(
      'cad/grid-inverter/lib/models/2684469b03d2-TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step',
    ),
    true,
  );
});

test('actual fetched manifest sidecar, indexed summary and saved basis are checked together', async () => {
  const f = await fixture();
  const loaded = await loadNeoReference(undefined, f.request);
  assert.equal(loaded.manifest_sha256, f.release.manifest_sha256);
  assert.equal(loaded.summary.boards[0].component_count, 3);
  assert.equal(loaded.manifest.engineering_approved, false);
  assert.equal(
    (await checkNeoProject(f.project, loaded)).basis_sha256,
    loaded.manifest.source_basis.text_sha256,
  );
  const changed = structuredClone(f.project);
  changed.request.documents![0].text += 'Changed basis';
  await assert.rejects(checkNeoProject(changed, loaded), /differs/);
  const oldStudy = structuredClone(f.project);
  Object.assign(oldStudy, { kind: 'source_study' });
  await assert.rejects(checkNeoProject(oldStudy, loaded), /not the independent reference/);
});

test('qualification claims, unindexed role bytes and public native containers fail closed', async () => {
  const f = await fixture();
  const approved = structuredClone(f.release.manifest);
  Object.assign(approved, { engineering_approved: true });
  assert.throws(() => parseNeoManifest(approved), /cannot claim/);
  const physical = structuredClone(f.release.manifest);
  Object.assign(physical, { physical_testing: 'passed' });
  assert.throws(() => parseNeoManifest(physical), /cannot claim/);
  const wrong = structuredClone(f.release.manifest);
  wrong.roles[0].files[0].sha256 = 'f'.repeat(64);
  assert.throws(() => parseNeoManifest(wrong), /not bound/);
  for (const path of ['public/source.zip', 'public/editable.FCStd']) {
    const container = structuredClone(f.release.manifest);
    container.artifacts[0].path = path;
    assert.throws(() => parseNeoManifest(container), /Private native containers/);
  }
  const duplicate = structuredClone(f.release.manifest);
  duplicate.artifacts[1].path = duplicate.artifacts[0].path.toUpperCase();
  assert.throws(() => parseNeoManifest(duplicate), /unique/);
});

test('native artifact bytes reject changed lengths, SHA256 and CRC32 independently', async () => {
  const f = await fixture();
  const a = f.release.manifest.artifacts[1];
  const bytes = f.data.get(a.path)!;
  await checkedNeoArtifactBytes(a, bytes);
  await assert.rejects(checkedNeoArtifactBytes(a, bytes.slice(1)), /length/);
  const altered = new Uint8Array(bytes);
  altered[0] ^= 1;
  await assert.rejects(checkedNeoArtifactBytes(a, altered), /SHA-256/);
  await assert.rejects(checkedNeoArtifactBytes({ ...a, crc32: '00000000' }, bytes), /CRC32/);
  assert.equal(neoCrc32(encoder.encode('123456789')), 'cbf43926');
});

test('hashing respects a private subview, snapshots before yielding and rejects shared mutable buffers', async () => {
  const backing = encoder.encode('prefixabcsuffix');
  const subview = backing.subarray(6, 9);
  const pending = neoSha256(subview);
  subview[0] = 120;
  assert.equal(await pending, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(await neoSha256(backing), await neoSha256(subview));
  await assert.rejects(
    neoSha256(new Uint8Array(new SharedArrayBuffer(8))),
    /non-shared ArrayBuffer/,
  );
});

test('sidecar drift, oversized manifest streams and indexed summary drift cannot render', async () => {
  const f = await fixture();
  f.data.set('manifest.sha256', encoder.encode('0'.repeat(64)));
  await assert.rejects(loadNeoReference(undefined, f.request), /manifest SHA-256/);
  const g = await fixture();
  const summary = g.data.get(
    g.release.manifest.artifacts.find((item) => item.id === 'ui-summary')!.path,
  )!;
  const changed = new Uint8Array(summary);
  changed[10] ^= 1;
  g.data.set(g.release.manifest.artifacts.find((item) => item.id === 'ui-summary')!.path, changed);
  await assert.rejects(loadNeoReference(undefined, g.request), /artifact SHA-256/);
  const huge: typeof fetch = async (input, init) =>
    String(input).endsWith('manifest.json')
      ? new Response(new Uint8Array(1024 * 1024 + 1).buffer, { status: 200 })
      : f.request(input, init);
  await assert.rejects(loadNeoReference(undefined, huge), /size limit/);
});

test('a realistic800–900KiB multi-asset manifest passes the1MiB bound with the full source-graph checks intact', async () => {
  const f = await fixture('large-manifest');
  const bytes = f.data.get('manifest.json')!;
  assert.ok(
    bytes.byteLength > 800 * 1024 && bytes.byteLength < 900 * 1024,
    'Realistic published manifest transport size',
  );
  assert.ok(
    f.release.manifest.artifacts.length > 600,
    'The fixture contains actual indexed descriptor and role inventories, not padding.',
  );
  await checkNeoProject(f.project, f.release);
  assert.equal(f.release.manifest.engineering_approved, false);
  const raw = encoder.encode(canonicalNeoJson(f.release.manifest));
  const oversized = new Uint8Array(1024 * 1024 + 1);
  oversized.fill(32);
  oversized.set(raw);
  f.data.set('manifest.json', oversized);
  f.data.set('manifest.sha256', encoder.encode(await neoSha256(oversized)));
  await assert.rejects(loadNeoReference(undefined, f.request), /size limit/);
});

test('summary revision, board counts, missing citations and invalid metrics are rejected', async () => {
  const f = await fixture();
  assert.equal(
    parseNeoSummary(f.release.summary, f.release.manifest).revision,
    f.release.manifest.revision,
  );
  const stale = structuredClone(f.release.summary);
  stale.revision += '-old';
  assert.throws(() => parseNeoSummary(stale, f.release.manifest), /does not match/);
  const count = structuredClone(f.release.summary);
  count.boards[0].component_count = -1;
  assert.throws(() => parseNeoSummary(count, f.release.manifest), /component count/);
  const citation = structuredClone(f.release.summary);
  citation.gates[0].evidence = ['unindexed'];
  assert.throws(() => parseNeoSummary(citation, f.release.manifest), /missing indexed/);
  const metric = structuredClone(f.release.summary);
  metric.simulation.metrics = [{ label: 'Bad metric', value: Number.NaN }];
  assert.throws(() => parseNeoSummary(metric, f.release.manifest), /simulation evidence/);
});

test('explicit named consent is required and binds the exact project version and manifest', async () => {
  const f = await fixture();
  await assert.rejects(
    consentNeoReference(f.project, f.release, 'Operator', false),
    /explicitly consent/,
  );
  await assert.rejects(consentNeoReference(f.project, f.release, 'a', true), /reviewer/);
  const receipt = await consentNeoReference(f.project, f.release, 'Reference reviewer', true);
  assert.equal(receipt.engineering_approved, false);
  const stale = structuredClone(f.project);
  stale.version = 2;
  await assert.rejects(
    verifiedNeoRole(stale, f.release, receipt, 'design', undefined, f.request),
    /does not match/,
  );
  await assert.rejects(
    verifiedNeoRole(
      f.project,
      { ...f.release, manifest_sha256: '0'.repeat(64) },
      receipt,
      'design',
      undefined,
      f.request,
    ),
    /does not match/,
  );
});

test('five role ZIPs are built from verified public members and must match exact expected archives', async () => {
  const f = await fixture();
  const receipt = await consentNeoReference(f.project, f.release, 'Reference reviewer', true);
  const hashes = new Set<string>();
  for (const role of f.release.manifest.roles) {
    const file = await verifiedNeoRole(
      f.project,
      f.release,
      receipt,
      role.id,
      undefined,
      f.request,
    );
    assert.equal(file.sha256, role.sha256);
    assert.equal(file.bytes.byteLength, role.bytes);
    assert.equal(new DataView(file.bytes).getUint32(0, true), 0x04034b50);
    hashes.add(file.sha256);
  }
  assert.equal(hashes.size, 5);
  const payload = f.release.manifest.roles[0].files[0].path;
  const changed = new Uint8Array(f.data.get(payload)!);
  changed[0] ^= 1;
  f.data.set(payload, changed);
  await assert.rejects(
    verifiedNeoRole(f.project, f.release, receipt, 'design', undefined, f.request),
    /SHA-256/,
  );
  const outer = structuredClone(f.release);
  outer.manifest.roles[0].sha256 = '0'.repeat(64);
  const other = await fixture();
  await assert.rejects(
    verifiedNeoRole(other.project, outer, receipt, 'design', undefined, other.request),
    /immutable verified loader/,
  );
});

async function publishManifest(
  f: Awaited<ReturnType<typeof fixture>>,
  manifest: NeoReferenceManifest,
) {
  const raw = encoder.encode(canonicalNeoJson(manifest));
  f.data.set('manifest.json', raw);
  f.data.set('manifest.sha256', encoder.encode(await neoSha256(raw)));
}
async function rehashArtifact(
  f: Awaited<ReturnType<typeof fixture>>,
  manifest: NeoReferenceManifest,
  id: string,
  bytes: Uint8Array,
) {
  const artifact = manifest.artifacts.find((item) => item.id === id)!;
  artifact.bytes = bytes.length;
  artifact.sha256 = await neoSha256(bytes);
  artifact.crc32 = neoCrc32(bytes);
  f.data.set(artifact.path, bytes);
  for (const role of manifest.roles) {
    for (const file of role.files.filter((item) => item.path === artifact.path)) {
      file.bytes = artifact.bytes;
      file.sha256 = artifact.sha256;
      file.crc32 = artifact.crc32;
    }
    const zip = buildNeoReferenceZip(
      role.files.map((file) => ({
        path: file.archive_path,
        bytes: f.data.get(file.path)!,
      })),
    );
    role.bytes = zip.length;
    role.sha256 = await neoSha256(zip);
    role.crc32 = neoCrc32(zip);
  }
}

test('rehashing a substituted native asset and every outer ZIP digest cannot bypass the pinned source graph', async () => {
  const f = await fixture();
  const manifest = structuredClone(f.release.manifest);
  const artifact = manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
  const changed = encoder.encode(
    '<svg xmlns="http://www.w3.org/2000/svg"><text>substituted native view</text></svg>',
  );
  await rehashArtifact(f, manifest, artifact.id, changed);
  await publishManifest(f, manifest);
  await assert.rejects(loadNeoReference(undefined, f.request), /immutable source graph/);
});

test('rehashing the source graph as well cannot retain the saved old-basis release claims', async () => {
  const f = await fixture();
  const manifest = structuredClone(f.release.manifest);
  const source = manifest.artifacts.find((item) => item.id === 'source-manifest')!;
  const graph = JSON.parse(new TextDecoder().decode(f.data.get(source.path)));
  const changed = manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
  await rehashArtifact(
    f,
    manifest,
    changed.id,
    encoder.encode('<svg>all local digests recalculated</svg>'),
  );
  const record = graph.files.find((item: { path: string }) => item.path === changed.source_path);
  Object.assign(record, {
    bytes: changed.bytes,
    sha256: changed.sha256,
    crc32: changed.crc32,
    artifact: changed,
  });
  const raw = encoder.encode(canonicalNeoJson(graph));
  await rehashArtifact(f, manifest, source.id, raw);
  manifest.source_manifest_sha256 = source.sha256;
  await publishManifest(f, manifest);
  await assert.rejects(loadNeoReference(undefined, f.request), /immutable design-basis claims/);
  assert.equal(f.project.request.documents![0].text, f.release.manifest.source_basis.text);
});

test('all displayed qualifications and role membership are graph-anchored, and verified metadata is immutable', async () => {
  const f = await fixture();
  const gate = structuredClone(f.release.manifest);
  gate.gates[0].status = 'passed';
  await publishManifest(f, gate);
  await assert.rejects(loadNeoReference(undefined, f.request), /metadata.*immutable source graph/);
  const other = await fixture();
  const member = structuredClone(other.release.manifest);
  member.roles[0].files.pop();
  const zip = buildNeoReferenceZip(
    member.roles[0].files.map((file) => ({
      path: file.archive_path,
      bytes: other.data.get(file.path)!,
    })),
  );
  Object.assign(member.roles[0], {
    bytes: zip.length,
    sha256: await neoSha256(zip),
    crc32: neoCrc32(zip),
  });
  await publishManifest(other, member);
  await assert.rejects(loadNeoReference(undefined, other.request), /immutable role membership/);
  assert.throws(() => {
    f.release.manifest.gates[0].status = 'passed';
  }, TypeError);
});

test('a wholly regenerated internally valid release cannot replace the old project’s saved design basis', async () => {
  const original = await fixture();
  const replacement = await fixture('changed-native');
  assert.notEqual(
    replacement.release.manifest.source_manifest_sha256,
    original.release.manifest.source_manifest_sha256,
  );
  assert.notEqual(replacement.release.manifest.revision, original.release.manifest.revision);
  await checkNeoProject(replacement.project, replacement.release);
  await assert.rejects(
    consentNeoReference(original.project, replacement.release, 'Operator reviewer', true),
    /saved project design basis differs/,
  );
});

test('native schematic focus is bound to the exact indexed SVG, schematic, viewBox and real references', async () => {
  const f = await fixture();
  const preview = f.release.manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
  const regions = await loadNeoSchematicRegions(
    f.release,
    preview,
    f.data.get(preview.path)!,
    undefined,
    f.request,
  );
  assert.equal(regions?.default_region_id, 'controller');
  assert.deepEqual(regions?.regions[0].references, ['U1']);
  const index = f.release.manifest.artifacts.find(
    (item) => item.id === preview.regions_artifact_id,
  )!;
  const changed = new Uint8Array(f.data.get(index.path)!);
  changed[5] ^= 1;
  f.data.set(index.path, changed);
  await assert.rejects(
    loadNeoSchematicRegions(f.release, preview, f.data.get(preview.path)!, undefined, f.request),
    /SHA-256/,
  );
  const other = await fixture();
  const native = other.release.manifest.artifacts.find(
    (item) => item.artifact_role === 'native-schematic',
  )!;
  const altered = new Uint8Array(other.data.get(native.path)!);
  altered[10] ^= 1;
  other.data.set(native.path, altered);
  const svg = other.release.manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
  await assert.rejects(
    loadNeoSchematicRegions(
      other.release,
      svg,
      other.data.get(svg.path)!,
      undefined,
      other.request,
    ),
    /SHA-256/,
  );
});

test('source-anchored region metadata still rejects out-of-sheet coordinates, invented references, stale hashes and invalid focus', async () => {
  for (const mode of [
    'bad-bounds',
    'bad-reference',
    'bad-default',
    'bad-viewbox',
    'bad-source',
    'duplicate-region',
  ]) {
    const f = await fixture(mode);
    const preview = f.release.manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
    await assert.rejects(
      loadNeoSchematicRegions(f.release, preview, f.data.get(preview.path)!, undefined, f.request),
      /region|native SVG|exact native sources/i,
      mode,
    );
  }
});

test('assembly geometry must pair to the exact board PCB SHA and populated reference count', async () => {
  const f = await fixture();
  const assembly = f.release.manifest.artifacts.find((item) => item.preview_kind === 'assembly')!;
  const pcb = f.release.manifest.artifacts.find((item) => item.artifact_role === 'native-pcb')!;
  checkNeoAssemblyBinding(f.release, assembly, { sourcePcbSha256: pcb.sha256, components: 3 });
  assert.throws(
    () =>
      checkNeoAssemblyBinding(f.release, assembly, {
        sourcePcbSha256: '0'.repeat(64),
        components: 3,
      }),
    /native PCB/,
  );
  assert.throws(
    () =>
      checkNeoAssemblyBinding(f.release, assembly, { sourcePcbSha256: pcb.sha256, components: 4 }),
    /reference count/,
  );
});

test('individual raw solver traces remain public, source-bound and named-consent gated outside the role ZIP', async () => {
  const f = await fixture();
  const [trace] = neoSolverTraceArtifacts(f.release);
  assert.ok(trace);
  const role = f.release.manifest.roles.find((item) => item.id === 'simulate')!;
  assert.ok(!role.files.some((item) => item.path === trace.path));
  assert.ok(
    f.release.manifest.artifacts.some((item) => item.id === 'simulation-external-trace-index'),
  );
  const receipt = await consentNeoReference(f.project, f.release, 'Solver trace reviewer', true);
  const file = await verifiedNeoArtifactDownload(
    f.project,
    f.release,
    receipt,
    trace.id,
    undefined,
    f.request,
  );
  assert.equal(file.sha256, trace.sha256);
  assert.equal(file.bytes.byteLength, trace.bytes);
  assert.deepEqual(new Uint8Array(file.bytes), f.data.get(trace.path));
  assert.match(file.filename, /\.tsv\.gz$/);
  const stale = structuredClone(f.project);
  stale.version++;
  await assert.rejects(
    verifiedNeoArtifactDownload(stale, f.release, receipt, trace.id, undefined, f.request),
    /consent does not match/,
  );
  const source = structuredClone(f.project);
  source.request.documents![0].text += ' changed source';
  await assert.rejects(
    verifiedNeoArtifactDownload(source, f.release, receipt, trace.id, undefined, f.request),
    /basis differs/,
  );
  await assert.rejects(
    verifiedNeoArtifactDownload(
      f.project,
      f.release,
      Object.assign({}, receipt, { consent: false }),
      trace.id,
      undefined,
      f.request,
    ),
    /consent does not match/,
  );
  await assert.rejects(
    verifiedNeoArtifactDownload(
      f.project,
      f.release,
      receipt,
      '../private.FCStd',
      undefined,
      f.request,
    ),
    /not a public indexed/,
  );
  const ordinary = f.release.manifest.artifacts.find((item) => item.preview_kind === 'schematic')!;
  await assert.rejects(
    verifiedNeoArtifactDownload(f.project, f.release, receipt, ordinary.id, undefined, f.request),
    /not a public indexed/,
  );
  const changed = new Uint8Array(f.data.get(trace.path)!);
  changed[7] ^= 1;
  f.data.set(trace.path, changed);
  await assert.rejects(
    verifiedNeoArtifactDownload(f.project, f.release, receipt, trace.id, undefined, f.request),
    /SHA-256/,
  );
});

test('revoked lifetime signals stop loader, ZIP and trace results even when a transport ignores cancellation', async () => {
  const f = await fixture();
  const receipt = await consentNeoReference(f.project, f.release, 'Lifetime reviewer', true);
  const already = new AbortController();
  already.abort();
  let calls = 0;
  const unused: typeof fetch = async () => {
    calls++;
    throw Error('An aborted operation must not fetch.');
  };
  await assert.rejects(loadNeoReference(already.signal, unused), { name: 'AbortError' });
  await assert.rejects(
    verifiedNeoRole(f.project, f.release, receipt, 'design', already.signal, unused),
    { name: 'AbortError' },
  );
  assert.equal(calls, 0);
  for (const kind of ['zip', 'trace'] as const) {
    const controller = new AbortController();
    let requests = 0;
    const cancelAfterResponse: typeof fetch = async (input, init) => {
      assert.ok(init?.signal);
      requests++;
      const response = await f.request(input, init);
      controller.abort();
      return response;
    };
    const operation =
      kind === 'zip'
        ? verifiedNeoRole(
            f.project,
            f.release,
            receipt,
            'simulate',
            controller.signal,
            cancelAfterResponse,
          )
        : verifiedNeoArtifactDownload(
            f.project,
            f.release,
            receipt,
            neoSolverTraceArtifacts(f.release)[0].id,
            controller.signal,
            cancelAfterResponse,
          );
    await assert.rejects(operation, { name: 'AbortError' });
    assert.ok(requests >= 1 && requests <= (kind === 'zip' ? 4 : 1));
  }
});

test('evidence verification has at most four concurrent requests and reports only verified counts and bytes', async () => {
  const f = await fixture();
  const artifacts = f.release.manifest.artifacts.slice(0, 12);
  let active = 0,
    peak = 0;
  const finished: string[] = [];
  const updates: { completed: number; bytes: number; total: number; total_bytes: number }[] = [];
  const request: typeof fetch = async (input, init) => {
    const path = String(input).split('/lab/neo-reference/')[1];
    const index = artifacts.findIndex((item) => item.path === path);
    active++;
    peak = Math.max(peak, active);
    try {
      await new Promise((done) => setTimeout(done, index === 0 ? 25 : 2));
      finished.push(path);
      return await f.request(input, init);
    } finally {
      active--;
    }
  };
  const result = await verifyNeoArtifacts(artifacts, undefined, request, (value) =>
    updates.push(value),
  );
  assert.equal(peak, 4);
  assert.equal(active, 0);
  assert.notEqual(finished[0], artifacts[0].path);
  assert.deepEqual(result, {
    count: artifacts.length,
    bytes: artifacts.reduce((sum, item) => sum + item.bytes, 0),
  });
  assert.deepEqual(
    updates.map((item) => item.completed),
    Array.from({ length: artifacts.length }, (_, i) => i + 1),
  );
  assert.equal(updates.at(-1)!.bytes, result.bytes);
  assert.equal(updates.at(-1)!.total_bytes, result.bytes);
});

test('one failed member aborts the other in-flight requests and never reports successful completion', async () => {
  const f = await fixture();
  const artifacts = f.release.manifest.artifacts.slice(0, 10);
  let started = 0,
    cancelled = 0;
  const completed: number[] = [];
  const request: typeof fetch = async (input, init) => {
    const ordinal = started++;
    assert.ok(init?.signal);
    if (ordinal === 0) {
      await new Promise((done) => setTimeout(done, 5));
      return new Response('unavailable', { status: 503 });
    }
    return await new Promise<Response>((_, reject) => {
      const abort = () => {
        cancelled++;
        reject(init!.signal!.reason);
      };
      if (init!.signal!.aborted) abort();
      else init!.signal!.addEventListener('abort', abort, { once: true });
    });
  };
  await assert.rejects(
    verifyNeoArtifacts(artifacts, undefined, request, (value) => completed.push(value.completed)),
    /HTTP 503/,
  );
  assert.equal(started, 4);
  assert.equal(cancelled, 3);
  assert.ok(!completed.includes(artifacts.length));
});

test('a verification lifetime abort cancels the entire four-request pool without starting more members', async () => {
  const f = await fixture();
  const controller = new AbortController();
  let started = 0,
    cancelled = 0;
  const request: typeof fetch = async (input, init) => {
    started++;
    return await new Promise<Response>((_, reject) => {
      const abort = () => {
        cancelled++;
        reject(init!.signal!.reason);
      };
      init!.signal!.addEventListener('abort', abort, { once: true });
      if (started === 4) controller.abort();
    });
  };
  await assert.rejects(
    verifyNeoArtifacts(f.release.manifest.artifacts.slice(0, 10), controller.signal, request),
    { name: 'AbortError' },
  );
  assert.equal(started, 4);
  assert.equal(cancelled, 4);
});

test('out-of-order concurrent member delivery still produces the exact reviewed role ZIP', async () => {
  const f = await fixture();
  const receipt = await consentNeoReference(f.project, f.release, 'Concurrent reviewer', true);
  const role = f.release.manifest.roles.find((item) => item.id === 'design')!;
  let active = 0,
    peak = 0;
  const finished: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const path = String(input).split('/lab/neo-reference/')[1];
    const index = role.files.findIndex((item) => item.path === path);
    active++;
    peak = Math.max(peak, active);
    try {
      await new Promise((done) => setTimeout(done, index === 0 ? 25 : 1));
      finished.push(path);
      return await f.request(input, init);
    } finally {
      active--;
    }
  };
  const result = await verifiedNeoRole(f.project, f.release, receipt, role.id, undefined, request);
  assert.equal(peak, 4);
  assert.notEqual(finished[0], role.files[0].path);
  assert.equal(result.sha256, role.sha256);
  assert.equal(result.bytes.byteLength, role.bytes);
});

test('completed byte preparation still needs a current receipt check before saving', async () => {
  const f = await fixture();
  const receipt = await consentNeoReference(f.project, f.release, 'Final check reviewer', true);
  const file = await verifiedNeoRole(f.project, f.release, receipt, 'design', undefined, f.request);
  assert.ok(file.bytes.byteLength);
  await checkNeoDownloadReceipt(f.project, f.release, receipt);
  const changed = structuredClone(f.project);
  changed.version++;
  await assert.rejects(
    checkNeoDownloadReceipt(changed, f.release, receipt),
    /consent does not match/,
  );
  const newRelease = await fixture('changed-native');
  await assert.rejects(
    checkNeoDownloadReceipt(newRelease.project, newRelease.release, receipt),
    /consent does not match/,
  );
});

test('low-voltage control SIL keeps a separate scoped summary and rejects invented evidence or metrics', async () => {
  const f = await fixture();
  assert.equal(f.release.summary.lv_sil?.status, 'passed');
  assert.match(f.release.summary.lv_sil?.summary ?? '', /no cold-start|no.*hardware/i);
  assert.ok(f.release.summary.lv_sil?.waveforms.length);
  const changed = structuredClone(f.release.summary);
  changed.lv_sil!.waveforms = ['invented'];
  assert.throws(() => parseNeoSummary(changed, f.release.manifest), /SIL evidence summary/);
  changed.lv_sil!.waveforms = [];
  changed.lv_sil!.metrics = [{ label: 'Unbounded metric', value: Number.NaN }];
  assert.throws(() => parseNeoSummary(changed, f.release.manifest), /SIL evidence summary/);
  assert.equal(f.release.manifest.engineering_approved, false);
});

test('role inventory accepts the shared1000member ZIP contract and rejects excess or false sizes', async () => {
  const f = await fixture();
  const manifest = structuredClone(f.release.manifest);
  const role = manifest.roles[0];
  const source = role.files[0];
  role.files = Array.from({ length: 1000 }, (_, index) => ({
    ...source,
    archive_path: 'unit/member-' + String(index).padStart(4, '0') + '.txt',
  }));
  const zip = buildNeoReferenceZip(
    role.files.map((file) => ({ path: file.archive_path, bytes: f.data.get(file.path)! })),
  );
  role.bytes = zip.length;
  role.sha256 = await neoSha256(zip);
  role.crc32 = neoCrc32(zip);
  assert.equal(parseNeoManifest(manifest).roles[0].files.length, 1000);
  const excess = structuredClone(manifest);
  excess.roles[0].files.push({ ...source, archive_path: 'unit/excess.txt' });
  assert.throws(() => parseNeoManifest(excess), /role package is invalid/);
  const wrongSize = structuredClone(manifest);
  wrongSize.roles[0].bytes++;
  assert.throws(() => parseNeoManifest(wrongSize), /stored member inventory/);
});
