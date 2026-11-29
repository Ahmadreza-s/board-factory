import { normalizeProject, sampleProject, type Project } from './project';
import { designSeed, type DesignSeed } from './catalog/design-seed';
import type { CatalogAnalysis, CatalogRecord } from './catalog/types';
import { createExampleAnalysis } from './learning/examples';

export function projectFromCatalog(
  catalog: CatalogRecord,
  analysis: CatalogAnalysis,
  title: string,
  seed: DesignSeed | null = designSeed(catalog, analysis),
): Project {
  const p = sampleProject();
  Object.assign(p, {
    id: crypto.randomUUID(),
    kind: analysis.kind,
    title: title.trim(),
    source: catalog.name,
    method:
      analysis.method === 'ai'
        ? 'Server language model'
        : analysis.method === 'local-model'
          ? 'Offline functional classifier'
          : 'Local extraction',
    specs: analysis.specs,
    unknowns: analysis.unknowns,
    warnings: analysis.warnings,
  });
  if (analysis.kind === 'neo') {
    const ids = new Set(
      [
        ...catalog.pages
          .map((page) => page.text)
          .join(' ')
          .matchAll(/NEO\s*(1600|1800|2000|2250|2500)M/gi),
      ].map((m) => Number(m[1])),
    );
    if (ids.size === 1) p.config.variant = [...ids][0];
  } else {
    p.blocks = analysis.blocks.map((b) => ({
      id: b.id,
      title: b.title,
      code: b.id.toUpperCase(),
      description: b.description,
      source: b.page ? 'Design proposal · p. ' + b.page : 'Design proposal',
      specs: b.evidence ? [['Source excerpt', b.evidence]] : [],
      pins: 'Select a physical part to inspect its pin assignments.',
      test: 'Compare the circuit response with the cited requirement.',
    }));
    p.mechanical = { width: 112, depth: 85, height: 35, wall: 3 };
  }
  if (seed) {
    p.circuit = seed.circuit;
    p.seedBasis = seed.basis + ' · Catalog page ' + seed.page;
  }
  return normalizeProject(p);
}
export function exampleProject(id: string): Project {
  const { catalog, analysis, seed } = createExampleAnalysis(id);
  const p = projectFromCatalog(catalog, analysis, analysis.title, seed);
  p.id = 'example-' + id;
  p.exampleId = id;
  if (id === 'tv-remote') {
    p.mechanical = { width: 132, depth: 106, height: 35, wall: 3 };
    p.remote = { address: 0, commands: [16, 17, 18] };
    p.budget.voltage = 3.3;
  }
  return p;
}
