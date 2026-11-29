import type { Project } from '../project';
import { makeControllerFiles } from '../engineering/engineering';
import {
  remoteFirmware,
  remoteMakefile,
  remoteHarness,
  keyProfile,
  irFrame,
  remoteCarrierHz,
} from './transmitter';
import { stockSource, stockHex } from './stock-image';

export function remoteFirmwareFiles(p: Project): Record<string, string> {
  const source = remoteFirmware(p);
  const profile = keyProfile(p);
  return {
    'firmware/main.c': source,
    'firmware/Makefile': remoteMakefile,
    'firmware/README.md': remoteHarness,
    'firmware/profile.json': JSON.stringify(
      { ...profile, carrierHz: remoteCarrierHz, clockHz: 3333333 },
      null,
      2,
    ),
    ...(source === stockSource ? { 'firmware/remote.hex': stockHex } : {}),
    'firmware/build-manifest.txt':
      source === stockSource
        ? 'Matched stock image. ATtiny1614, AVR-GCC 14.2.0.\n'
        : 'Custom configuration. Build the supplied main.c to create a matching HEX.\n',
  };
}
export function remoteCoreFiles(p: Project) {
  const files = makeControllerFiles(p.config, p.daqParts);
  for (const name of Object.keys(files))
    if (name.startsWith('firmware/') || /README|assembly.txt/i.test(name)) delete files[name];
  return { ...files, 'REMOTE-ASSEMBLY.md': remoteHarness };
}
export function remoteTests(p: Project): Record<string, string> {
  const { keys, address } = keyProfile(p);
  return Object.fromEntries(
    keys.map((k) => [
      'simulation/ir/' + k.id + '-envelope.csv',
      'interval,start_us,duration_us,state\n' +
        irFrame(address, k.command)
          .pulses.map((v, i, a) =>
            [
              i + 1,
              a.slice(0, i).reduce((s, x) => s + x.us, 0),
              v.us,
              v.mark ? 'carrier' : 'space',
            ].join(','),
          )
          .join('\n'),
    ]),
  );
}
