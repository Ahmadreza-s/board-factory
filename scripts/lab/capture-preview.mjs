import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const previewTypes = {
  schematic: ['image/svg+xml', 'svg'],
  pcb: ['image/svg+xml', 'svg'],
  pcb_back: ['image/svg+xml', 'svg'],
  mechanical: ['model/stl', 'stl'],
  assembly: ['model/gltf-binary', 'glb'],
};
const identifier = /^[A-Za-z0-9_.:-]{1,128}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const byteLimit = 12 * 1024 * 1024;
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
function same(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}
function contentType(value) {
  return (value || '').split(';')[0].trim().toLowerCase();
}
async function boundedBytes(response) {
  const length = Number(response.headers.get('content-length'));
  ensure(!Number.isFinite(length) || length <= byteLimit, 'A snapshot response exceeds 12 MiB.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > byteLimit) throw new Error('A snapshot response exceeds 12 MiB.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
function sameRun(source, run) {
  return (
    source?.id === run.id &&
    source.project_id === run.project_id &&
    source.project_version === run.project_version &&
    source.input_hash === run.input_hash &&
    source.design_revision === run.design_revision
  );
}

/** Capture actual GET responses into private encryption inputs. There is no live API fallback. */
export async function capturePreview({
  api,
  output,
  manifest,
  projects,
  token = '',
  fetchImpl = fetch,
  exports: exportManifest,
  documentProjects = [],
  referenceProjects = [],
}) {
  const origin = new URL(api);
  ensure(
    ['http:', 'https:'].includes(origin.protocol) &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash,
    'Use a direct lab API URL without embedded credentials or query parameters.',
  );
  ensure(
    Array.isArray(projects) &&
      projects.length > 0 &&
      projects.length <= 20 &&
      new Set(projects).size === projects.length &&
      projects.every((id) => identifier.test(id)),
    'Provide 1–20 distinct actual project IDs.',
  );
  const outputPath = resolve(output);
  const manifestPath = resolve(manifest);
  const manifestRelative = relative(outputPath, manifestPath);
  ensure(
    manifestRelative.startsWith('..' + sep) || isAbsolute(manifestRelative),
    'Keep the private alias manifest outside the static application output directory.',
  );
  const staging = resolve(outputPath, '.preview-snapshot-' + randomUUID());
  const routes = [];
  const files = [];
  const sourceDigests = {};
  const runProofs = [];
  const documentProofs = [];
  const exportCandidates = [];
  const selected = new Set(projects);
  ensure(
    Array.isArray(documentProjects) &&
      new Set(documentProjects).size === documentProjects.length &&
      documentProjects.every((id) => selected.has(id)),
    'Document-only project exceptions must be explicitly selected project IDs.',
  );
  const documentOnly = new Set(documentProjects);
  ensure(
    Array.isArray(referenceProjects) &&
      new Set(referenceProjects).size === referenceProjects.length &&
      referenceProjects.every((id) => selected.has(id) && !documentOnly.has(id)),
    'Independent reference exceptions must be distinct explicitly selected projects.',
  );
  const independentReferences = new Set(referenceProjects);
  const referenceProofs = [];
  let stagedExports = { candidates: [] };
  let exportRoot;
  if (exportManifest) {
    const sourcePath = await realpath(exportManifest);
    ensure(
      (await lstat(sourcePath)).size <= 2 * 1024 * 1024,
      'The private export staging manifest exceeds its limit.',
    );
    stagedExports = JSON.parse(await readFile(sourcePath, 'utf8'));
    ensure(
      stagedExports.version === 1 &&
        stagedExports.authorization === 'local-staging-browser-consent-required' &&
        Array.isArray(stagedExports.candidates) &&
        stagedExports.candidates.length > 0 &&
        stagedExports.candidates.length <= 20 &&
        new Set(stagedExports.candidates.map((item) => item.run_id)).size ===
          stagedExports.candidates.length &&
        stagedExports.candidates.every((item) => selected.has(item.project_id)),
      'Use an explicitly authorized local export staging manifest bound to the selected projects.',
    );
    exportRoot = dirname(sourcePath);
  }
  const base = origin.href.replace(/\/$/, '');
  let sequence = 0;
  await mkdir(staging, { recursive: true });
  async function get(path) {
    ensure(
      path.startsWith('/') && !path.includes('..') && !path.includes('\\'),
      'The snapshot route is invalid.',
    );
    const response = await fetchImpl(base + path, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    ensure(
      response.status === 200,
      'A required lab GET response was unavailable (' + path + ', HTTP ' + response.status + ').',
    );
    const bytes = await boundedBytes(response);
    const headers = Object.fromEntries(
      ['content-type', 'etag', 'x-lab-preview', 'content-disposition']
        .filter((name) => response.headers.has(name))
        .map((name) => [name, response.headers.get(name)]),
    );
    return { path, bytes, headers, sha256: sha256(bytes) };
  }
  async function save(response, extension = 'json') {
    const url = new URL(response.path, 'https://snapshot.invalid');
    url.searchParams.sort();
    const logical = '/api/lab' + url.pathname + url.search;
    ensure(
      !routes.some((route) => route.path === logical),
      'The snapshot contains a duplicate route.',
    );
    const filename = String(++sequence).padStart(3, '0') + '.' + extension;
    await writeFile(resolve(staging, filename), response.bytes);
    const route = {
      path: logical,
      file: 'snapshot/' + filename,
      status: 200,
      headers: response.headers,
    };
    routes.push(route);
    files.push({
      path: logical,
      file: 'snapshot/' + filename,
      bytes: response.bytes.byteLength,
      sha256: response.sha256,
    });
    return route;
  }
  async function json(path, { store = true } = {}) {
    const response = await get(path);
    ensure(
      contentType(response.headers['content-type']) === 'application/json',
      'A lab metadata route did not return JSON.',
    );
    let value;
    try {
      value = JSON.parse(response.bytes.toString('utf8'));
    } catch {
      throw new Error('A lab metadata route returned invalid JSON.');
    }
    sourceDigests[path] = response.sha256;
    if (store) await save(response);
    return { value, response };
  }
  try {
    for (const path of ['/health', '/capabilities', '/skills', '/project-templates'])
      await json(path);
    const list = await json('/projects', { store: false });
    ensure(Array.isArray(list.value), 'The project list is invalid.');
    const summaries = list.value.filter((project) => selected.has(project.id));
    ensure(
      summaries.length === projects.length,
      'At least one requested project was not present in the actual lab.',
    );
    const projectedList = Buffer.from(JSON.stringify(summaries));
    await save({
      ...list.response,
      bytes: projectedList,
      sha256: sha256(projectedList),
      headers: { 'content-type': 'application/json', etag: '"' + sha256(projectedList) + '"' },
    });
    for (const summary of summaries) {
      const id = summary.id;
      const projectPath = '/projects/' + encodeURIComponent(id);
      const project = (await json(projectPath)).value;
      ensure(
        project?.id === id && Array.isArray(project.runs) && Number.isInteger(project.version),
        'A captured project has an invalid identity.',
      );
      const latest = project.runs.find((run) => run.id === project.latest_run_id);
      if (project.runs.length === 0 && independentReferences.has(id)) {
        const source = project.request?.documents?.find(
          (item) => item.id === 'neo-reference-design-basis',
        );
        const releasePath = resolve(outputPath, 'lab/neo-reference/manifest.json');
        const releaseBytes = await readFile(releasePath);
        const release = JSON.parse(releaseBytes.toString('utf8'));
        const releaseSha = sha256(releaseBytes);
        const expectedSha = (
          await readFile(resolve(outputPath, 'lab/neo-reference/manifest.sha256'), 'utf8')
        )
          .trim()
          .split(/\s+/)[0];
        ensure(
          project.kind === 'reference_design' &&
            project.latest_run_id === null &&
            source &&
            typeof source.text === 'string' &&
            !!source.text.trim() &&
            release.source_basis?.document_id === source.id &&
            release.source_basis?.text_sha256 === sha256(Buffer.from(source.text)) &&
            release.source_basis?.text === source.text &&
            releaseSha === expectedSha &&
            release.qualification?.engineering_approved === false &&
            release.qualification?.manufacturing_ready === false &&
            release.qualification?.physical_validation === 'not_performed',
          'An independent reference must match its actual indexed design basis and pending qualification.',
        );
        referenceProofs.push({
          project_id: id,
          project_version: project.version,
          native_runs: 0,
          execution: 'reproducible-reference-pipeline',
          source_document_id: source.id,
          source_text_sha256: sha256(Buffer.from(source.text)),
          manifest_sha256: releaseSha,
        });
      } else if (project.runs.length === 0) {
        const source = project.request?.documents?.find((item) => item.id === 'neo-x2-wifi-source');
        ensure(
          documentOnly.has(id) &&
            project.latest_run_id === null &&
            project.assessment &&
            project.assessment.status !== 'ready' &&
            source &&
            typeof source.title === 'string' &&
            !!source.title.trim() &&
            typeof source.text === 'string' &&
            !!source.text.trim(),
          'A project without native runs must be an explicitly allowlisted, nonready PDF source study.',
        );
        documentProofs.push({
          project_id: id,
          project_version: project.version,
          assessment_status: project.assessment.status,
          native_runs: 0,
          source_document_id: source.id,
          source_title: source.title,
          source_text_sha256: sha256(Buffer.from(source.text)),
        });
      } else
        ensure(
          !documentOnly.has(id) &&
            !independentReferences.has(id) &&
            latest &&
            latest.status === 'succeeded' &&
            latest.project_version === project.version,
          'Every native preview project needs a successful native run for its current saved revision.',
        );
      const seen = new Set();
      for (const embedded of project.runs) {
        ensure(
          identifier.test(embedded.id) && !seen.has(embedded.id),
          'A captured run ID is invalid or duplicated.',
        );
        seen.add(embedded.id);
        const runPath = '/runs/' + encodeURIComponent(embedded.id);
        const run = (await json(runPath)).value;
        ensure(
          sameRun(embedded, run) && run.project_id === id && digestPattern.test(run.input_hash),
          'A run does not match its actual project/source revision.',
        );
        const staged = stagedExports.candidates.find((item) => item.run_id === run.id);
        if (staged) {
          const artifact = run.artifacts?.find((item) => item.id === staged.artifact_id);
          ensure(
            run.status === 'succeeded' &&
              staged.project_id === id &&
              staged.project_version === run.project_version &&
              staged.design_revision === run.design_revision &&
              staged.input_hash === run.input_hash &&
              staged.attempt_id === run.result?.attempt_id &&
              artifact &&
              artifact.attempt_id === staged.attempt_id &&
              artifact.path.endsWith('/outputs/review.zip') &&
              artifact.sha256 === staged.sha256 &&
              artifact.bytes === staged.bytes &&
              digestPattern.test(staged.sha256) &&
              Array.isArray(staged.downloads) &&
              staged.downloads.length === 5 &&
              new Set(staged.downloads.map((item) => item.id)).size === 5,
            'The staged export source differs from the exact captured native package.',
          );
          const candidate = {
            project_id: id,
            project_version: run.project_version,
            run_id: run.id,
            design_revision: run.design_revision,
            input_hash: run.input_hash,
            attempt_id: staged.attempt_id,
            artifact_id: staged.artifact_id,
            sha256: staged.sha256,
            bytes: staged.bytes,
            downloads: [],
          };
          for (const item of staged.downloads) {
            ensure(
              ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'].includes(item.id) &&
                ['available', 'partial'].includes(item.status) &&
                typeof item.label === 'string' &&
                typeof item.detail === 'string' &&
                typeof item.file === 'string' &&
                !item.file.includes('..') &&
                !item.file.includes('\\') &&
                !isAbsolute(item.file) &&
                /^[A-Za-z0-9_. -]+\.zip$/.test(item.filename) &&
                Number.isSafeInteger(item.bytes) &&
                item.bytes >= 22 &&
                item.bytes <= 64 * 1024 * 1024 &&
                digestPattern.test(item.sha256),
              'A staged role ZIP has invalid identity or scope.',
            );
            const file = resolve(exportRoot, item.file);
            const actual = await realpath(file);
            ensure(
              actual.startsWith(exportRoot + sep) &&
                !(await lstat(file)).isSymbolicLink() &&
                (await lstat(actual)).size === item.bytes,
              'The staged ZIP path or size differs from the authorized release.',
            );
            const bytes = await readFile(actual);
            ensure(
              bytes.byteLength === item.bytes &&
                sha256(bytes) === item.sha256 &&
                bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4])),
              'The staged native role ZIP changed after local authorization.',
            );
            const path = runPath + '/preview-deliverables/' + item.id;
            const route = await save(
              {
                path,
                bytes,
                sha256: item.sha256,
                headers: {
                  'content-type': 'application/zip',
                  etag: '"' + item.sha256 + '"',
                  'content-disposition': 'attachment; filename="' + item.filename + '"',
                },
              },
              'zip',
            );
            candidate.downloads.push({
              id: item.id,
              label: item.label,
              status: item.status,
              detail: item.detail,
              path: route.path,
              file: route.file,
              filename: item.filename,
              bytes: item.bytes,
              sha256: item.sha256,
            });
          }
          exportCandidates.push(candidate);
        }
        await json(runPath + '/events?after=0');
        await json(runPath + '/brief');
        await json(runPath + '/plan');
        const delivery = (await json(runPath + '/deliverables')).value;
        ensure(
          delivery?.run_id === run.id && delivery.design_revision === run.design_revision,
          'Deliverable metadata belongs to another native run.',
        );
        const previews = (await json(runPath + '/previews')).value;
        ensure(
          previews?.run_id === run.id &&
            previews.project_id === id &&
            previews.project_version === run.project_version &&
            previews.design_revision === run.design_revision &&
            Array.isArray(previews.previews),
          'Inspection metadata belongs to another native source.',
        );
        const kinds = new Set();
        for (const item of previews.previews) {
          ensure(
            Object.hasOwn(previewTypes, item.kind) &&
              !kinds.has(item.kind) &&
              item.inspection_only === true,
            'A native inspection descriptor is invalid.',
          );
          kinds.add(item.kind);
          if (!item.available) continue;
          ensure(
            item.download_path === runPath + '/previews/' + item.kind &&
              digestPattern.test(item.sha256) &&
              Number.isSafeInteger(item.bytes) &&
              item.bytes > 0 &&
              item.bytes <= byteLimit &&
              item.media_type === previewTypes[item.kind][0],
            'A native preview path, size or media type is invalid.',
          );
          const response = await get(item.download_path);
          ensure(
            response.bytes.byteLength === item.bytes &&
              response.sha256 === item.sha256 &&
              response.headers.etag === '"' + item.sha256 + '"' &&
              response.headers['x-lab-preview'] === 'inspection-only' &&
              contentType(response.headers['content-type']) === item.media_type,
            'Native inspection bytes differ from their recorded SHA-256/ETag/size.',
          );
          await save(response, previewTypes[item.kind][1]);
          if (item.kind === 'schematic' && item.regions) {
            const regions = await json(runPath + '/previews/schematic/regions');
            ensure(
              same(regions.value, item.regions) &&
                regions.response.headers.etag === '"' + regions.response.sha256 + '"' &&
                regions.value.preview_sha256 === item.sha256 &&
                regions.value.run_id === run.id &&
                regions.value.project_id === id &&
                regions.value.project_version === run.project_version &&
                regions.value.design_revision === run.design_revision &&
                digestPattern.test(regions.value.index_sha256) &&
                digestPattern.test(regions.value.schematic_sha256),
              'The native schematic focus envelope differs from its indexed source.',
            );
          }
        }
        ensure(
          kinds.size === Object.keys(previewTypes).length,
          'The inspection descriptor list is incomplete.',
        );
        if (run.id === latest?.id) {
          ensure(
            previews.previews.every((item) => item.available) &&
              previews.previews.some((item) => item.kind === 'schematic' && item.regions),
            'Current preview projects require all native views and source-backed schematic regions.',
          );
        }
        runProofs.push({
          project_id: id,
          project_version: run.project_version,
          run_id: run.id,
          input_hash: run.input_hash,
          design_revision: run.design_revision,
          package_sha256: delivery.package_sha256,
          previews: previews.previews.map(({ kind, available, sha256, bytes, regions }) => ({
            kind,
            available,
            sha256,
            bytes,
            region_index_sha256: regions?.index_sha256 ?? null,
          })),
        });
      }
      const final = (await json(projectPath, { store: false })).value;
      ensure(
        same(final, project),
        'The project changed during capture. Freeze source/reviews and capture again.',
      );
    }
    ensure(
      exportCandidates.length === stagedExports.candidates.length,
      'At least one staged native export was not bound to a captured run.',
    );
    const snapshotDirectory = resolve(outputPath, 'snapshot');
    await rm(snapshotDirectory, { recursive: true, force: true });
    await rename(staging, snapshotDirectory);
    await mkdir(dirname(manifestPath), { recursive: true });
    const aliasManifest = {
      version: 1,
      routes,
      ...(exportCandidates.length ? { export_candidates: exportCandidates } : {}),
    };
    const report = {
      schema_version: 1,
      mode: 'protected-read-only-snapshot',
      captured_at: new Date().toISOString(),
      project_ids: summaries.map(({ id }) => id),
      selected_project_projection: list.value.length !== summaries.length,
      run_proofs: runProofs,
      document_only_projects: documentProofs,
      independent_reference_projects: referenceProofs,
      export_candidates: exportCandidates,
      files,
      source_response_sha256: sourceDigests,
      native_zip_bytes_included: exportCandidates.length > 0,
      canonical_engine_approval_mutated: false,
    };
    await writeFile(manifestPath, JSON.stringify(aliasManifest, null, 2) + '\n');
    await writeFile(manifestPath + '.report.json', JSON.stringify(report, null, 2) + '\n');
    return report;
  } catch (reason) {
    await rm(staging, { recursive: true, force: true });
    throw reason;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    ensure(
      [
        '--api',
        '--output',
        '--manifest',
        '--projects',
        '--exports',
        '--document-projects',
        '--reference-projects',
      ].includes(args[index]) && args[index + 1],
      'Use --api URL --output PRIVATE_OUT --manifest PRIVATE_MANIFEST --projects ids [--exports PRIVATE_EXPORTS.json] [--document-projects ids] [--reference-projects ids].',
    );
    options[args[index].slice(2)] = args[index + 1];
  }
  ensure(
    options.api && options.output && options.manifest && options.projects,
    'Use --api URL --output PRIVATE_OUT --manifest PRIVATE_MANIFEST --projects id1,id2,id3,id4.',
  );
  const report = await capturePreview({
    ...options,
    projects: options.projects.split(','),
    documentProjects: options['document-projects']?.split(',') ?? [],
    referenceProjects: options['reference-projects']?.split(',') ?? [],
    token: process.env.BOARD_FACTORY_LAB_TOKEN || '',
  });
  console.log(
    'Captured ' +
      report.project_ids.length +
      ' actual projects and ' +
      report.run_proofs.length +
      ' native run histories; ' +
      report.export_candidates.length +
      ' explicitly staged candidate releases. Canonical engine approvals unchanged.',
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch((reason) => {
    console.error(reason instanceof Error ? reason.message : 'The private preview capture failed.');
    process.exitCode = 1;
  });
