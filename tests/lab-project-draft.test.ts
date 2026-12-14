import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DRAFT_TTL_MS,
  DraftStorageError,
  MAX_DRAFT_BYTES,
  MAX_DRAFTS_PER_PROJECT,
  projectDraftKey,
  readProjectDrafts,
  removeProjectDraft,
  sameEditorDraft,
  selectProjectDrafts,
  writeProjectDraft,
  type EditorDraft,
  type StorageLike,
} from '../src/lab/project-draft';

const now = Date.parse('2026-12-14T12:00:00.000Z');

class MemoryStorage implements StorageLike {
  entries = new Map<string, string>();
  quotaExceeded = false;

  get length() {
    return this.entries.size;
  }
  key(index: number) {
    return [...this.entries.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.entries.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.quotaExceeded) throw new DOMException('Storage quota', 'QuotaExceededError');
    this.entries.set(key, value);
  }
  removeItem(key: string) {
    this.entries.delete(key);
  }
}

function draft(
  projectId = 'project-a',
  baseVersion = 1,
  changes: Partial<EditorDraft> = {},
): EditorDraft {
  return {
    projectId,
    baseVersion,
    title: 'Environmental controller',
    brief: 'A regulated 5 V STM32 sensor controller.',
    answers: { adc_max_v: '۳٫', cutoff_hz: '160..', pin_assignments: 'adc0=' },
    documents: [{ id: 'sensor', title: 'Sensor limits', text: 'Input signal 0–3 V.' }],
    updatedAt: new Date(now).toISOString(),
    ...changes,
  };
}

function putUnchecked(storage: MemoryStorage, key: string, value: unknown) {
  storage.setItem(key, JSON.stringify(value));
}

test('project navigation and reload retain raw unfinished text without mixing project drafts', () => {
  const storage = new MemoryStorage();
  const first = draft();
  const second = draft('project-b', 1, { title: 'Second controller', brief: '' });
  writeProjectDraft(storage, first, now);
  writeProjectDraft(storage, second, now);
  assert.deepEqual(readProjectDrafts(storage, 'project-a', now), { drafts: [first], issues: [] });
  assert.deepEqual(readProjectDrafts(storage, 'project-b', now), { drafts: [second], issues: [] });
  assert.equal(readProjectDrafts(storage, 'project-a', now).drafts[0].answers.cutoff_hz, '160..');
  assert.equal(
    readProjectDrafts(storage, 'project-a', now).drafts[0].answers.pin_assignments,
    'adc0=',
  );
});

test('newer server versions never automatically inherit an older local draft', () => {
  const storage = new MemoryStorage();
  const original = draft('project-a', 1, { updatedAt: new Date(now - 1000).toISOString() });
  const revised = draft('project-a', 2, { brief: 'Changed limits' });
  writeProjectDraft(storage, original, now);
  writeProjectDraft(storage, revised, now);
  const stored = readProjectDrafts(storage, 'project-a', now).drafts;
  assert.deepEqual(stored, [revised, original]);
  assert.deepEqual(selectProjectDrafts(stored, 2), { current: revised, conflicts: [original] });
  assert.deepEqual(selectProjectDrafts(stored, 3), {
    current: null,
    conflicts: [revised, original],
  });
});

test('a successful save can remove its accepted base version while preserving unresolved work', () => {
  const storage = new MemoryStorage();
  writeProjectDraft(storage, draft('project-a', 1), now);
  writeProjectDraft(storage, draft('project-a', 2), now);
  writeProjectDraft(storage, draft('project-b', 2), now);
  removeProjectDraft(storage, 'project-a', 2);
  assert.deepEqual(
    readProjectDrafts(storage, 'project-a', now).drafts.map((item) => item.baseVersion),
    [1],
  );
  assert.equal(readProjectDrafts(storage, 'project-b', now).drafts.length, 1);
  removeProjectDraft(storage, 'project-a', 2);
  assert.equal(storage.length, 2);
});

test('malformed, mismatched and oversized stored data is reported without restoring or deleting it', () => {
  const storage = new MemoryStorage();
  storage.setItem(projectDraftKey('project-a', 1), '{broken');
  putUnchecked(storage, projectDraftKey('project-a', 2), {
    formatVersion: 1,
    draft: draft('project-b', 2),
  });
  putUnchecked(storage, projectDraftKey('project-a', 3), {
    formatVersion: 1,
    draft: draft('project-a', 4),
  });
  putUnchecked(storage, projectDraftKey('project-a', 4), {
    formatVersion: 1,
    draft: draft('project-a', 4, { answers: Object.fromEntries([['__proto__', 'unsafe']]) }),
  });
  storage.setItem(projectDraftKey('project-a', 5), ' '.repeat(MAX_DRAFT_BYTES + 1));
  putUnchecked(storage, projectDraftKey('project-a', 6), {
    formatVersion: 2,
    draft: draft('project-a', 6),
  });
  const result = readProjectDrafts(storage, 'project-a', now);
  assert.deepEqual(result.drafts, []);
  assert.equal(result.issues.length, 6);
  assert(result.issues.every((issue) => issue.kind === 'invalid'));
  assert.equal(storage.length, 6, 'Read validation must not destroy recoverable raw data');
  assert.deepEqual(readProjectDrafts(storage, 'project-b', now), { drafts: [], issues: [] });
});

