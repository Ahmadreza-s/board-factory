import assert from 'node:assert/strict';
import test from 'node:test';
import { pirScenarios, simulatePir } from '../engineering/pir-policy-firmware/policy';

const edges = (scenario: unknown) => simulatePir(scenario).relay_transitions.slice(1);

test('warm-up ignores early motion and qualified motion renews the hold', () => {
  const result = simulatePir(pirScenarios.motion);
  assert.deepEqual(result.relay_transitions, [
    { at_ms: 0, output: false },
    { at_ms: 750, output: true },
    { at_ms: 2150, output: false },
  ]);
  assert.equal(result.on_ms, 1400);
  assert(result.events.some(({ at_ms, event }) => at_ms === 1350 && event === 'Hold renewed'));
});

test('power loss forces the output low and a PIR held high at reboot waits for a new low', () => {
  assert.deepEqual(edges(pirScenarios.restart), [
    { at_ms: 750, output: true },
    { at_ms: 1050, output: false },
    { at_ms: 2230, output: true },
    { at_ms: 3030, output: false },
  ]);
});

test('a short pulse and a stuck high signal do not create or renew the command', () => {
  assert.deepEqual(edges(pirScenarios.glitch), [
    { at_ms: 750, output: true },
    { at_ms: 1550, output: false },
  ]);
});

test('maximum on-time takes priority over renewals and requires a fresh low', () => {
  const result = simulatePir(pirScenarios.limit);
  assert.deepEqual(result.relay_transitions.slice(1), [
    { at_ms: 650, output: true },
    { at_ms: 2450, output: false },
    { at_ms: 2720, output: true },
    { at_ms: 3520, output: false },
  ]);
  assert(
    result.events.some(({ at_ms, event }) => at_ms === 2450 && event === 'Maximum on-time reached'),
  );
  assert.equal(result.physical_testing, 'pending');
});

test('falling input at confirmation cancels it and input order must be strict', () => {
  const input = {
    ...pirScenarios.motion,
    inputs: [
      { at_ms: 0, power: true, motion: false },
      { at_ms: 600, power: true, motion: true },
      { at_ms: 650, power: true, motion: false },
    ],
  };
  assert.deepEqual(edges(input), []);
  assert.throws(
    () => simulatePir({ ...input, inputs: [...input.inputs, input.inputs[2]] }),
    /strictly increasing/,
  );
});
