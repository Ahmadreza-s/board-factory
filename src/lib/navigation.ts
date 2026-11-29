import type { Section } from './project';
import { basePath } from './site-path';
export const paths: Record<Section, string> = {
  design: '/',
  circuit: '/circuit-lab/',
  simulation: '/simulation/',
  mechanics: '/mechanics/',
  guide: '/build-guide/',
  fabrication: '/fabrication/',
  learning: '/design-intelligence/',
};
export function sectionFromPath(pathname: string): Section {
  const local =
    basePath && (pathname === basePath || pathname.startsWith(basePath + '/'))
      ? pathname.slice(basePath.length)
      : pathname;
  const path = local.replace(/\/+$/, '') + '/';
  return (Object.keys(paths) as Section[]).find((s) => paths[s] === path) || 'design';
}
