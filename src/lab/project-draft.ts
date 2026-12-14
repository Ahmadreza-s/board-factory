import type { SourceDocument } from './engine-contracts.generated';

export type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

/** Raw editor values, including incomplete or temporarily invalid answer text. */
export interface EditorDraft {
  projectId: string;
  baseVersion: number;
  title: string;
  brief: string;
  answers: Record<string, string>;
  documents: SourceDocument[];
  updatedAt: string;
}

export interface DraftIssue {
  kind: 'invalid' | 'expired' | 'limit';
  key: string;
  message: string;
}

export interface ProjectDrafts {
  drafts: EditorDraft[];
  issues: DraftIssue[];
}

export const MAX_DRAFT_BYTES = 256 * 1024;
export const MAX_DRAFTS_PER_PROJECT = 5;
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const namespace = 'board-factory:editor-draft:v1:';
const maximumClockDriftMs = 5 * 60 * 1000;
const answerFields = new Set([
  'supply_v',
  'adc_min_v',
  'adc_max_v',
  'adc_channels',
  'cutoff_hz',
  'cutoff_tolerance_pct',
  'uart_baud',
  'width_mm',
  'height_mm',
  'sample_rate_hz',
  'sensor_current_ma',
  'pin_assignments',
]);

export class DraftStorageError extends Error {
  constructor(
    readonly code: 'unavailable' | 'quota' | 'limit' | 'invalid',
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'DraftStorageError';
  }
}

function validProjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
}

function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function assertIdentity(projectId: string, version?: number) {
  if (!validProjectId(projectId) || (version !== undefined && !validVersion(version)))
    throw new DraftStorageError('invalid', 'The local draft has an invalid project or version.');
}

function projectPrefix(projectId: string) {
  assertIdentity(projectId);
  return namespace + encodeURIComponent(projectId) + ':';
}

export function projectDraftKey(projectId: string, baseVersion: number): string {
  assertIdentity(projectId, baseVersion);
  return projectPrefix(projectId) + baseVersion;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}

function text(value: unknown, maximumLength: number, minimumLength = 0): value is string {
  return (
    typeof value === 'string' && value.length >= minimumLength && value.length <= maximumLength
  );
}

function validDocument(value: unknown): value is SourceDocument {
  return (
    record(value) &&
    exactKeys(value, ['id', 'title', 'text']) &&
    text(value.id, 128, 1) &&
    /^[A-Za-z0-9_.:-]+$/.test(value.id) &&
    text(value.title, 200, 1) &&
    text(value.text, 20000, 1)
  );
}

function validDraft(value: unknown): value is EditorDraft {
  return (
    record(value) &&
    exactKeys(value, [
      'projectId',
      'baseVersion',
      'title',
      'brief',
      'answers',
      'documents',
      'updatedAt',
    ]) &&
    validProjectId(value.projectId) &&
    validVersion(value.baseVersion) &&
    text(value.title, 120) &&
    text(value.brief, 12000) &&
    record(value.answers) &&
    Object.entries(value.answers).every(
      ([key, answer]) => answerFields.has(key) && text(answer, 1000),
    ) &&
    Array.isArray(value.documents) &&
    value.documents.length <= 5 &&
    value.documents.every(validDocument) &&
    new Set(value.documents.map((document) => document.id)).size === value.documents.length &&
    text(value.updatedAt, 40, 1) &&
    Number.isFinite(Date.parse(value.updatedAt))
  );
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

function unavailable(reason: unknown): never {
  if (reason instanceof DraftStorageError) throw reason;
  throw new DraftStorageError(
    'unavailable',
    'Local draft storage is unavailable. Save the brief before leaving this project.',
    reason,
  );
}

/** Reads only this project's drafts. Invalid/expired data is reported, never restored or deleted. */
export function readProjectDrafts(
  storage: StorageLike,
  projectId: string,
  nowMs = Date.now(),
): ProjectDrafts {
  const prefix = projectPrefix(projectId);
  const drafts: EditorDraft[] = [];
  const issues: DraftIssue[] = [];
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const payload = storage.getItem(key);
      if (payload === null) continue;
      let draft: EditorDraft;
      try {
        if (payload.length > MAX_DRAFT_BYTES || byteLength(payload) > MAX_DRAFT_BYTES)
          throw new Error('oversized');
        const parsed: unknown = JSON.parse(payload);
        if (
          !record(parsed) ||
          !exactKeys(parsed, ['formatVersion', 'draft']) ||
          parsed.formatVersion !== 1 ||
          !validDraft(parsed.draft)
        )
          throw new Error('malformed');
        draft = parsed.draft;
        if (
          draft.projectId !== projectId ||
          projectDraftKey(projectId, draft.baseVersion) !== key ||
          Date.parse(draft.updatedAt) > nowMs + maximumClockDriftMs
        )
          throw new Error('identity or timestamp');
      } catch {
        issues.push({
          kind: 'invalid',
          key,
          message: 'An invalid local draft was ignored. It has not replaced the saved brief.',
        });
        continue;
      }
      if (nowMs - Date.parse(draft.updatedAt) > DRAFT_TTL_MS) {
        issues.push({
          kind: 'expired',
          key,
          message: 'A local draft older than 30 days was not restored.',
        });
        continue;
      }
      drafts.push(draft);
    }
  } catch (reason) {
    unavailable(reason);
  }
  drafts.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  if (drafts.length > MAX_DRAFTS_PER_PROJECT) {
    for (const draft of drafts.splice(MAX_DRAFTS_PER_PROJECT))
      issues.push({
        kind: 'limit',
        key: projectDraftKey(projectId, draft.baseVersion),
        message:
          'An additional local draft was not restored because this project exceeds the five-draft limit.',
      });
  }
  return { drafts, issues };
}

