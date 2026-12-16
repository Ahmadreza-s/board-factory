import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import analysisData from '../engineering/projects/neo-x2-wifi.analysis.json';
import importData from '../engineering/projects/neo-x2-wifi.import.json';
import studyData from '../engineering/projects/neo-x2-wifi.study.json';
import { canonicalJson, computeReferenceStudy } from '../scripts/lab/neo-study.mjs';
import type { Project } from '../src/lab/contracts.generated';
import {
  referenceRoleFiles,
  type ReferenceAnalysis,
  type ReferenceStudy,
} from '../src/lab/reference-project';
import {
  checkedSourceStudyReceipt,
  consentSourceStudyExports,
  prepareSourceStudyExports,
  sourceStudyCanonicalJson,
  sourceStudyRoleIds,
  sourceStudyRoleLabels,
  verifiedSourceStudyExport,
  type SourceStudyContext,
  type SourceStudyRelease,
  type SourceStudyRoleInput,
} from '../src/lab/source-study-exports';

const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
function fixture() {
  const analysis = structuredClone(analysisData) as ReferenceAnalysis;
  const project: Project = {
    id: 'source-study-package-test',
    title: importData.title,
    version: 3,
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
      unsupported: ['Mains-connected source study; internal native data unavailable'],
      decisions: [],
    },
    plan: null,
    runs: [],
  };
  const study = {
    method_version: 'conditional-test-envelope',
    source_sha256: analysis.source.sha256,
    source_text_sha256: analysis.source.text_sha256,
    analysis_sha256: hash(sourceStudyCanonicalJson(analysis)),
    assumptions: [
      { id: 'test-operating-point', detail: 'Conditional unity power factor at 230 V' },
    ],
    calculations: analysis.variants.map((variant) => ({
      model: variant.model,
      result: variant.ac_nominal_power_w / 230,
      unit: 'A',
      conditional: true,
      source_pages: [variant.page],
    })),
    scope: { native_circuit_simulation: false },
  };
  const roles: SourceStudyRoleInput[] = sourceStudyRoleIds.map((id) => ({
    id,
    label: sourceStudyRoleLabels[id],
    detail: 'Analysis documents only; native ' + id + ' data is unavailable.',
    files: [
      {
        path: 'study/' + id + '.md',
        content: '# ' + sourceStudyRoleLabels[id] + '\n\nAnalysis only · مطالعهٔ منبع\n',
        media_type: 'text/markdown',
      },
      {
        path: 'source-provenance.json',
        content:
          JSON.stringify({
            pdf_sha256: analysis.source.sha256,
            text_sha256: analysis.source.text_sha256,
            document_id: analysis.document_id,
            model_count: analysis.variants.length,
          }) + '\n',
        media_type: 'application/json',
      },
    ],
  }));
  return { project, analysis, study, roles };
}

