import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildNeoReferenceZip } from '../src/lab/neo-reference-zip';

test('binary native files roundtrip through an independent ZIP reader with CRC verification', () => {
  const files = [
    { path: 'cad/controller.kicad_pcb', bytes: new TextEncoder().encode('(kicad_pcb)') },
    { path: 'models/assembly.glb', bytes: Uint8Array.from({ length: 4096 }, (_, i) => i % 256) },
    {
      path: 'models/TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step',
      bytes: new TextEncoder().encode('ISO-10303-21;\nEND-ISO-10303-21;'),
    },
    { path: 'EMPTY.txt', bytes: new Uint8Array() },
  ];
  const archive = buildNeoReferenceZip(files);
  assert.deepEqual(archive, buildNeoReferenceZip([...files].reverse()));
  const check = spawnSync(
    'python3',
    [
      '-c',
      'import sys,io,zipfile,json,hashlib; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; print(json.dumps({i.filename:hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist()}))',
    ],
    { input: archive, encoding: 'utf8' },
  );
  assert.equal(check.status, 0, check.stderr);
  assert.deepEqual(
    JSON.parse(check.stdout),
    Object.fromEntries(
      files.map((file) => [file.path, createHash('sha256').update(file.bytes).digest('hex')]),
    ),
  );
});

test('delivery ZIP rejects traversal, aliases, control characters and duplicate names', () => {
  const bytes = new Uint8Array([1]);
  for (const path of [
    '../outside',
    '/absolute',
    'a/./b',
    'a//b',
    'a\\b',
    'a\nb',
    'a?b',
    'a#b',
    'a%2fb',
  ])
    assert.throws(() => buildNeoReferenceZip([{ path, bytes }]));
  assert.throws(() => buildNeoReferenceZip([]));
  assert.throws(() =>
    buildNeoReferenceZip([{ path: 'shared.bin', bytes: new Uint8Array(new SharedArrayBuffer(8)) }]),
  );
  assert.throws(() =>
    buildNeoReferenceZip([
      { path: 'A.txt', bytes },
      { path: 'a.txt', bytes },
    ]),
  );
});
