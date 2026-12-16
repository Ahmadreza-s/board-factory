import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { capturePreview, sha256 } from '../scripts/lab/capture-preview.mjs';

function fixture(tamper = false) {
  const bodies = {
    schematic: Buffer.from('<svg viewBox="0 0 297 210"><text>A4 native schematic</text></svg>'),
    pcb: Buffer.from('<svg><text>Actual top artwork</text></svg>'),
    pcb_back: Buffer.from('<svg><text>Actual rear artwork</text></svg>'),
    mechanical: Buffer.from('solid captured-tray\nendsolid captured-tray'),
    assembly: Buffer.from('glTF-captured-native-model'),
  };
  const region = {
    schema_version: 1,
    run_id: 'native-one',
    project_id: 'project-one',
    project_version: 1,
    design_revision: 'p3-captured',
    preview_sha256: sha256(bodies.schematic),
    index_sha256: '2'.repeat(64),
    schematic_sha256: '3'.repeat(64),
    paper: 'A4',
    view_box: [0, 0, 297, 210],
    regions: [{ id: 'power', title: 'Power', bounds: [10, 10, 80, 50], references: ['U1'] }],
  };
  const run = {
    id: 'native-one',
    project_id: 'project-one',
    project_version: 1,
    design_revision: 'p3-captured',
    input_hash: '1'.repeat(64),
    status: 'succeeded',
  };
  const summary = {
    id: 'project-one',
    title: 'Private project',
    version: 1,
    latest_run_id: run.id,
  };
  const project = {
    ...summary,
    request: { prompt: 'Private source brief', answers: {}, documents: [] },
    runs: [run],
  };
  const media = {
    schematic: 'image/svg+xml',
    pcb: 'image/svg+xml',
    pcb_back: 'image/svg+xml',
    mechanical: 'model/stl',
    assembly: 'model/gltf-binary',
  };
  const previews = {
    run_id: run.id,
    project_id: summary.id,
    project_version: 1,
    design_revision: run.design_revision,
    previews: Object.entries(bodies).map(([kind, body]) => ({
      kind,
      title: kind,
      available: true,
      inspection_only: true,
      download_path: '/runs/' + run.id + '/previews/' + kind,
      sha256: sha256(body),
      bytes: body.byteLength,
      media_type: media[kind as keyof typeof media],
      regions: kind === 'schematic' ? region : null,
    })),
  };
  const metadata = new Map([
    ['/health', { status: 'ready' }],
    ['/capabilities', { app: 'Actual lab', execution: { worker_connected: false } }],
    ['/skills', []],
    ['/project-templates', []],
    ['/projects', [summary, { id: 'unselected', title: 'Do not publish this other project' }]],
    ['/projects/' + summary.id, project],
    ['/runs/' + run.id, run],
    ['/runs/' + run.id + '/events?after=0', []],
    [
      '/runs/' + run.id + '/brief',
      { project_id: summary.id, version: 1, request: project.request },
    ],
    ['/runs/' + run.id + '/plan', { input_hash: run.input_hash }],
    [
      '/runs/' + run.id + '/deliverables',
      {
        run_id: run.id,
        design_revision: run.design_revision,
        package_sha256: '4'.repeat(64),
        roles: [{ id: 'design', download_path: '/runs/native-one/deliverables/design' }],
      },
    ],
    ['/runs/' + run.id + '/previews', previews],
    ['/runs/' + run.id + '/previews/schematic/regions', region],
  ] as [string, unknown][]);
  const calls: { path: string; method: string; authorized: boolean }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname + url.search;
    calls.push({
      path,
      method: init?.method || 'GET',
      authorized: new Headers(init?.headers).get('authorization') === 'Bearer capture-token',
    });
    const kind = path.split('/').at(-1) as keyof typeof bodies;
    if (path.startsWith('/runs/native-one/previews/') && kind in bodies) {
      const body = bodies[kind];
      return new Response(tamper && kind === 'assembly' ? 'changed bytes' : body, {
        headers: {
          'Content-Type': media[kind],
          ETag: '"' + sha256(body) + '"',
          'X-Lab-Preview': 'inspection-only',
          'Set-Cookie': 'never-export-this',
        },
      });
    }
    if (!metadata.has(path)) return new Response('missing', { status: 404 });
    const json = JSON.stringify(metadata.get(path));
    return new Response(json, {
      headers: { 'Content-Type': 'application/json', ETag: '"' + sha256(json) + '"' },
    });
  };
  return { fetchImpl, calls, metadata, bodies, run, summary };
}