test('all five deterministic archives interoperate with Python ZIP CRC and member SHA verification', async () => {
  const input = fixture();
  const release = await prepareSourceStudyExports(input);
  const reordered = await prepareSourceStudyExports({
    ...input,
    roles: input.roles.toReversed().map((role) => ({ ...role, files: role.files.toReversed() })),
  });
  assert.equal(release.candidate_sha256, reordered.candidate_sha256);
  assert.deepEqual(
    release.roles.map((role) => role.id),
    sourceStudyRoleIds,
  );
  assert.equal(new Set(release.roles.map((role) => role.sha256)).size, 5);
  assert.equal(release.identity.project_id, input.project.id);
  assert.equal(release.identity.project_version, input.project.version);
  assert.equal(release.identity.pdf_sha256, analysisData.source.sha256);
  assert.equal(release.identity.text_sha256, hash(input.project.request.documents![0].text));
  assert.equal(release.identity.analysis_sha256, hash(sourceStudyCanonicalJson(input.analysis)));
  assert.equal(release.identity.study_sha256, hash(sourceStudyCanonicalJson(input.study)));
  assert.deepEqual(
    release.identity.variants,
    analysisData.variants.map((variant) => variant.model),
  );
  assert.equal('run_id' in release, false);
  const python = spawnSync(
    'python3',
    [
      '-c',
      `import base64,hashlib,io,json,sys,zipfile
data=json.load(sys.stdin)
for item in data['roles']:
    raw=base64.b64decode(item['archive'])
    assert hashlib.sha256(raw).hexdigest()==item['sha256']
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        info=archive.infolist()
        assert all(member.date_time==(1980,1,1,0,0,0) for member in info)
        assert all(member.compress_type==zipfile.ZIP_STORED for member in info)
        assert all(member.flag_bits & 0x800 for member in info)
        manifest=json.loads(archive.read('DELIVERY-MANIFEST.json'))
        assert manifest['kind']=='source-study-delivery' and manifest['analysis_only'] is True
        assert manifest['identity']==data['identity']
        assert manifest['role']['id']==item['id']
        assert manifest['status']['native_design']=='not_available'
        assert manifest['status']['bom']=='not_available'
        assert manifest['status']['pinout']=='not_provided'
        assert manifest['status']['physical_validation']=='not_performed'
        assert manifest['status']['engineering_approved'] is False
        assert manifest['status']['manufacturing_ready'] is False
        assert manifest['inventory_scope']=='payload_files_excluding_this_manifest'
        expected={entry['path'] for entry in manifest['files']}|{'DELIVERY-MANIFEST.json'}
        assert set(archive.namelist())==expected
        for entry in manifest['files']:
            content=archive.read(entry['path'])
            assert len(content)==entry['bytes']
            assert hashlib.sha256(content).hexdigest()==entry['sha256']
        assert 'مطالعهٔ منبع' in archive.read('study/'+item['id']+'.md').decode('utf8')
print('five CRC-valid source-bound archives')`,
    ],
    {
      input: JSON.stringify({
        identity: release.identity,
        roles: release.roles.map((role) => ({
          id: role.id,
          sha256: role.sha256,
          archive: Buffer.from(role.archive).toString('base64'),
        })),
      }),
      encoding: 'utf8',
    },
  );
  assert.equal(python.status, 0, python.stderr);
  assert.match(python.stdout, /five CRC-valid/);
});

test('download review requires a real name and explicit consent, and never changes the canonical project', async () => {
  const input = fixture();
  const before = structuredClone(input.project);
  const release = await prepareSourceStudyExports(input);
  await assert.rejects(
    () => verifiedSourceStudyExport(release, null, 'design', input),
    /Review the exact/,
  );
  for (const name of ['', 'A', 'a'.repeat(121), 'Real\u0000Name', 'Real\nName'])
    await assert.rejects(() => consentSourceStudyExports(release, name, true), /reviewer name/);
  await assert.rejects(
    () => consentSourceStudyExports(release, 'Real reviewer', false),
    /explicitly/,
  );
  await assert.rejects(
    () => consentSourceStudyExports(release, 'Real reviewer', 1 as unknown as boolean),
    /explicitly/,
  );
  const receipt = await consentSourceStudyExports(release, '  Actual reviewer  ', true);
  assert.equal(receipt.reviewer, 'Actual reviewer');
  assert.equal(receipt.scope, 'source-study-download');
  assert.equal(receipt.engineering_approved, false);
  assert.equal(receipt.manufacturing_ready, false);
  assert.equal('run_id' in receipt, false);
  assert.deepEqual(input.project, before);
  for (const id of sourceStudyRoleIds) {
    const saved = await verifiedSourceStudyExport(release, receipt, id, input);
    const role = release.roles.find((item) => item.id === id)!;
    assert.equal(hash(new Uint8Array(saved.bytes)), role.sha256);
    assert.equal(saved.filename, role.filename);
    new Uint8Array(saved.bytes)[0] = 0;
    assert.equal(role.archive[0], 80, 'downloaded bytes must be an independent copy');
  }
});

