export const METHOD_VERSION: string;
export function canonicalJson(value: unknown): string;
export function sha256Text(text: string): Promise<string>;
export function computeReferenceStudy(analysis: unknown): Promise<unknown>;
export function referenceStudyCsv(study: unknown): string;
export function referenceStudyMarkdown(study: unknown): string;