test('protected snapshot preserves actual GET native bytes, source identities and region envelope without ZIPs or credentials', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-capture-'));
  const source = fixture();
  try {
    const output = join(directory, 'private-out');
    const manifest = join(directory, 'private-aliases.json');
    const report = await capturePreview({
      api: 'http://127.0.0.1:8787',
      output,
      manifest,
      projects: [source.summary.id],
      token: 'capture-token',
      fetchImpl: source.fetchImpl,
    });
    const aliases = JSON.parse(await readFile(manifest, 'utf8'));
    assert.equal(report.native_zip_bytes_included, false);
    assert.equal(report.selected_project_projection, true);
    assert.deepEqual(report.project_ids, ['project-one']);
    assert(source.calls.every((call) => call.method === 'GET' && call.authorized));
    assert(
      source.calls.every(
        (call) => !call.path.includes('/artifacts/') && !/\/deliverables\//.test(call.path),
      ),
    );
    const native = aliases.routes.find(
      (route: { path: string }) => route.path === '/api/lab/runs/native-one/previews/assembly',
    );
    assert.deepEqual(await readFile(join(output, native.file)), source.bodies.assembly);
    assert.equal(native.headers.etag, '"' + sha256(source.bodies.assembly) + '"');
    assert.equal(native.headers['x-lab-preview'], 'inspection-only');
    assert.equal(native.headers['set-cookie'], undefined);
    const regions = aliases.routes.find((route: { path: string }) =>
      route.path.endsWith('/schematic/regions'),
    );
    assert.equal(
      JSON.parse(await readFile(join(output, regions.file), 'utf8')).index_sha256,
      '2'.repeat(64),
    );
    const list = aliases.routes.find(
      (route: { path: string }) => route.path === '/api/lab/projects',
    );
    const listData = JSON.parse(await readFile(join(output, list.file), 'utf8'));
    assert.deepEqual(
      listData.map((project: { id: string }) => project.id),
      ['project-one'],
    );
    for (const file of await readdir(join(output, 'snapshot'))) {
      const bytes = await readFile(join(output, 'snapshot', file));
      assert(!bytes.includes(Buffer.from('capture-token')));
      assert(!bytes.includes(Buffer.from('Do not publish this other project')));
      assert(!file.endsWith('.zip'));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('tampered native preview fails before replacing an existing private snapshot or writing an alias manifest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-tamper-'));
  try {
    const output = join(directory, 'out');
    await mkdir(join(output, 'snapshot'), { recursive: true });
    await writeFile(join(output, 'snapshot', 'preserved.txt'), 'previous verified capture');
    const source = fixture(true);
    await assert.rejects(
      capturePreview({
        api: 'http://127.0.0.1:8787',
        output,
        manifest: join(directory, 'aliases.json'),
        projects: [source.summary.id],
        fetchImpl: source.fetchImpl,
      }),
      /SHA-256\/ETag\/size/,
    );
    assert.equal(
      await readFile(join(output, 'snapshot', 'preserved.txt'), 'utf8'),
      'previous verified capture',
    );
    assert.deepEqual(await readdir(output), ['snapshot']);
    await assert.rejects(readFile(join(directory, 'aliases.json')));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('snapshot refuses manifest containment, unbound previews and current projects without a successful exact-version native run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-scope-'));
  try {
    const output = join(directory, 'out');
    const source = fixture();
    await assert.rejects(
      capturePreview({
        api: 'http://127.0.0.1:8787',
        output,
        manifest: join(output, '..not-outside', 'aliases.json'),
        projects: ['project-one'],
        fetchImpl: source.fetchImpl,
      }),
      /outside/,
    );
    const project = source.metadata.get('/projects/project-one') as { version: number };
    project.version = 2;
    await assert.rejects(
      capturePreview({
        api: 'http://127.0.0.1:8787',
        output,
        manifest: join(directory, 'aliases.json'),
        projects: ['project-one'],
        fetchImpl: source.fetchImpl,
      }),
      /successful native run/,
    );
    project.version = 1;
    const previews = source.metadata.get('/runs/native-one/previews') as {
      previews: { download_path: string }[];
    };
    previews.previews[0].download_path = '/runs/native-one/deliverables/design';
    await assert.rejects(
      capturePreview({
        api: 'http://127.0.0.1:8787',
        output,
        manifest: join(directory, 'aliases.json'),
        projects: ['project-one'],
        fetchImpl: source.fetchImpl,
      }),
      /preview path/,
    );
    assert(source.calls.every((call) => !/\/deliverables\//.test(call.path)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('only explicit source-study project IDs can capture real nonready document projects without inventing native runs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-study-'));
  try {
    const source = fixture();
    const study = {
      id: 'source-study',
      title: 'PDF reference',
      version: 1,
      latest_run_id: null,
      assessment: { status: 'unsupported' },
      request: {
        prompt: 'Source study',
        documents: [
          { id: 'neo-x2-wifi-source', title: 'actual-source.pdf', text: 'Actual source excerpt' },
        ],
      },
      runs: [],
    };
    (source.metadata.get('/projects') as unknown[]).push(study);
    source.metadata.set('/projects/source-study', study);
    const options = {
      api: 'http://127.0.0.1:8787',
      output: join(directory, 'out'),
      manifest: join(directory, 'aliases.json'),
      projects: ['project-one', 'source-study'],
      fetchImpl: source.fetchImpl,
    };
    await assert.rejects(capturePreview(options), /explicitly allowlisted/);
    const report = await capturePreview({ ...options, documentProjects: ['source-study'] });
    assert.equal(report.document_only_projects.length, 1);
    assert.equal(report.document_only_projects[0].native_runs, 0);
    assert.equal(report.document_only_projects[0].source_document_id, 'neo-x2-wifi-source');
    assert.equal(report.run_proofs.length, 1);
    const aliases = JSON.parse(await readFile(options.manifest, 'utf8'));
    const alias = aliases.routes.find(
      (route: { path: string }) => route.path === '/api/lab/projects/source-study',
    );
    assert.deepEqual(JSON.parse(await readFile(join(options.output, alias.file), 'utf8')).runs, []);
    study.assessment.status = 'ready';
    await assert.rejects(
      capturePreview({ ...options, documentProjects: ['source-study'] }),
      /explicitly allowlisted/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('independent reference capture binds the saved basis to the exact indexed release without fabricating a native run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-independent-'));
  try {
    const source = fixture();
    const text = 'Actual independent design basis, not a vendor internal schematic.';
    const project = {
      id: 'independent-design',
      title: 'Independent reference',
      version: 1,
      kind: 'reference_design',
      latest_run_id: null,
      assessment: null,
      runs: [],
      request: {
        prompt: 'Separate reference pipeline',
        documents: [{ id: 'neo-reference-design-basis', title: 'Design basis', text }],
      },
    };
    (source.metadata.get('/projects') as unknown[]).push(project);
    source.metadata.set('/projects/' + project.id, project);
    const output = join(directory, 'out');
    const assets = join(output, 'lab/neo-reference');
    await mkdir(assets, { recursive: true });
    const release = Buffer.from(
      JSON.stringify({
        source_basis: {
          document_id: 'neo-reference-design-basis',
          text,
          text_sha256: sha256(text),
        },
        qualification: {
          engineering_approved: false,
          manufacturing_ready: false,
          physical_validation: 'not_performed',
        },
      }),
    );
    await writeFile(join(assets, 'manifest.json'), release);
    await writeFile(join(assets, 'manifest.sha256'), sha256(release) + '\n');
    const options = {
      api: 'http://127.0.0.1:8787',
      output,
      manifest: join(directory, 'aliases.json'),
      projects: [project.id],
      referenceProjects: [project.id],
      fetchImpl: source.fetchImpl,
    };
    const report = await capturePreview(options);
    assert.equal(report.run_proofs.length, 0);
    assert.equal(report.independent_reference_projects[0].manifest_sha256, sha256(release));
    assert.equal(
      report.independent_reference_projects[0].execution,
      'reproducible-reference-pipeline',
    );
    project.request.documents[0].text = 'Different saved revision';
    await assert.rejects(capturePreview(options), /actual indexed design basis/);
    project.request.documents[0].text = text;
    await writeFile(join(assets, 'manifest.sha256'), '0'.repeat(64));
    await assert.rejects(capturePreview(options), /actual indexed design basis/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('explicit staged ZIPs remain separately consent-gated and bound to actual source hashes; tampered role bytes are rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-preview-exports-'));
  try {
    const source = fixture();
    const stage = join(directory, 'private-stage');
    await mkdir(stage);
    const artifact = {
      id: 'review-artifact',
      attempt_id: 'attempt-one',
      path: 'attempts/attempt-one/outputs/review.zip',
      sha256: 'e'.repeat(64),
      bytes: 256,
    };
    Object.assign(source.run, { result: { attempt_id: 'attempt-one' }, artifacts: [artifact] });
    const downloads = [];
    for (const id of ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug']) {
      const bytes = Buffer.concat([
        Buffer.from([80, 75, 3, 4]),
        Buffer.from('a-byte-bound-role-package-' + id),
      ]);
      await writeFile(join(stage, id + '.zip'), bytes);
      downloads.push({
        id,
        label: id,
        status: id === 'simulate' || id === 'schematic' ? 'partial' : 'available',
        detail: 'Actual staged role',
        file: id + '.zip',
        filename: 'board-factory-' + id + '.zip',
        bytes: bytes.byteLength,
        sha256: sha256(bytes),
      });
    }
    const candidate = {
      project_id: 'project-one',
      project_version: 1,
      run_id: 'native-one',
      design_revision: source.run.design_revision,
      input_hash: source.run.input_hash,
      attempt_id: 'attempt-one',
      artifact_id: artifact.id,
      sha256: artifact.sha256,
      bytes: artifact.bytes,
      downloads,
    };
    const staging = join(stage, 'exports.json');
    await writeFile(
      staging,
      JSON.stringify({
        version: 1,
        authorization: 'local-staging-browser-consent-required',
        candidates: [candidate],
      }),
    );
    const options = {
      api: 'http://127.0.0.1:8787',
      output: join(directory, 'out'),
      manifest: join(directory, 'aliases.json'),
      projects: ['project-one'],
      fetchImpl: source.fetchImpl,
      exports: staging,
    };
    const report = await capturePreview(options);
    assert.equal(report.native_zip_bytes_included, true);
    assert.equal(report.canonical_engine_approval_mutated, false);
    const aliases = JSON.parse(await readFile(options.manifest, 'utf8'));
    assert.equal(aliases.export_candidates.length, 1);
    for (const item of aliases.export_candidates[0].downloads) {
      assert.equal(item.path, '/api/lab/runs/native-one/preview-deliverables/' + item.id);
      assert(item.file.startsWith('snapshot/'));
      assert.equal(sha256(await readFile(join(options.output, item.file))), item.sha256);
      const route = aliases.routes.find((route: { path: string }) => route.path === item.path);
      assert.equal(route.file, item.file);
      assert.equal(route.headers.etag, '"' + item.sha256 + '"');
    }
    const canonical = aliases.routes.find(
      (route: { path: string }) => route.path === '/api/lab/runs/native-one/deliverables',
    );
    assert.equal(
      JSON.parse(await readFile(join(options.output, canonical.file), 'utf8')).roles[0]
        .download_path,
      '/runs/native-one/deliverables/design',
    );
    assert(
      source.calls.every(
        (call) => call.method === 'GET' && !call.path.includes('preview-deliverables'),
      ),
    );
    await writeFile(join(stage, 'design.zip'), 'changed local package');
    await assert.rejects(capturePreview(options), /size differs|changed after/);
    assert.equal(JSON.parse(await readFile(options.manifest, 'utf8')).export_candidates.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
