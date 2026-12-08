import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../engineering/contracts/engineering.schema.json';
import { sitePath } from '../site-path';
import type {
  EngineeringDesign,
  PromptAssessment,
  PromptRequest,
  RunEvent,
  RunRecord,
} from './contracts.generated';

const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addSchema(schema);
export const validateDesign = ajv.getSchema<EngineeringDesign>(
  schema.$id + '#/$defs/EngineeringDesign',
)!;
const validateRun = ajv.getSchema<RunRecord>(schema.$id + '#/$defs/RunRecord')!;
const validateEvent = ajv.getSchema<RunEvent>(schema.$id + '#/$defs/RunEvent')!;
const validateAssessment = ajv.getSchema<PromptAssessment>(
  schema.$id + '#/$defs/PromptAssessment',
)!;
const base = '/api/engineering';

export const engineeringUrl = (path: string) => sitePath(base + path);
async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(engineeringUrl(path), { cache: 'no-store', ...init });
  const data = await response.json();
  if (!response.ok)
    throw Error(
      typeof data.detail === 'string' ? data.detail : 'Engineering service rejected the request.',
    );
  return data;
}
function run(data: unknown): RunRecord {
  if (!validateRun(data)) throw Error('Engineering service returned an invalid run contract.');
  return data as RunRecord;
}
export async function listRuns(signal?: AbortSignal): Promise<RunRecord[]> {
  const data = await request('/runs?limit=15', { signal });
  if (!Array.isArray(data)) throw Error('Engineering run history is invalid.');
  return data.map(run);
}
export async function getRun(id: string, signal?: AbortSignal) {
  return run(await request('/runs/' + encodeURIComponent(id), { signal }));
}
export async function getEvents(id: string, signal?: AbortSignal): Promise<RunEvent[]> {
  const data = await request('/runs/' + encodeURIComponent(id) + '/events?limit=500', { signal });
  if (!Array.isArray(data) || !data.every((event) => validateEvent(event)))
    throw Error('Engineering service returned invalid events.');
  return data;
}
export async function createReferenceRun(key: string) {
  const design = await request('/fixtures/stm32f030k6-reference');
  if (!validateDesign(design)) throw Error('Reference design contract is invalid.');
  return run(
    await request('/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ skill_id: 'stm32-reference-verify', design, timeout_seconds: 900 }),
    }),
  );
}
export async function runAction(id: string, action: 'cancel' | 'resume') {
  return run(await request('/runs/' + encodeURIComponent(id) + '/' + action, { method: 'POST' }));
}

export async function assessPrompt(body: PromptRequest): Promise<PromptAssessment> {
  const data = await request('/intake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!validateAssessment(data))
    throw Error('Engineering service returned an invalid requirements assessment.');
  return data as PromptAssessment;
}

export async function createPromptRun(
  body: PromptRequest,
  assessment: PromptAssessment,
  key: string,
) {
  if (assessment.status !== 'ready' || !assessment.design)
    throw Error('Resolve blocking requirements before creating a design.');
  return run(
    await request('/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({
        skill_id: 'stm32-sensor-control',
        design: assessment.design,
        prompt_request: body,
        timeout_seconds: 900,
      }),
    }),
  );
}
