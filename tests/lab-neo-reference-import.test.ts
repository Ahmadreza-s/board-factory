import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importNeoReference } from '../scripts/lab/import-neo-reference.mjs';

test('independent import is idempotent and never queues or assesses a different native profile', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'neo-import-'));
  try {
    const input = join(directory, 'manifest.json');
    const text = 'Independent candidate with real qualification gates.';
    const release = {
      source_basis: {
        document_id: 'neo-reference-design-basis',
        text,
        text_sha256: createHash('sha256').update(text).digest('hex'),
      },
      qualification: {
        engineering_approved: false,
        manufacturing_ready: false,
        physical_validation: 'not_performed',
      },
    };
    await writeFile(input, JSON.stringify(release));
    const projects: {
      id: string;
      kind: string;
      version: number;
      latest_run_id: null;
      runs: unknown[];
      request: { documents: { id: string; text: string }[] };
    }[] = [];
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? 'GET';
      calls.push(method + ' ' + path);
      if (path === '/projects' && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        projects.push({
          ...body,
          id: 'independent-one',
          kind: 'reference_design',
          version: 1,
          latest_run_id: null,
          runs: [],
        });
        return Response.json(projects[0]);
      }
      if (path === '/projects') return Response.json(projects.map(({ id }) => ({ id })));
      if (path === '/projects/independent-one') return Response.json(projects[0]);
      return new Response('Unexpected side effect', { status: 500 });
    };
    const options = { input, api: 'http://127.0.0.1', fetchImpl };
    assert.equal((await importNeoReference(options)).created, true);
    assert.equal((await importNeoReference(options)).created, false);
    assert.equal(calls.filter((call) => call.startsWith('POST')).length, 1);
    assert(calls.every((call) => !/assess|plan|runs|approve/.test(call)));
    projects[0].request.documents[0].text = 'Changed basis';
    await assert.rejects(importNeoReference(options), /Saved design basis differs/);
    release.source_basis.text = 'Tampered release';
    await writeFile(input, JSON.stringify(release));
    await assert.rejects(importNeoReference(options), /fingerprint differs/);
    await assert.rejects(
      importNeoReference({ ...options, api: 'https://example.com' }),
      /local lab/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
