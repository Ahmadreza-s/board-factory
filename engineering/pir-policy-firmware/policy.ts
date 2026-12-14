export type PirInput = { at_ms: number; power: boolean; motion: boolean };
export type PirTiming = {
  warmup_ms: number;
  confirm_ms: number;
  hold_ms: number;
  max_on_ms: number;
};
export type PirScenario = { duration_ms: number; timing: PirTiming; inputs: PirInput[] };
type RelayTransition = { at_ms: number; output: boolean };

const timing = { warmup_ms: 500, confirm_ms: 50, hold_ms: 800, max_on_ms: 1800 };

function timeline(events: [number, boolean, boolean][]): PirInput[] {
  return events.map(([at_ms, power, motion]) => ({ at_ms, power, motion }));
}

export const pirScenarios = {
  motion: {
    label: 'Motion and retrigger',
    duration_ms: 2600,
    timing,
    inputs: timeline([
      [0, true, false],
      [100, true, true],
      [300, true, false],
      [700, true, true],
      [850, true, false],
      [1300, true, true],
      [1440, true, false],
    ]),
  },
  restart: {
    label: 'Power loss and restart',
    duration_ms: 3400,
    timing,
    inputs: timeline([
      [0, true, false],
      [700, true, true],
      [930, true, false],
      [1050, false, false],
      [1400, true, true],
      [2110, true, false],
      [2180, true, true],
      [2280, true, false],
    ]),
  },
  glitch: {
    label: 'Short pulses and stuck motion',
    duration_ms: 2800,
    timing,
    inputs: timeline([
      [0, true, false],
      [570, true, true],
      [600, true, false],
      [700, true, true],
      [1200, true, true],
      [2020, true, false],
    ]),
  },
  limit: {
    label: 'Repeated motion and maximum on-time',
    duration_ms: 3650,
    timing,
    inputs: timeline([
      [0, true, false],
      [600, true, true],
      [740, true, false],
      [1200, true, true],
      [1330, true, false],
      [1810, true, true],
      [1950, true, false],
      [2350, true, true],
      [2600, true, false],
      [2670, true, true],
      [2810, true, false],
    ]),
  },
} satisfies Record<string, PirScenario & { label: string }>;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Expected a scenario object.');
  }
  return value as Record<string, unknown>;
}

function milliseconds(value: unknown, name: string, minimum: number, maximum = 120000): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw Error(`${name} must be a whole number between ${minimum} and ${maximum} ms.`);
  }
  return value;
}

export function readPirScenario(value: unknown): PirScenario {
  const raw = object(value);
  const duration_ms = milliseconds(raw.duration_ms, 'Duration', 1);
  const intervals = object(raw.timing);
  const timing = {
    warmup_ms: milliseconds(intervals.warmup_ms, 'Warm-up', 0),
    confirm_ms: milliseconds(intervals.confirm_ms, 'Confirmation', 1),
    hold_ms: milliseconds(intervals.hold_ms, 'Hold', 1),
    max_on_ms: milliseconds(intervals.max_on_ms, 'Maximum on-time', 1),
  };
  if (timing.max_on_ms < timing.hold_ms)
    throw Error('Maximum on-time must be at least one hold interval.');
  if (!Array.isArray(raw.inputs) || !raw.inputs.length)
    throw Error('Provide input states beginning at 0 ms.');
  if (raw.inputs.length > 1999) throw Error('Provide at most 1,999 input states for SPICE replay.');

  let previous = -1;
  const inputs = raw.inputs.map((value, index) => {
    const { at_ms: rawTime, power, motion } = object(value);
    const at_ms = milliseconds(rawTime, `Input ${index + 1} time`, 0, duration_ms - 1);
    if ((index === 0 && at_ms !== 0) || at_ms <= previous) {
      throw Error('Input states must start at 0 ms and have strictly increasing timestamps.');
    }
    if (typeof power !== 'boolean' || typeof motion !== 'boolean') {
      throw Error('Power and motion must be true or false.');
    }
    previous = at_ms;
    return { at_ms, power, motion };
  });
  return { duration_ms, timing, inputs };
}

export function simulatePir(raw: unknown) {
  const scenario = readPirScenario(raw);
  const { duration_ms, timing, inputs } = scenario;
  const relay_transitions: RelayTransition[] = [{ at_ms: 0, output: false }];
  const events: { at_ms: number; event: string }[] = [];
  let nextInput = 0;
  let power = false;
  let motion = false;
  let armed = false;
  let output = false;
  let readyAt = Infinity;
  let confirmAt = Infinity;
  let holdUntil = Infinity;
  let limitAt = Infinity;
  let onSince = 0;
  let on_ms = 0;

  function relay(at_ms: number, state: boolean, event: string) {
    output = state;
    relay_transitions.push({ at_ms, output });
    events.push({ at_ms, event });
    if (output) onSince = at_ms;
    else on_ms += at_ms - onSince;
  }

  for (let at_ms = 0; at_ms < duration_ms; at_ms++) {
    const change = inputs[nextInput];
    if (change?.at_ms === at_ms) {
      nextInput++;
      if (change.power !== power) {
        power = change.power;
        armed = false;
        confirmAt = Infinity;
        if (power) {
          readyAt = at_ms + timing.warmup_ms;
          events.push({ at_ms, event: 'Warm-up started' });
        } else {
          if (output) relay(at_ms, false, 'Power lost');
          readyAt = Infinity;
        }
      }
      motion = change.motion;
    }
    if (at_ms < readyAt) continue;
    if (at_ms === readyAt) events.push({ at_ms, event: 'Warm-up ended' });

    if (!motion) {
      armed = true;
      if (confirmAt !== Infinity) events.push({ at_ms, event: 'Short pulse ignored' });
      confirmAt = Infinity;
    } else if (armed) {
      armed = false;
      confirmAt = at_ms + timing.confirm_ms;
    }

    if (output && at_ms === limitAt) {
      relay(at_ms, false, 'Maximum on-time reached');
      confirmAt = Infinity;
      armed = false;
      continue;
    }
    if (at_ms === confirmAt) {
      confirmAt = Infinity;
      holdUntil = at_ms + timing.hold_ms;
      if (output) events.push({ at_ms, event: 'Hold renewed' });
      else {
        relay(at_ms, true, 'Motion confirmed');
        limitAt = at_ms + timing.max_on_ms;
      }
    }
    if (output && at_ms === holdUntil) relay(at_ms, false, 'Hold expired');
  }

  if (output) on_ms += duration_ms - onSince;
  return {
    evidence_kind: 'behavioral_simulation',
    physical_testing: 'pending',
    engineering_approved: false,
    duration_ms,
    timing,
    inputs,
    relay_transitions,
    events,
    on_ms,
    output_at_end: output,
  } as const;
}