test('real reviewed study creates five useful analysis packages without fabricating native engineering outputs', async () => {
  const input = fixture();
  const study = studyData as unknown as ReferenceStudy;
  assert.equal(canonicalJson(await computeReferenceStudy(input.analysis)), canonicalJson(study));
  const roles = referenceRoleFiles(input.project, input.analysis, study);
  const release = await prepareSourceStudyExports({ ...input, study, roles });
  assert.equal(release.identity.study_sha256, hash(canonicalJson(studyData)));
  const receipt = await consentSourceStudyExports(release, 'Actual reviewer', true);
  const archives = [];
  for (const id of sourceStudyRoleIds) {
    const saved = await verifiedSourceStudyExport(release, receipt, id, { ...input, study });
    archives.push({ id, archive: Buffer.from(saved.bytes).toString('base64') });
  }
  const python = spawnSync(
    'python3',
    [
      '-c',
      `import base64,csv,hashlib,io,json,sys,xml.etree.ElementTree as ET,zipfile
data=json.load(sys.stdin)
expected={
 'design': {'analysis/design-study.md','analysis/source-analysis.json','analysis/function-map.svg','analysis/system-architecture.json','analysis/source-findings.csv'},
 'simulate': {'analysis/numerical-study.json','analysis/calculations.csv','analysis/simulation-scope.md'},
 'schematic': {'analysis/interface-analysis.json','analysis/interface-register.csv','analysis/schematic-readiness.md'},
 'boq-bom': {'analysis/quantity-register.csv','analysis/component-information-gaps.json','analysis/boq-bom-readiness.md'},
 'test-debug': {'analysis/verification-checks.json','analysis/verification-plan.json','analysis/requirements.csv','analysis/test-debug-scope.md'},
}
for item in data['archives']:
 with zipfile.ZipFile(io.BytesIO(base64.b64decode(item['archive']))) as archive:
  assert archive.testzip() is None
  assert set(archive.namelist())==expected[item['id']]|{'DELIVERY-MANIFEST.json'}
  manifest=json.loads(archive.read('DELIVERY-MANIFEST.json'))
  assert manifest['identity']['pdf_sha256']==data['pdf_sha256']
  assert manifest['identity']['text_sha256']==data['text_sha256']
  assert manifest['identity']['study_sha256']==data['study_sha256']
  assert manifest['identity']['project_id']==data['project_id']
  assert manifest['identity']['project_version']==3
  assert len(manifest['identity']['variants'])==5
  assert manifest['analysis_only'] is True and manifest['status']['engineering_approved'] is False
  for file in manifest['files']:
   raw=archive.read(file['path'])
   assert len(raw)==file['bytes'] and hashlib.sha256(raw).hexdigest()==file['sha256']
   assert data['raw_excerpt'] not in raw.decode('utf8')
  if item['id']=='design':
   report=json.loads(archive.read('analysis/source-analysis.json'))
   assert 'extracted_text' not in report['source']
   assert all(block['quantity'] is None for block in report['blocks'])
   svg=ET.fromstring(archive.read('analysis/function-map.svg'))
   assert svg.tag=='{http://www.w3.org/2000/svg}svg'
  elif item['id']=='simulate':
   study=json.loads(archive.read('analysis/numerical-study.json'))
   rows=list(csv.DictReader(io.StringIO(archive.read('analysis/calculations.csv').decode('utf8'))))
   assert len(rows)==len(study['calculations']) and len(rows)>700
   assert study['scope']['native_simulation'] is False
   assert study['scope']['physical_validation'] is False
  elif item['id']=='schematic':
   interfaces=json.loads(archive.read('analysis/interface-analysis.json'))
   assert interfaces['terminal_pinout']=='not_provided'
   assert all(interface['pins']==[] for interface in interfaces['interfaces'])
  elif item['id']=='boq-bom':
   gaps=json.loads(archive.read('analysis/component-information-gaps.json'))
   assert gaps['component_count'] is None and gaps['internal_bom']=='not_available'
print('all real analysis role contents verified')`,
    ],
    {
      input: JSON.stringify({
        archives,
        project_id: input.project.id,
        pdf_sha256: input.analysis.source.sha256,
        text_sha256: input.analysis.source.text_sha256,
        study_sha256: release.identity.study_sha256,
        raw_excerpt: input.analysis.source.extracted_text,
      }),
      encoding: 'utf8',
    },
  );
  assert.equal(python.status, 0, python.stderr);
  assert.match(python.stdout, /all real analysis role contents verified/);
});

