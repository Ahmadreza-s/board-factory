import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import prettier from 'prettier';
import {
  canonicalJson,
  computeReferenceStudy,
  referenceStudyCsv,
  referenceStudyMarkdown,
  sha256Text,
} from './neo-study.mjs';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--check'))
  throw new Error('Usage: node scripts/lab/analyze-neo.mjs [--check]');
const source = resolve('engineering/projects/neo-x2-wifi.analysis.json');
const analysis = JSON.parse(await readFile(source, 'utf8'));
const study = await computeReferenceStudy(analysis);
const files = new Map([
  ['engineering/projects/neo-x2-wifi.study.json', JSON.stringify(study, null, 2) + '\n'],
  ['engineering/projects/neo-x2-wifi.study.csv', referenceStudyCsv(study)],
  ['engineering/projects/neo-x2-wifi.study.md', referenceStudyMarkdown(study)],
]);
for (const [path, content] of files) {
  const formatted = path.endsWith('.csv')
    ? content
    : await prettier.format(content, { ...(await prettier.resolveConfig(path)), filepath: path });
  if (args.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== formatted)
      throw new Error(`Stale NEO numerical output: ${path}; run node scripts/lab/analyze-neo.mjs`);
  } else {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, formatted);
  }
}
console.log(
  `NEO numerical study ${args.includes('--check') ? 'verified' : 'generated'}: ${study.calculations.length} rows / five variants; canonical SHA-256 ${await sha256Text(canonicalJson(study))}`,
);
