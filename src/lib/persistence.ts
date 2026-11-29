/** Copy a validated earlier workspace to the current namespace without deleting its backup. */
export function readStored<T>(
  storage: Storage,
  key: string,
  suffix: string,
  parse: (text: string) => T,
  serialize: (value: T) => string = JSON.stringify,
): T | undefined {
  const current = storage.getItem(key);
  if (current !== null) return parse(current);
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
    (k): k is string => k !== null,
  );
  for (const oldKey of keys) {
    if (oldKey === key || !oldKey.endsWith(suffix)) continue;
    let value: T;
    try {
      value = parse(storage.getItem(oldKey)!);
    } catch {
      continue;
    }
    try {
      storage.setItem(key, serialize(value));
      for (const extra of keys)
        if (extra.startsWith(oldKey + '.')) {
          const destination = key + extra.slice(oldKey.length),
            text = storage.getItem(extra);
          if (text !== null && storage.getItem(destination) === null)
            storage.setItem(destination, text);
        }
    } catch {
      /* Reading existing work must still succeed if storage is full. */
    }
    return value;
  }
}
