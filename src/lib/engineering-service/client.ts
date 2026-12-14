import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../engineering/contracts/engineering.schema.json';
import { sitePath } from '../site-path';
import type {
  EngineeringDesign,
  ExportReviewRequest,
  PromptAssessment,
  PromptRequest,
  ReviewedRunCreate,
  RunCreate,
  RunEvent,
  RunRecord,
  RunReviewPlan,
  SourceDocument,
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
const validatePlan = ajv.getSchema<RunReviewPlan>(schema.$id + '#/$defs/RunReviewPlan')!;
const validateDocument = ajv.getSchema<SourceDocument>(schema.$id + '#/$defs/SourceDocument')!;

export async function readEngineeringDocuments(
  file: File,
): Promise<NonNullable<PromptRequest['documents']>> {
  if (file.size > 512 * 1024) throw Error('The source file exceeds 512 KiB.');
  const { documents } = JSON.parse(await file.text());
  if (
    !Array.isArray(documents) ||
    documents.length < 1 ||
    documents.length > 5 ||
    !documents.every((document) => validateDocument(document)) ||
    documents.some((document) => document.id === 'prompt') ||
    new Set(documents.map((document) => document.id)).size !== documents.length
  )
    throw Error('Choose a JSON file with one to five uniquely identified source documents.');
  return documents as NonNullable<PromptRequest['documents']>;
}
const base = '/api/engineering';
export const staticEngineering = process.env.NEXT_PUBLIC_STATIC_HOST === '1';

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
export async function planReferenceRun() {
  const design = await request('/fixtures/stm32f030k6-reference');
  if (!validateDesign(design)) throw Error('Reference design contract is invalid.');
  const draft: RunCreate = {
    skill_id: 'stm32-reference-verify',
    design: design as EngineeringDesign,
    timeout_seconds: 900,
  };
  return { draft, plan: await planRun(draft) };
}
export async function runAction(id: string, action: 'cancel' | 'resume') {
  return run(await request('/runs/' + encodeURIComponent(id) + '/' + action, { method: 'POST' }));
}

export async function assessPrompt(body: PromptRequest): Promise<PromptAssessment> {
  const data = staticEngineering
    ? await (await import('./browser-intake')).assessInBrowser(body)
    : await request('/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
  if (!validateAssessment(data))
    throw Error('Engineering service returned an invalid requirements assessment.');
  return data as PromptAssessment;
}

export type AgentPlanMode = 'local' | 'openai';
type AgentPlan = {
  mode: AgentPlanMode;
  assessment_status: PromptAssessment['status'];
  request_hash: string;
  agent_reports: {
    role: 'requirements' | 'hardware' | 'verification';
    outcome: 'ready' | 'blocked' | 'planned' | 'skipped';
    observations: { evidence_id: string; observation: string }[];
  }[];
  recommended_checks: string[];
};
const validateAgentPlan = ajv.compile<AgentPlan>({
  type: 'object',
  required: [
    'mode',
    'assessment_status',
    'request_hash',
    'agent_reports',
    'recommended_checks',
    'execution_authorized',
    'engineering_approved',
  ],
  properties: {
    mode: { enum: ['local', 'openai'] },
    assessment_status: { enum: ['ready', 'needs_clarification', 'unsupported'] },
    request_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    execution_authorized: { const: false },
    engineering_approved: { const: false },
    agent_reports: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: {
        type: 'object',
        required: ['role', 'outcome', 'observations'],
        properties: {
          role: { enum: ['requirements', 'hardware', 'verification'] },
          outcome: { enum: ['ready', 'blocked', 'planned', 'skipped'] },
          observations: {
            type: 'array',
            items: {
              type: 'object',
              required: ['evidence_id', 'observation'],
              properties: { evidence_id: { type: 'string' }, observation: { type: 'string' } },
            },
          },
        },
      },
    },
    recommended_checks: { type: 'array', items: { type: 'string' } },
  },
});

export async function planEngineeringAgents(body: PromptRequest, mode: AgentPlanMode) {
  const data = await request('/agent-plans?mode=' + mode, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!validateAgentPlan(data)) throw Error('Engineering service returned an invalid agent plan.');
  return data;
}

function promptRun(body: PromptRequest, assessment: PromptAssessment) {
  if (assessment.status !== 'ready' || !assessment.design)
    throw Error('Resolve blocking requirements before creating a design.');
  return {
    skill_id: 'stm32-sensor-control' as const,
    design: assessment.design,
    prompt_request: body,
    timeout_seconds: 900,
  };
}

async function planRun(draft: RunCreate) {
  const data = await request('/reviews/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
  if (!validatePlan(data)) throw Error('Engineering service returned an invalid review plan.');
  return data as RunReviewPlan;
}

export function planPromptRun(body: PromptRequest, assessment: PromptAssessment) {
  return planRun(promptRun(body, assessment));
}

export async function submitReviewedRun(body: ReviewedRunCreate, key: string) {
  return run(
    await request('/reviews/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    }),
  );
}

export async function createPromptRun(
  body: PromptRequest,
  assessment: PromptAssessment,
  review: {
    input_hash: string;
    reviewer: string;
    brief: boolean;
    parts: boolean;
    changes: boolean;
  },
  key: string,
) {
  if (!review.brief || !review.parts || !review.changes)
    throw Error('Approve the brief, parts and planned changes before generation.');
  return submitReviewedRun(
    { ...review, brief: true, parts: true, changes: true, run: promptRun(body, assessment) },
    key,
  );
}

export async function approveRunExport(id: string, review: ExportReviewRequest) {
  return run(
    await request('/runs/' + encodeURIComponent(id) + '/export-review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(review),
    }),
  );
}

export type SupplierBomReport = {
  provider: string;
  status: string;
  observed_at: string | null;
  lines: {
    mpn: string;
    status: string;
    required_quantity: number;
    supplier_offers: {
      supplier_sku: string;
      stock_quantity: number | null;
      minimum_order_quantity: number | null;
      price_breaks: {
        minimum_quantity: number;
        supplier_display_price: string | null;
        currency: string | null;
        unit_price: string | null;
      }[];
    }[];
  }[];
};
const optionalNumber = { type: ['number', 'null'] };
const validateSupplier = ajv.compile<SupplierBomReport>({
  type: 'object',
  required: ['status', 'provider', 'observed_at', 'lines'],
  properties: {
    status: { enum: ['complete', 'partial', 'unavailable'] },
    provider: { type: 'string' },
    observed_at: { type: ['string', 'null'] },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        required: ['mpn', 'status', 'required_quantity', 'supplier_offers'],
        properties: {
          mpn: { type: 'string' },
          status: { type: 'string' },
          required_quantity: { type: 'integer', minimum: 1 },
          supplier_offers: {
            type: 'array',
            items: {
              type: 'object',
              required: [
                'supplier_sku',
                'stock_quantity',
                'minimum_order_quantity',
                'price_breaks',
              ],
              properties: {
                supplier_sku: { type: 'string' },
                stock_quantity: optionalNumber,
                minimum_order_quantity: optionalNumber,
                price_breaks: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: [
                      'minimum_quantity',
                      'supplier_display_price',
                      'currency',
                      'unit_price',
                    ],
                    properties: {
                      minimum_quantity: { type: 'integer', minimum: 1 },
                      supplier_display_price: { type: ['string', 'null'] },
                      currency: { type: ['string', 'null'] },
                      unit_price: { type: ['string', 'null'] },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

export async function observeSupplierBom(id: string, boards: number, signal: AbortSignal) {
  let data: unknown;
  try {
    data = await request('/runs/' + encodeURIComponent(id) + '/supplier-bom?boards=' + boards, {
      method: 'POST',
      signal,
    });
  } catch (reason) {
    if (reason instanceof Error && reason.message === 'supplier_not_configured')
      throw Error(
        'Set BOARD_FACTORY_MOUSER_API_KEY in the local engineering service to check Mouser.',
        { cause: reason },
      );
    throw reason;
  }
  if (!validateSupplier(data))
    throw Error('Engineering service returned an invalid supplier result.');
  return data;
}
