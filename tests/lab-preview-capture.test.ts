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
