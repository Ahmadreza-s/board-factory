import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

/** Import a reviewed source brief without inventing a supported native design. */
export async function importReferenceProject({ api, input, output, fetchImpl = fetch }) {
  const origin = new URL(api);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use the local lab API.');
  assert(
    ['http:', 'https:'].includes(origin.protocol) &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash,
  );
  const body = JSON.parse(await readFile(input, 'utf8'));
  assert(typeof body.title === 'string' && body.title.length <= 120);
  assert(typeof body.request?.prompt === 'string' && body.request.prompt.length <= 12000);
  assert(Array.isArray(body.request.documents) && body.request.documents.length > 0);
  const source = body.request.documents.find((document) => document.id === 'neo-x2-wifi-source');
  assert(
    source &&
      typeof source.text === 'string' &&
      source.text.length > 0 &&
      source.text.length <= 20000,
  );
  const endpoint = origin.href.replace(/\/$/, '');
  const call = async (path, method = 'GET', data) => {
    const response = await fetchImpl(endpoint + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
    });
    assert(response.ok, 'Local project import failed: ' + response.status);
    return response.json();
  };
  const summaries = await call('/projects');
  let project;
  for (const summary of summaries) {
    const candidate = await call('/projects/' + encodeURIComponent(summary.id));
    const existing = candidate.request.documents?.find((document) => document.id === source.id);
    if (!existing) continue;
    assert.equal(
      existing.text,
      source.text,
      'Existing source differs; review the new document as a separate revision.',
    );
    assert(!project, 'Multiple projects already use this reference source.');
    project = candidate;
  }
  const created = !project;
  if (!project) project = await call('/projects', 'POST', body);
  if (!project.assessment) {
    await call('/projects/' + encodeURIComponent(project.id) + '/assess', 'POST', {});
    project = await call('/projects/' + encodeURIComponent(project.id));
  }
  assert.notEqual(
    project.assessment.status,
    'ready',
    'A microinverter study must not become a supported STM32 native design.',
  );
  assert.equal(project.runs.length, 0, 'Reference import must not generate a native run.');
  const result = {
    status: 'passed',
    created,
    project_id: project.id,
    title: project.title,
    version: project.version,
    assessment_status: project.assessment.status,
    native_runs: 0,
    source_document_id: source.id,
    source_text_sha256: createHash('sha256').update(source.text).digest('hex'),
  };
  if (output) await writeFile(output, JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output, api = 'http://127.0.0.1:4173/api/lab'] = process.argv.slice(2);
  assert(
    input,
    'Usage: node scripts/lab/import-reference-project.mjs INPUT_JSON REPORT_JSON [LOCAL_API_URL]',
  );
  console.log(JSON.stringify(await importReferenceProject({ api, input, output }), null, 2));
}