test('same-tab revised projects, changed sources, analysis or calculations revoke the old content review', async () => {
  const input = fixture();
  const release = await prepareSourceStudyExports(input);
  const receipt = await consentSourceStudyExports(release, 'Actual reviewer', true);
  const variants: SourceStudyContext[] = [];
  const newer = structuredClone(input);
  newer.project.version++;
  variants.push(newer);
  const other = structuredClone(input);
  other.project.id = 'different-actual-project';
  variants.push(other);
  const changedSource = structuredClone(input);
  changedSource.project.request.documents![0].text += '\nA changed source claim';
  variants.push(changedSource);
  const changedAnalysis = structuredClone(input);
  changedAnalysis.analysis.facts[0].notes += ' Revised interpretation';
  changedAnalysis.study.analysis_sha256 = hash(sourceStudyCanonicalJson(changedAnalysis.analysis));
  variants.push(changedAnalysis);
  const changedStudy = structuredClone(input);
  changedStudy.study.calculations[0].result += 1;
  variants.push(changedStudy);
  const executed = structuredClone(input);
  executed.project.runs = [{}] as Project['runs'];
  variants.push(executed);
  for (const context of variants)
    await assert.rejects(() => verifiedSourceStudyExport(release, receipt, 'simulate', context));
  const newerRelease = await prepareSourceStudyExports(newer);
  assert.throws(
    () => checkedSourceStudyReceipt(receipt, newerRelease),
    /current analysis package set/,
  );
  assert.notEqual(newerRelease.candidate_sha256, release.candidate_sha256);
});

test('wrong receipt scope, claims or content fingerprint cannot authorize an analysis download', async () => {
  const input = fixture();
  const release = await prepareSourceStudyExports(input);
  const receipt = await consentSourceStudyExports(release, 'Actual reviewer', true);
  for (const changed of [
    { ...receipt, scope: 'preview-session' },
    { ...receipt, engineering_approved: true },
    { ...receipt, manufacturing_ready: true },
    { ...receipt, consent: false },
    { ...receipt, reviewer: '' },
    { ...receipt, consented_at: 'invalid' },
    { ...receipt, candidate_sha256: 'a'.repeat(64) },
    { ...receipt, identity: { ...receipt.identity, project_version: 9 } },
  ])
    assert.throws(() => checkedSourceStudyReceipt(changed, release), /Review the exact/);
});

test('archive, manifest and role metadata tampering is rejected both before review and before saving', async () => {
  const input = fixture();
  const release = await prepareSourceStudyExports(input);
  const receipt = await consentSourceStudyExports(release, 'Actual reviewer', true);
  for (const modify of [
    (value: typeof release) => {
      value.roles[0].archive[70] ^= 1;
    },
    (value: typeof release) => {
      value.roles[1].manifest.files[0].sha256 = '0'.repeat(64);
    },
    (value: typeof release) => {
      value.roles[2].detail += ' changed';
    },
    (value: typeof release) => {
      value.roles[3].manifest.status.engineering_approved = true as false;
    },
    (value: typeof release) => {
      value.roles[4].filename = 'different.zip';
    },
  ]) {
    const changed = structuredClone(release);
    modify(changed);
    await assert.rejects(() => consentSourceStudyExports(changed, 'Actual reviewer', true));
    await assert.rejects(() => verifiedSourceStudyExport(changed, receipt, 'design', input));
  }
});

test('a recalculated outer digest cannot conceal a bad member CRC or a changed manifest payload', async () => {
  const release = await prepareSourceStudyExports(fixture());
  function rebindOuterDigest(value: SourceStudyRelease) {
    value.roles[0].sha256 = hash(value.roles[0].archive);
    const { candidate_sha256: _fingerprint, roles, ...metadata } = value;
    value.candidate_sha256 = hash(
      sourceStudyCanonicalJson({
        ...metadata,
        roles: roles.map(({ archive: _archive, manifest: _manifest, ...role }) => role),
      }),
    );
  }
  const brokenCrc = structuredClone(release);
  const offset = Buffer.from(brokenCrc.roles[0].archive).indexOf(Buffer.from('Analysis only'));
  assert(offset > 0);
  brokenCrc.roles[0].archive[offset] ^= 1;
  rebindOuterDigest(brokenCrc);
  await assert.rejects(() => consentSourceStudyExports(brokenCrc, 'Actual reviewer', true), /CRC/);

  const changed = structuredClone(release);
  const python = spawnSync(
    'python3',
    [
      '-c',
      `import base64,io,struct,sys,zipfile,zlib
raw=bytearray(base64.b64decode(sys.stdin.read()))
with zipfile.ZipFile(io.BytesIO(raw)) as archive:
 info=next(item for item in archive.infolist() if item.filename.endswith('.md'))
 size=info.file_size
 start=info.header_offset+30+len(info.filename.encode())
 raw[start]^=1
 crc=zlib.crc32(raw[start:start+size])
 struct.pack_into('<I',raw,info.header_offset+14,crc)
 central=struct.unpack_from('<I',raw,len(raw)-6)[0]
 while raw[central:central+4]==b'PK\\x01\\x02':
  length=struct.unpack_from('<H',raw,central+28)[0]
  if raw[central+46:central+46+length].decode()==info.filename:
   struct.pack_into('<I',raw,central+16,crc)
   break
  central+=46+length
with zipfile.ZipFile(io.BytesIO(raw)) as archive:
 assert archive.testzip() is None
sys.stdout.write(base64.b64encode(raw).decode())`,
    ],
    { input: Buffer.from(changed.roles[0].archive).toString('base64'), encoding: 'utf8' },
  );
  assert.equal(python.status, 0, python.stderr);
  changed.roles[0].archive = new Uint8Array(Buffer.from(python.stdout, 'base64'));
  rebindOuterDigest(changed);
  await assert.rejects(
    () => consentSourceStudyExports(changed, 'Actual reviewer', true),
    /manifest fingerprint/,
  );
});

