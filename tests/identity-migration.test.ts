import test from 'node:test';
import assert from 'node:assert/strict';
import { readStored } from '../src/lib/persistence';
import { sampleProject, projectFile, readProject } from '../src/lib/project';
import { normalizeCircuit } from '../src/lib/labs/circuit-lab';
import { readCircuit, serializeCircuit } from '../src/lib/labs/circuit-document';
import {
  datasetJson,
  parseDataset,
  syntheticMeasurements,
  emptyBoard,
} from '../src/lib/learning/feedback';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

test('rebrand copies validated saved work and training stamps without deleting backups or replacing current work', () => {
  const oldKey = 'previous-workbench.studio.en.v2',
    key = 'board-factory.studio.en.v2';
  const saved = {
    active: 'custom',
    projects: [{ ...sampleProject(), id: 'custom', notes: 'Keep these measurements' }],
  };
  const storage = memoryStorage({
    ['broken.studio.en.v2']: 'invalid JSON',
    [oldKey]: JSON.stringify(saved),
  });
  assert.deepEqual(readStored(storage, key, '.studio.en.v2', JSON.parse), saved);
  assert.deepEqual(JSON.parse(storage.getItem(key)!), saved);
  assert.equal(storage.getItem(oldKey), JSON.stringify(saved));
  storage.setItem(oldKey, JSON.stringify({ projects: [] }));
  assert.deepEqual(
    readStored(storage, key, '.studio.en.v2', JSON.parse),
    saved,
    'An existing current workspace wins',
  );

  const feedback = 'previous-workbench.feedback.1',
    next = 'board-factory.feedback.1',
    records = syntheticMeasurements('custom', 'output', emptyBoard);
  storage.setItem(
    feedback,
    datasetJson(records).replace('board-factory-feedback', 'previous-workbench-feedback'),
  );
  storage.setItem(feedback + '.training.custom.output.measured', 'dataset-hash');
  assert.deepEqual(
    readStored(
      storage,
      next,
      '.feedback.1',
      (text) => parseDataset(JSON.parse(text)),
      (rows) => datasetJson(rows),
    ),
    records,
  );
  assert.equal(JSON.parse(storage.getItem(next)!).format, 'board-factory-feedback');
  assert.equal(storage.getItem(next + '.training.custom.output.measured'), 'dataset-hash');
  assert.notEqual(storage.getItem(feedback), null);
  storage.setItem(key, 'invalid JSON');
  assert.throws(
    () => readStored(storage, key, '.studio.en.v2', JSON.parse),
    SyntaxError,
    'Corrupt current data is reported instead of silently replacing it',
  );
});

test('earlier exports import by document kind and validated schema; new exports use the current product name', () => {
  const project = sampleProject();
  project.notes = 'Preserve custom work';
  const exported = projectFile(project),
    legacy = exported.replace('board-factory-project', 'previous-workbench-project');
  assert.equal(JSON.parse(exported).format, 'board-factory-project');
  assert.deepEqual(readProject(legacy), readProject(exported));
  assert.throws(() => readProject(legacy.replace('"version": 2', '"version": 3')), /version 2/);
  assert.throws(
    () =>
      readProject(
        JSON.stringify({ format: 'previous-workbench-project', version: 2, project: {} }),
      ),
    /supported/,
  );

  const circuit = normalizeCircuit(null),
    placements = { R1: { x: 15.3, y: 6.4, rotation: 90 as const } };
  const circuitFile = serializeCircuit(circuit, placements);
  assert.equal(JSON.parse(circuitFile).format, 'board-factory-circuit');
  assert.deepEqual(
    readCircuit(circuitFile.replace('board-factory-circuit', 'previous-workbench-circuit')),
    { circuit, placements },
  );
  assert.throws(
    () => readCircuit(circuitFile.replace('"version": 1', '"version": 2')),
    /circuit JSON/,
  );
  assert.throws(
    () => readCircuit(circuitFile.replace('board-factory-circuit', 'previous-workbench-feedback')),
    /circuit JSON/,
  );
});

test('previous saved work remains readable when the new namespace cannot be written', () => {
  const saved = { notes: 'Keep my work' },
    storage = memoryStorage({ 'previous-workbench.studio.en.v2': JSON.stringify(saved) });
  storage.setItem = () => {
    throw new DOMException('Storage is full', 'QuotaExceededError');
  };
  assert.deepEqual(
    readStored(storage, 'board-factory.studio.en.v2', '.studio.en.v2', JSON.parse),
    saved,
  );
});
