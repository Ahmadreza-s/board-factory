import { sitePath } from '../site-path';
import type { PromptRequest } from './contracts.generated';

type Runtime = {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, value: Uint8Array): void;
  };
  globals: {
    set(name: string, value: string): void;
    delete(name: string): void;
  };
  runPython(code: string): unknown;
};
type RuntimeModule = {
  loadPyodide(options: { indexURL: string; packages: string[] }): Promise<Runtime>;
};

let runtime: Promise<Runtime> | undefined;

async function initialize() {
  const indexURL = new URL(sitePath('/requirements-runtime/'), location.origin).href;
  const [{ loadPyodide }, sources]: [RuntimeModule, Record<string, string>] = await Promise.all([
    import(/* webpackIgnore: true */ indexURL + 'pyodide.mjs'),
    fetch(indexURL + 'sources.json').then((response) => {
      if (!response.ok) throw Error('The local requirements rule bundle is unavailable.');
      return response.json();
    }),
  ]);
  const python = await loadPyodide({ indexURL, packages: ['pydantic'] });
  for (const [file, contents] of Object.entries(sources)) {
    const path = '/board-factory/' + file;
    python.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    python.FS.writeFile(
      path,
      Uint8Array.from(atob(contents), (char) => char.charCodeAt(0)),
    );
  }
  python.runPython(`
import sys
sys.path.insert(0, "/board-factory/services/engineering")
from board_engineering.intake import assess
from board_engineering.models import PromptRequest
`);
  return python;
}

export async function assessInBrowser(body: PromptRequest): Promise<unknown> {
  runtime ??= initialize().catch((cause) => {
    runtime = undefined;
    throw Error(
      'The browser requirements checker could not start. Reload the page and try again.',
      {
        cause,
      },
    );
  });
  const python = await runtime;
  python.globals.set('request_json', JSON.stringify(body));
  try {
    const result = python.runPython(
      'assess(PromptRequest.model_validate_json(request_json)).model_dump_json()',
    );
    if (typeof result !== 'string')
      throw Error('The requirements checker did not return a result.');
    return JSON.parse(result);
  } catch (cause) {
    throw Error(
      'The requirements checker could not validate this input. Check the brief and answers.',
      {
        cause,
      },
    );
  } finally {
    python.globals.delete('request_json');
  }
}