test('archive paths, duplicate members, fabricated native files and source-text leakage are refused', async () => {
  for (const [path, media_type] of [
    ['../escape.md', 'text/markdown'],
    ['/absolute.md', 'text/markdown'],
    ['folder//empty.md', 'text/markdown'],
    ['folder\\escape.md', 'text/markdown'],
    ['DELIVERY-MANIFEST.json', 'application/json'],
    ['native-board.kicad_pcb', 'application/octet-stream'],
    ['fake.bom.xlsx', 'application/vnd.ms-excel'],
    ['file.md', 'application/json'],
  ]) {
    const input = fixture();
    input.roles[0].files = [{ path, media_type, content: '{}' }];
    await assert.rejects(() => prepareSourceStudyExports(input));
  }
  const duplicate = fixture();
  duplicate.roles[0].files = [
    { path: 'study.md', content: 'one', media_type: 'text/markdown' },
    { path: 'STUDY.md', content: 'two', media_type: 'text/markdown' },
  ];
  await assert.rejects(() => prepareSourceStudyExports(duplicate), /duplicate file paths/);
  for (const raw of [
    analysisData.source.extracted_text,
    JSON.stringify({ excerpt: analysisData.source.extracted_text }),
  ]) {
    const input = fixture();
    input.roles[0].files = [{ path: 'source.txt', content: raw, media_type: 'text/plain' }];
    await assert.rejects(() => prepareSourceStudyExports(input), /raw source text/);
  }
  const missing = fixture();
  missing.roles.pop();
  await assert.rejects(() => prepareSourceStudyExports(missing), /five distinct/);
  const tooLarge = fixture();
  tooLarge.roles[0].files = [
    { path: 'large.txt', content: 'x'.repeat(4 * 1024 * 1024 + 1), media_type: 'text/plain' },
  ];
  await assert.rejects(() => prepareSourceStudyExports(tooLarge), /size limit/);
});

test('source text fingerprints and study provenance cannot be supplied from a different PDF or interpretation', async () => {
  for (const field of ['source_sha256', 'source_text_sha256', 'analysis_sha256'] as const) {
    const input = fixture();
    input.study[field] = 'a'.repeat(64);
    await assert.rejects(() => prepareSourceStudyExports(input), /exact reviewed analysis/);
  }
  const incorrectTextHash = fixture();
  incorrectTextHash.analysis.source.text_sha256 = 'b'.repeat(64);
  await assert.rejects(() => prepareSourceStudyExports(incorrectTextHash), /source text failed/);
});

test('canonical digests reject unsupported data and remain independent of object insertion order', () => {
  assert.equal(
    sourceStudyCanonicalJson({ z: [1, true, null], a: 'مطالعه' }),
    '{"a":"مطالعه","z":[1,true,null]}',
  );
  assert.equal(sourceStudyCanonicalJson({ b: 2, a: 1 }), sourceStudyCanonicalJson({ a: 1, b: 2 }));
  assert.equal(sourceStudyCanonicalJson(analysisData), canonicalJson(analysisData));
  const numberedKeys = { '10': 'ten', a: { '2': 'two', '10': 'ten' }, '2': 'two' };
  assert.equal(sourceStudyCanonicalJson(numberedKeys), canonicalJson(numberedKeys));
  for (const value of [undefined, NaN, Infinity, new Date(), { value: undefined }, new Array(2)])
    assert.throws(() => sourceStudyCanonicalJson(value));
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.throws(() => sourceStudyCanonicalJson(circular), /circular/);
});
