import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Save the actual independent design basis without pretending the STM32 pilot worker ran it. */
export async function importNeoReference({ input, output, api, fetchImpl = fetch }) {
  const origin = new URL(api);
  assert(['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname), 'Use the local lab API.');
  assert(
    ['http:', 'https:'].includes(origin.protocol) &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash,
  );
  const bytes = await readFile(input);
  const release = JSON.parse(bytes.toString('utf8'));
  const basis = release.source_basis;
  assert(
    basis?.document_id === 'neo-reference-design-basis' &&
      typeof basis.text === 'string' &&
      basis.text.length > 0 &&
      basis.text.length <= 20000,
  );
  const sha = (value) => createHash('sha256').update(value).digest('hex');
  assert.equal(sha(basis.text), basis.text_sha256, 'Design basis fingerprint differs.');
  assert.equal(release.qualification?.engineering_approved, false);
  assert.equal(release.qualification?.manufacturing_ready, false);
  assert.equal(release.qualification?.physical_validation, 'not_performed');
  const body = {
    title: 'NEO Independent Reference — Four-input microinverter',
    request: {
      prompt:
        'Develop an independent four-MPPT microinverter reference from the source datasheet targets: up to 2500 W with input-dependent derating, 16–55 V MPPT, 60 V absolute input limit, 18 A per tracker, nominal 230 V AC and configurable 50/60 Hz. Review actual native circuit/PCB candidates, idealized switching simulations and controller build/test evidence. This is a separate design, not the manufacturer internal circuit, and is not approved for fabrication, energization or grid connection. Its reproducible reference pipeline is distinct from the low-voltage STM32 pilot worker.',
      documents: [
        { id: basis.document_id, title: 'Independent reference design basis', text: basis.text },
      ],
    },
  };
  const endpoint = origin.href.replace(/\/$/, '');
  const call = async (path, method = 'GET', data) => {
    const response = await fetchImpl(endpoint + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });
    assert(response.ok, 'Independent project import failed: ' + response.status);
    return response.json();
  };
  let project;
  for (const item of await call('/projects')) {
    const candidate = await call('/projects/' + encodeURIComponent(item.id));
    const saved = candidate.request.documents.find((document) => document.id === basis.document_id);
    if (!saved) continue;
    assert.equal(
      saved.text,
      basis.text,
      'Saved design basis differs; review a new project revision explicitly.',
    );
    assert(!project, 'The independent design basis has duplicate projects.');
    project = candidate;
  }
  const created = !project;
  project ??= await call('/projects', 'POST', body);
  assert.equal(project.kind, 'reference_design');
  assert.equal(project.latest_run_id, null);
  assert.equal(project.runs.length, 0, 'This import cannot invent a pilot worker run.');
  const report = {
    status: 'passed',
    created,
    project_id: project.id,
    project_version: project.version,
    kind: project.kind,
    execution: 'reproducible-reference-pipeline',
    basis_text_sha256: basis.text_sha256,
    manifest_sha256: sha(bytes),
    native_runs: 0,
    engineering_approved: false,
    manufacturing_ready: false,
  };
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output, api = 'http://127.0.0.1:4173/api/lab'] = process.argv.slice(2);
  assert(
    input,
    'Usage: node scripts/lab/import-neo-reference.mjs MANIFEST_JSON REPORT_JSON [LOCAL_API_URL]',
  );
  console.log(JSON.stringify(await importNeoReference({ input, output, api }), null, 2));
}
