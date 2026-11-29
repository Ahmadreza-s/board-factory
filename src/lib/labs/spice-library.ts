import { diodeModel } from './devices';
import type { CircuitPart } from './circuit-lab';

type Model = { type: 'D' | 'E' | 'M' | 'Q'; value: number };
const node = /^[a-z0-9][a-z0-9_-]{0,15}$/i;
const ref = /^[DEQMJS][a-z0-9_]{0,13}$/i;
const number = '[+\\-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+\\-]?\\d+)?';

export class SpiceLibrary {
  private models = new Map<string, Model>();
  private required = new Map<CircuitPart, string>();
  constructor(private own: boolean) {}

  read(row: string): CircuitPart | null | undefined {
    const words = row.trim().split(/\s+/);
    if (words[0].toLowerCase() === '.model') {
      const m = row.match(/^\.model\s+([\w]+)\s+(D|NPN|NMOS)\s*\(([^()]+)\)$/i);
      if (!m) throw Error('Unsupported SPICE model definition.');
      const name = m[1].toUpperCase(),
        kind = m[2].toUpperCase(),
        params: Record<string, number> = {};
      for (const pair of m[3].trim().split(/[\s,]+/)) {
        const kv = pair.match(new RegExp('^([A-Z]+)=(' + number + ')$', 'i'));
        if (!kv || Object.hasOwn(params, kv[1].toUpperCase()))
          throw Error('Invalid or repeated model parameter.');
        params[kv[1].toUpperCase()] = Number(kv[2]);
      }
      const keys = Object.keys(params).sort().join();
      let model: Model | undefined;
      if (kind === 'D' && keys === 'IS,N') {
        const type = (['D', 'E'] as const).find(
          (t) => diodeModel[t].is === params.IS && diodeModel[t].n === params.N,
        );
        if (type) model = { type, value: 1 };
      } else if (kind === 'NPN' && keys === 'BF,BR,IS' && params.IS === 1e-14 && params.BR === 1)
        model = { type: 'Q', value: params.BF };
      else if (
        kind === 'NMOS' &&
        keys === 'IS,KP,LAMBDA,LEVEL,VTO' &&
        params.LEVEL === 1 &&
        params.IS === 1e-14 &&
        params.KP === 0.08 &&
        params.LAMBDA === 0.02
      )
        model = { type: 'M', value: params.VTO };
      if (!model)
        throw Error('This semiconductor model uses parameters outside the supported library.');
      if (this.models.has(name)) throw Error('Repeated model ' + name + '.');
      this.models.set(name, model);
      return null;
    }
    let type: CircuitPart['type'],
      id = words[0].toUpperCase(),
      v = 1,
      p = words[1],
      n = words[2],
      base: string | undefined,
      model: string | undefined;
    if (this.own && /^\*\s+connector\s+/i.test(row)) {
      if (words.length !== 5) throw Error('Invalid connector declaration.');
      type = 'J';
      id = words[2].toUpperCase();
      p = words[3];
      n = words[4];
    } else if (this.own && /^R_SWITCH_S/i.test(id)) {
      type = 'S';
      id = id.slice(9);
      if (words.length !== 4 || ![0.1, 1e9].includes(Number(words[3])))
        throw Error('Unknown switch resistance.');
      v = Number(words[3]) === 0.1 ? 1 : 0;
    } else if (/^D/i.test(id) && words.length === 4) {
      type = id.startsWith('D_LED_E') ? 'E' : 'D';
      if (type === 'E') id = id.slice(6);
      model = words[3];
    } else if (/^Q/i.test(id) && words.length === 5) {
      type = 'Q';
      base = words[2];
      n = words[3];
      model = words[4];
    } else if (/^M/i.test(id) && words.length === 8) {
      type = 'M';
      base = words[2];
      n = words[3];
      model = words[5];
      if (
        words[4] !== n ||
        !['L=1U,W=1U', 'L=1E-6,W=1E-6'].includes(
          words.slice(6).join(',').toUpperCase().split(',').sort().join(','),
        )
      )
        throw Error('MOSFET import requires source-tied bulk and matching 1 µm W and L.');
    } else return undefined;
    if (
      !ref.test(id) ||
      id[0] !== type ||
      ![p, n, ...(base ? [base] : [])].every((x) => node.test(x))
    )
      throw Error('Invalid component reference or node.');
    const canonical = (s: string) => (s.toLowerCase() === 'gnd' ? '0' : s.toLowerCase());
    const part: CircuitPart = {
      type,
      id,
      p: canonical(p),
      n: canonical(n),
      value: v,
      ...(base ? { base: canonical(base) } : {}),
    };
    if (model) this.required.set(part, model.toUpperCase());
    return part;
  }

  resolve(): void {
    for (const [part, name] of this.required) {
      const model = this.models.get(name);
      if (!model || model.type !== part.type)
        throw Error('No matching library model for ' + part.id + ' (' + name + ').');
      part.value = model.value;
    }
  }
}
