// Kept self-contained so the exact validator is embedded into the classic service worker.
export function createExportPolicy() {
  const ids = ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'];
  const identifier = /^[A-Za-z0-9_.:-]{1,128}$/;
  const digest = /^[a-f0-9]{64}$/;
  function require(condition, message) {
    if (!condition) throw Error(message);
  }
  function text(value, maximum) {
    return (
      typeof value === 'string' &&
      value.trim() === value &&
      value.length > 0 &&
      value.length <= maximum &&
      ![...value].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    );
  }
  function file(value) {
    return (
      text(value, 512) &&
      !/[\\?#]/.test(value) &&
      !value.startsWith('/') &&
      value.split('/').every((part) => part && part !== '.' && part !== '..')
    );
  }
  function size(value, maximum) {
    return Number.isSafeInteger(value) && value >= 22 && value <= maximum;
  }
  function candidate(value) {
    require(value && typeof value === 'object', 'The preview export candidate is invalid.');
    for (const key of ['project_id', 'run_id', 'design_revision', 'attempt_id', 'artifact_id'])
      require(typeof value[key] === 'string' &&
        identifier.test(value[key]) &&
        !['.', '..'].includes(value[key]), 'The preview export identity is invalid.');
    require((value.engineering_approved === undefined || value.engineering_approved === false) &&
      (value.physical_testing === undefined ||
        value.physical_testing ===
          'pending'), 'Preview consent cannot assert engineering approval or completed physical testing.');
    require(Number.isSafeInteger(value.project_version) &&
      value.project_version > 0, 'The preview project revision is invalid.');
    require(digest.test(value.input_hash) &&
      digest.test(value.sha256) &&
      size(value.bytes, 32 * 1024 * 1024), 'The source review artifact binding is invalid.');
    require(Array.isArray(value.downloads) &&
      value.downloads.length ===
        ids.length, 'A preview candidate must contain all five checked deliveries.');
    const seen = new Set();
    const downloads = value.downloads
      .map((item) => {
        require(item &&
          ids.includes(item.id) &&
          !seen.has(item.id), 'Preview delivery roles are invalid or duplicated.');
        seen.add(item.id);
        require(text(item.label, 200) &&
          text(item.detail, 4000) &&
          ['available', 'partial'].includes(
            item.status,
          ), 'Preview delivery descriptions are invalid.');
        require(file(item.file) &&
          item.path ===
            '/api/lab/runs/' +
              encodeURIComponent(value.run_id) +
              '/preview-deliverables/' +
              item.id, 'A preview delivery path does not match its run.');
        require(typeof item.filename === 'string' &&
          /^[A-Za-z0-9][A-Za-z0-9_. -]{0,150}\.zip$/.test(
            item.filename,
          ), 'A preview delivery filename is invalid.');
        require(size(item.bytes, 64 * 1024 * 1024) &&
          digest.test(item.sha256), 'A preview ZIP content binding is invalid.');
        return {
          id: item.id,
          label: item.label,
          status: item.status,
          detail: item.detail,
          path: item.path,
          file: item.file,
          filename: item.filename,
          bytes: item.bytes,
          sha256: item.sha256,
        };
      })
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return {
      project_id: value.project_id,
      project_version: value.project_version,
      run_id: value.run_id,
      design_revision: value.design_revision,
      input_hash: value.input_hash,
      attempt_id: value.attempt_id,
      artifact_id: value.artifact_id,
      sha256: value.sha256,
      bytes: value.bytes,
      downloads,
      engineering_approved: false,
      physical_testing: 'pending',
    };
  }
  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object')
      return (
        '{' +
        Object.keys(value)
          .sort()
          .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
          .join(',') +
        '}'
      );
    return JSON.stringify(value);
  }
  function reviewer(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    require(text(name, 120) &&
      name.length >= 2, 'Enter the name of the reviewer (2–120 characters).');
    return name;
  }
  function matches(value, request, fingerprint) {
    return (
      request.consent === true &&
      request.run_id === value.run_id &&
      request.input_hash === value.input_hash &&
      request.artifact_id === value.artifact_id &&
      request.sha256 === value.sha256 &&
      request.candidate_sha256 === fingerprint
    );
  }
  return { candidate, canonical, reviewer, matches };
}
