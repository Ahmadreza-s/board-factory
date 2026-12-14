import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const packages = ['kicad', 'simulation', 'altium-handoff', 'freecad-bom', 'test-debug'];
const zipMagic = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export async function bundleCustomerOutputs(directory, target) {
  const manifestBytes = await readFile(join(directory, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  if (
    manifest.schema_version !== 1 ||
    manifest.sample !== 'stm32-pir' ||
    manifest.engineering_approved !== false ||
    manifest.physical_testing !== 'pending' ||
    typeof manifest.design_revision !== 'string' ||
    Object.keys(manifest.packages ?? {}).length !== packages.length
  )
    throw Error('Unexpected verified customer sample manifest.');

  await mkdir(target, { recursive: true });
  for (const role of packages) {
    const filename = role + '.zip';
    const item = manifest.packages[role];
    const path = join(directory, filename);
    if (
      !item ||
      item.filename !== filename ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes <= 0 ||
      item.bytes > 30 * 1024 * 1024 ||
      !(await lstat(path)).isFile()
    )
      throw Error(`Invalid customer sample file ${filename}.`);
    const content = await readFile(path);
    if (
      content.length !== item.bytes ||
      !content.subarray(0, zipMagic.length).equals(zipMagic) ||
      createHash('sha256').update(content).digest('hex') !== item.sha256
    )
      throw Error(`Customer sample verification failed for ${filename}.`);
    await writeFile(join(target, filename), content);
  }
  await writeFile(join(target, 'manifest.json'), manifestBytes);
}
