import { sitePath } from '../site-path';
import type { CatalogAnalysis, CatalogRecord, ProviderStatus } from './types';
import { isRecord } from './types';
export type { CatalogAnalysis, CatalogRecord, ProviderStatus } from './types';
type Glyph = { str: string; transform: number[]; height: number; width: number; dir: string };
type PdfPage = { getTextContent(): Promise<{ items: unknown[] }>; cleanup(): void };
type PdfLibrary = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: Record<string, unknown>): {
    promise: Promise<{ numPages: number; getPage(n: number): Promise<PdfPage> }>;
    destroy(): Promise<void>;
  };
};
import { LIMIT, localAnalysis, validateCatalog } from './core';

function pageLines(items: unknown[]) {
  const glyphs = items
    .filter(
      (x): x is Glyph =>
        isRecord(x) && typeof x.str === 'string' && !!x.str.trim() && Array.isArray(x.transform),
    )
    .map((item) => ({
      x: item.transform[4],
      y: item.transform[5],
      h: Math.abs(item.height) || 8,
      w: Math.abs(item.width) || 0,
      txt: item.str.trim(),
      dir: item.dir,
    }));
  glyphs.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; h: number; cells: typeof glyphs }[] = [];
  for (const item of glyphs) {
    const last = rows[rows.length - 1];
    if (!last || Math.abs(last.y - item.y) > Math.max(1, Math.min(last.h, item.h) * 0.38)) {
      rows.push({ y: item.y, h: item.h, cells: [item] });
    } else last.cells.push(item);
  }
  return rows
    .map((row) => {
      const ltrWeight = row.cells.reduce(
        (n, c) => n + (c.dir === 'rtl' ? -1 : 1) * c.txt.replace(/[^\p{L}]/gu, '').length,
        0,
      );
      row.cells.sort((a, b) => (ltrWeight < 0 ? b.x - a.x : a.x - b.x));
      return row.cells.reduce((line, c, i) => {
        if (!i) return c.txt;
        const prior = row.cells[i - 1];
        const gap = ltrWeight < 0 ? prior.x - (c.x + c.w) : c.x - (prior.x + prior.w);
        const near = gap < Math.min(c.h, prior.h) * 0.12;
        return line + (near ? '' : ' ') + c.txt;
      }, '');
    })
    .join('\n');
}

export async function readCatalog(
  file: File,
  { pdfBaseUrl }: { pdfBaseUrl?: string } = {},
): Promise<CatalogRecord> {
  if (!file || !Number.isFinite(file.size) || !file.size)
    throw new Error('Choose a nonempty catalog file.');
  if (file.size > LIMIT.fileBytes)
    throw new Error('Files may be up to 16 MiB. Import the specification pages separately.');
  const name = file.name || 'Catalog';
  const signature = new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer());
  if (!signature.includes('%PDF-')) {
    if (/\.pdf$/i.test(name) || file.type === 'application/pdf')
      throw new Error('The selected file does not contain a valid PDF signature.');
    if (!/\.(txt|md|csv)$/i.test(name) && !/^text\//i.test(file.type))
      throw new Error('Choose a text-based PDF, TXT, MD or CSV file.');
    const raw = await file.text();
    // eslint-disable-next-line no-control-regex -- Reject binary control bytes in text imports.
    if (/[\x00-\x08]/.test(raw) || /\ufffd.{0,12}\ufffd/u.test(raw))
      throw new Error('Save the text file as UTF-8 and try again.');
    return validateCatalog({
      name,
      pages: raw.split('\f').map((text, i) => ({ number: i + 1, text })),
      warnings: [],
    });
  }
  const base = pdfBaseUrl || new URL(sitePath('/pdfjs/'), window.location.href).href;
  const runtime = new URL('pdf.min.mjs', base).href;
  const api: PdfLibrary = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ runtime
  );
  api.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href;
  const task = api.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: false,
    disableFontFace: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > LIMIT.pages)
      throw new Error('The PDF exceeds 80 pages. Import only the relevant specification pages.');
    const pages = [],
      empty = [];
    let total = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = pageLines(content.items);
      total += text.length;
      if (total > LIMIT.chars)
        throw new Error(
          'The extracted text exceeds 110,000 characters. Import the specification section separately.',
        );
      if (!/\p{L}/u.test(text)) empty.push(number);
      pages.push({ number, text });
      page.cleanup();
    }
    const warnings = empty.length
      ? [
          'Pages ' +
            empty.map((i) => i.toLocaleString('en-US')).join(', ') +
            ' contained no readable text. Use OCR to include their scanned content.',
        ]
      : [];
    return validateCatalog({ name, pages, warnings });
  } catch (e) {
    if (e instanceof Error && e.name === 'PasswordException')
      throw new Error('This PDF is password-protected. Import an unlocked copy.', { cause: e });
    if (e instanceof Error && e.name === 'InvalidPDFException')
      throw new Error('This PDF could not be read. Choose an intact copy.', { cause: e });
    throw e;
  } finally {
    await task.destroy();
  }
}

export async function getAIStatus(): Promise<ProviderStatus> {
  if (process.env.NEXT_PUBLIC_STATIC_HOST === '1') return { available: false, provider: null };
  try {
    const response = await fetch(sitePath('/api/status'), {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const s = await response.json();
      return {
        available: s.available === true,
        provider: typeof s.provider === 'string' ? s.provider : null,
      };
    }
  } catch {
    /* Static hosting includes the browser model. */
  }
  return { available: false, provider: null };
}

export async function analyzeCatalog(
  input: unknown,
  { useAI = false, signal }: { useAI?: boolean; signal?: AbortSignal } = {},
): Promise<CatalogAnalysis> {
  const catalog = validateCatalog(input);
  if (!useAI) return localAnalysis(catalog);
  let response;
  try {
    response = await fetch(sitePath('/api/analyze'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: catalog.name, pages: catalog.pages }),
      signal: signal || AbortSignal.timeout(95000),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('The analysis service is unreachable. Local analysis is available.', {
      cause: error,
    });
  }
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error(
      'This host only serves the local model. Configure the project server to use a language model.',
    );
  const data = await response.json();
  if (!response.ok || data.error)
    throw new Error(
      typeof data.error === 'string' ? data.error : 'Language model analysis did not complete.',
    );
  return { ...data, warnings: [...catalog.warnings, ...(data.warnings || [])] };
}
