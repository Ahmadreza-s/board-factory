export const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

/** Resolve a root-relative application or asset URL for the current deployment. */
export function sitePath(path: string): string {
  return path.startsWith('/') && !path.startsWith('//') ? basePath + path : path;
}