test('expired drafts are explicit and cannot displace a current draft or evade retention with future dates', () => {
  const storage = new MemoryStorage();
  const expired = draft('project-a', 1, {
    updatedAt: new Date(now - DRAFT_TTL_MS - 1).toISOString(),
  });
  putUnchecked(storage, projectDraftKey('project-a', 1), { formatVersion: 1, draft: expired });
  putUnchecked(storage, projectDraftKey('project-a', 2), {
    formatVersion: 1,
    draft: draft('project-a', 2, { updatedAt: new Date(now + 24 * 60 * 60 * 1000).toISOString() }),
  });
  writeProjectDraft(storage, draft('project-a', 3), now);
  const result = readProjectDrafts(storage, 'project-a', now);
  assert.deepEqual(
    result.drafts.map((item) => item.baseVersion),
    [3],
  );
  assert.deepEqual(result.issues.map((item) => item.kind).sort(), ['expired', 'invalid']);
  assert.throws(
    () => writeProjectDraft(storage, expired, now),
    (reason) => reason instanceof DraftStorageError && reason.code === 'invalid',
  );
});

test('the per-project active draft limit preserves all existing versions and permits replacing one', () => {
  const storage = new MemoryStorage();
  for (let version = 1; version <= MAX_DRAFTS_PER_PROJECT; version++)
    writeProjectDraft(storage, draft('project-a', version), now);
  assert.throws(
    () => writeProjectDraft(storage, draft('project-a', 6), now),
    (reason) => reason instanceof DraftStorageError && reason.code === 'limit',
  );
  assert.equal(storage.length, 5);
  writeProjectDraft(storage, draft('project-a', 2, { brief: 'An updated unfinished brief' }), now);
  assert.equal(
    selectProjectDrafts(readProjectDrafts(storage, 'project-a', now).drafts, 2).current?.brief,
    'An updated unfinished brief',
  );
  writeProjectDraft(storage, draft('project-b', 1), now);
  assert.equal(storage.length, 6, 'One project must not consume another project’s limit');
});

test('quota and blocked storage failures have actionable errors and never erase the prior draft', () => {
  const storage = new MemoryStorage();
  const original = draft();
  writeProjectDraft(storage, original, now);
  storage.quotaExceeded = true;
  assert.throws(
    () =>
      writeProjectDraft(storage, draft('project-a', 1, { brief: 'Unsaved changed brief' }), now),
    (reason) =>
      reason instanceof DraftStorageError &&
      reason.code === 'quota' &&
      reason.message.includes('Save the brief'),
  );
  assert.deepEqual(readProjectDrafts(storage, 'project-a', now).drafts, [original]);
  const blocked: StorageLike = {
    get length() {
      throw new DOMException('Denied', 'SecurityError');
    },
    key() {
      return null;
    },
    getItem() {
      return null;
    },
    setItem() {
      throw new DOMException('Denied', 'SecurityError');
    },
    removeItem() {
      throw new DOMException('Denied', 'SecurityError');
    },
  };
  assert.throws(
    () => readProjectDrafts(blocked, 'project-a', now),
    (reason) => reason instanceof DraftStorageError && reason.code === 'unavailable',
  );
  assert.throws(
    () => writeProjectDraft(blocked, draft(), now),
    (reason) => reason instanceof DraftStorageError && reason.code === 'unavailable',
  );
  assert.throws(
    () => removeProjectDraft(blocked, 'project-a', 1),
    (reason) => reason instanceof DraftStorageError && reason.code === 'unavailable',
  );
});

test('the serialized byte limit rejects an oversized draft before replacing existing work', () => {
  const storage = new MemoryStorage();
  const original = draft();
  writeProjectDraft(storage, original, now);
  const documents = [1, 2, 3].map((id) => ({
    id: 'source-' + id,
    title: 'Source ' + id,
    text: '\u0001'.repeat(20000),
  }));
  assert.throws(
    () => writeProjectDraft(storage, draft('project-a', 1, { documents }), now),
    (reason) =>
      reason instanceof DraftStorageError &&
      reason.code === 'invalid' &&
      reason.message.includes('256 KiB'),
  );
  assert.deepEqual(readProjectDrafts(storage, 'project-a', now).drafts, [original]);
});

test('raw equality ignores timestamps and object ordering while retaining partial text and document order', () => {
  const original = draft();
  const reordered = draft('different-project', 5, {
    updatedAt: new Date(now - 1000).toISOString(),
    answers: { pin_assignments: 'adc0=', cutoff_hz: '160..', adc_max_v: '۳٫' },
    documents: [{ text: 'Input signal 0–3 V.', title: 'Sensor limits', id: 'sensor' }],
  });
  assert(sameEditorDraft(original, reordered));
  assert(
    !sameEditorDraft(
      original,
      draft('project-a', 1, { answers: { ...original.answers, cutoff_hz: '160' } }),
    ),
  );
  const sources = [...original.documents, { id: 'power', title: 'Power', text: 'Regulated 5 V' }];
  assert(
    !sameEditorDraft(
      { ...original, documents: sources },
      { ...original, documents: [...sources].reverse() },
    ),
  );
});