/** Only an exact base version is eligible for automatic restoration. */
export function selectProjectDrafts(drafts: readonly EditorDraft[], currentVersion: number) {
  if (!validVersion(currentVersion))
    throw new DraftStorageError('invalid', 'The saved brief version is invalid.');
  return {
    current: drafts.find((draft) => draft.baseVersion === currentVersion) ?? null,
    conflicts: drafts.filter((draft) => draft.baseVersion !== currentVersion),
  };
}

/** Browser storage is atomic: rejected/oversized/quota writes keep the prior stored draft. */
export function writeProjectDraft(
  storage: StorageLike,
  draft: EditorDraft,
  nowMs = Date.now(),
): void {
  if (
    !validDraft(draft) ||
    Date.parse(draft.updatedAt) > nowMs + maximumClockDriftMs ||
    nowMs - Date.parse(draft.updatedAt) > DRAFT_TTL_MS
  )
    throw new DraftStorageError(
      'invalid',
      'The local draft could not be stored because its data or timestamp is invalid.',
    );
  const payload = JSON.stringify({ formatVersion: 1, draft });
  if (byteLength(payload) > MAX_DRAFT_BYTES)
    throw new DraftStorageError(
      'invalid',
      'The local draft exceeds the 256 KiB storage limit. Save the brief before leaving this project.',
    );
  const key = projectDraftKey(draft.projectId, draft.baseVersion);
  try {
    const stored = readProjectDrafts(storage, draft.projectId, nowMs);
    if (
      !stored.drafts.some((item) => item.baseVersion === draft.baseVersion) &&
      stored.drafts.length >= MAX_DRAFTS_PER_PROJECT
    )
      throw new DraftStorageError(
        'limit',
        'Five local drafts are already stored for this project. Save or resolve an existing draft before starting another.',
      );
    storage.setItem(key, payload);
  } catch (reason) {
    if (reason instanceof DraftStorageError) throw reason;
    const name = record(reason) ? reason.name : null;
    if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED')
      throw new DraftStorageError(
        'quota',
        'Local draft storage is full. Save the brief before leaving this project.',
        reason,
      );
    unavailable(reason);
  }
}

/** Remove only a version explicitly accepted by a successful server save. */
export function removeProjectDraft(
  storage: StorageLike,
  projectId: string,
  baseVersion: number,
): void {
  const key = projectDraftKey(projectId, baseVersion);
  try {
    storage.removeItem(key);
  } catch (reason) {
    unavailable(reason);
  }
}

type EditorValues = Pick<EditorDraft, 'title' | 'brief' | 'answers' | 'documents'>;

/** Raw text equality intentionally distinguishes "3." from "3". */
export function sameEditorDraft(left: EditorValues, right: EditorValues): boolean {
  const answers = (value: Record<string, string>) =>
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return (
    left.title === right.title &&
    left.brief === right.brief &&
    JSON.stringify(answers(left.answers)) === JSON.stringify(answers(right.answers)) &&
    JSON.stringify(left.documents.map(({ id, title, text }) => [id, title, text])) ===
      JSON.stringify(right.documents.map(({ id, title, text }) => [id, title, text]))
  );
}
