import { readFile } from 'node:fs/promises';
import { createExportPolicy } from './export-policy.mjs';

export const proofName = '__protected_login_check__';
export const routesName = '__protected_routes__.json';
export const proofText = 'Board Factory protected preview v2';

export function checkedBase(value) {
  if (typeof value !== 'string' || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(value))
    throw Error('Use an absolute site base ending with /, such as /board-factory-preview/.');
  return value;
}

export function checkedFilename(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.startsWith('/') ||
    /[\\?#]/.test(value) ||
    [...value].some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    value.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw Error('Use a normalized file path inside the static export.');
  return value;
}

export function canonicalRoute(value) {
  if (typeof value !== 'string' || !value.startsWith('/api/lab/') || value.includes('#'))
    throw Error('Snapshot routes must start with /api/lab/ and omit fragments.');
  const [path] = value.split('?');
  checkedFilename(decodeURIComponent(path.slice(1)));
  if (/\/(?:\.|%2e)(?:\.|%2e)?(?:\/|$)/i.test(path))
    throw Error('Snapshot routes cannot contain dot segments.');
  const url = new URL(value, 'https://snapshot.invalid');
  const query = new URLSearchParams(
    [...url.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ).toString();
  return url.pathname + (query ? '?' + query : '');
}

export async function readCredentials(path) {
  const bytes = await readFile(path);
  if (bytes.byteLength > 2048) throw Error('The private login file is invalid.');
  const result = /^Username: (\S+)\r?\nPassword: (\S+)\r?\n?$/.exec(bytes.toString('utf8'));
  if (!result || result[1].length > 128 || result[2].length < 20 || result[2].length > 256)
    throw Error('Use the two-line private login format and a password of 20–256 characters.');
  return { username: result[1], password: result[2] };
}

export function checkedRoutes(value, availableFiles) {
  if (!value || value.version !== 1 || !Array.isArray(value.routes))
    throw Error('Use a version 1 snapshot route manifest.');
  const seen = new Set();
  const allowedHeaders = new Set(['content-type', 'etag', 'x-lab-preview', 'content-disposition']);
  const routes = value.routes.map((route) => {
    const path = canonicalRoute(route.path);
    const file = checkedFilename(route.file);
    if (seen.has(path)) throw Error('The snapshot contains duplicate route aliases.');
    seen.add(path);
    if (!availableFiles.has(file))
      throw Error('A snapshot route points outside the static export.');
    const status = route.status ?? 200;
    if (
      !Number.isInteger(status) ||
      !((status >= 200 && status < 300) || (status >= 400 && status < 600))
    )
      throw Error('Snapshot response status must be a success or error, without redirects.');
    const headers = {};
    for (const [key, content] of Object.entries(route.headers ?? {})) {
      if (
        !allowedHeaders.has(key.toLowerCase()) ||
        typeof content !== 'string' ||
        /[\r\n]/.test(content)
      )
        throw Error('A snapshot route contains an unsupported response header.');
      headers[key.toLowerCase()] = content;
    }
    return { path, file, status, headers };
  });
  if (value.export_candidates !== undefined && !Array.isArray(value.export_candidates))
    throw Error('Preview export candidates must be a list.');
  const policy = createExportPolicy();
  const runIds = new Set();
  const guardedFiles = new Set();
  const aliases = new Map(routes.map((route) => [route.path, route]));
  const export_candidates = (value.export_candidates ?? []).map((entry) => {
    const candidate = policy.candidate(entry);
    if (runIds.has(candidate.run_id)) throw Error('Preview export run IDs are duplicated.');
    runIds.add(candidate.run_id);
    for (const download of candidate.downloads) {
      checkedFilename(download.file);
      const alias = aliases.get(download.path);
      if (
        guardedFiles.has(download.file) ||
        !availableFiles.has(download.file) ||
        !alias ||
        alias.file !== download.file ||
        alias.status !== 200 ||
        alias.headers['content-type']?.split(';')[0].trim() !== 'application/zip' ||
        alias.headers.etag !== '"' + download.sha256 + '"'
      )
        throw Error('A preview ZIP must have one exact staged file and matching checked alias.');
      guardedFiles.add(download.file);
      alias.headers['content-disposition'] = 'attachment; filename="' + download.filename + '"';
    }
    return candidate;
  });
  return { version: 1, routes, export_candidates };
}
