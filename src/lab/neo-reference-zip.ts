/** Reproducible engineering delivery ZIP, built only after the caller checks consent and hashes. */
export function buildNeoReferenceZip(
  files: readonly { path: string; bytes: Uint8Array }[],
): Uint8Array<ArrayBuffer> {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  if (!Array.isArray(files) || files.length < 1 || files.length > 1000)
    fail('The reference package inventory is invalid.');
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const table = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  const entries = files.map((file) => {
    if (
      typeof file?.path !== 'string' ||
      file.path.length > 512 ||
      !/^[A-Za-z0-9_., /-]+$/.test(file.path) ||
      file.path.startsWith('/') ||
      file.path.split('/').some((part) => !part || part === '.' || part === '..') ||
      seen.has(file.path.toLowerCase()) ||
      !(file.bytes instanceof Uint8Array) ||
      !(file.bytes.buffer instanceof ArrayBuffer) ||
      file.bytes.length > 16 * 1024 * 1024
    )
      fail('A reference package member has an unsafe path, duplicate name or invalid size.');
    seen.add(file.path.toLowerCase());
    // The writer is synchronous and copies into its private final archive. Borrowing
    // non-shared inputs avoids another full package allocation on large deliveries.
    const bytes = file.bytes;
    let crc = 0xffffffff;
    for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    return {
      name: encoder.encode(file.path),
      path: file.path,
      bytes,
      crc: (crc ^ 0xffffffff) >>> 0,
      offset: 0,
    };
  });
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const localLength = entries.reduce(
    (sum, file) => sum + 30 + file.name.length + file.bytes.length,
    0,
  );
  const centralLength = entries.reduce((sum, file) => sum + 46 + file.name.length, 0);
  const size = localLength + centralLength + 22;
  if (size > 96 * 1024 * 1024) fail('The reference package exceeds 96 MiB.');
  const result = new Uint8Array(size);
  const view = new DataView(result.buffer);
  let position = 0;
  for (const file of entries) {
    file.offset = position;
    view.setUint32(position, 0x04034b50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint16(position + 6, 0x0800, true);
    view.setUint16(position + 12, 33, true);
    view.setUint32(position + 14, file.crc, true);
    view.setUint32(position + 18, file.bytes.length, true);
    view.setUint32(position + 22, file.bytes.length, true);
    view.setUint16(position + 26, file.name.length, true);
    result.set(file.name, position + 30);
    result.set(file.bytes, position + 30 + file.name.length);
    position += 30 + file.name.length + file.bytes.length;
  }
  for (const file of entries) {
    view.setUint32(position, 0x02014b50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint16(position + 6, 20, true);
    view.setUint16(position + 8, 0x0800, true);
    view.setUint16(position + 14, 33, true);
    view.setUint32(position + 16, file.crc, true);
    view.setUint32(position + 20, file.bytes.length, true);
    view.setUint32(position + 24, file.bytes.length, true);
    view.setUint16(position + 28, file.name.length, true);
    view.setUint32(position + 42, file.offset, true);
    result.set(file.name, position + 46);
    position += 46 + file.name.length;
  }
  view.setUint32(position, 0x06054b50, true);
  view.setUint16(position + 8, entries.length, true);
  view.setUint16(position + 10, entries.length, true);
  view.setUint32(position + 12, centralLength, true);
  view.setUint32(position + 16, localLength, true);
  return result;
}
