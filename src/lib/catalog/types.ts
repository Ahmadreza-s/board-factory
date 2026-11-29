export interface CatalogPage {
  number: number;
  text: string;
}
export interface CatalogRecord {
  name: string;
  pages: CatalogPage[];
  warnings: string[];
}
export type CatalogKind = 'neo' | 'solar' | 'generic';
export type AnalysisMethod = 'local' | 'local-model' | 'ai';
export interface CatalogSpec {
  sourceLabel?: string;
  sourceValue?: string;
  label: string;
  value: string;
  page: number;
  evidence: string;
}
export interface CatalogBlock {
  id: string;
  title: string;
  description: string;
  source: 'proposal' | 'catalog';
  page?: number;
  evidence?: string;
  similarity?: number;
}
export interface CatalogAnalysis {
  title: string;
  kind: CatalogKind;
  method: AnalysisMethod;
  specs: CatalogSpec[];
  blocks: CatalogBlock[];
  warnings: string[];
  unknowns: string[];
}
export interface ProviderStatus {
  available: boolean;
  provider: string | null;
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
