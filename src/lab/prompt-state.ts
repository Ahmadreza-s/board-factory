import type { PromptRequest } from './engine-contracts.generated';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}

function normalized(request: PromptRequest) {
  const answers = Object.fromEntries(
    Object.entries(request.answers ?? {}).filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        !(typeof value === 'object' && Object.keys(value).length === 0),
    ),
  );
  return { prompt: request.prompt, answers, documents: request.documents ?? [] };
}

/** Server-populated empty answers do not create a new engineering brief revision. */
export function samePromptRequest(left: PromptRequest, right: PromptRequest): boolean {
  return canonical(normalized(left)) === canonical(normalized(right));
}
