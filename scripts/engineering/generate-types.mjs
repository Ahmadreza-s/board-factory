import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { compile } from 'json-schema-to-typescript';
import prettier from 'prettier';

// Keep generated JSON aligned with the repository formatter as well as the
// canonical Python values, so regeneration does not break `npm run check`.
for (const path of [
  'engineering/contracts/engineering.schema.json',
  'engineering/fixtures/stm32-reference.design.json',
  'engineering-skills/stm32-reference-verify/input.schema.json',
  'engineering-skills/stm32-reference-verify/output.schema.json',
  'engineering-skills/stm32-sensor-control/input.schema.json',
  'engineering-skills/stm32-sensor-control/output.schema.json',
]) {
  const content = await readFile(path, 'utf8');
  const formatted = await prettier.format(content, {
    ...(await prettier.resolveConfig(path)),
    parser: 'json',
  });
  if (process.argv.includes('--check')) {
    if (content !== formatted) throw Error('Stale engineering JSON formatting: ' + path);
  } else await writeFile(path, formatted);
}

const schema = JSON.parse(await readFile('engineering/contracts/engineering.schema.json', 'utf8'));
const source = await compile(schema, 'EngineeringContracts', {
  bannerComment: '/* Generated from engineering/contracts/engineering.schema.json. Do not edit. */',
  additionalProperties: false,
});
const target = 'src/lab/engine-contracts.generated.ts';
const formatted = await prettier.format(source, {
  ...(await prettier.resolveConfig(target)),
  parser: 'typescript',
});
if (process.argv.includes('--check')) {
  if ((await readFile(target, 'utf8')) !== formatted)
    throw Error('Stale engineering TypeScript contracts');
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, formatted);
}
console.log('Engineering TypeScript contracts are current');
