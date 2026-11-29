/** Product names are informational; callers validate the version and payload schema. */
export function hasDocumentKind(format: unknown, kind: 'project' | 'circuit' | 'feedback') {
  return (
    typeof format === 'string' &&
    /^[a-z][a-z0-9-]{0,63}$/.test(format) &&
    format.endsWith('-' + kind)
  );
}
