import assert from 'node:assert/strict';
import test from 'node:test';
import { samePromptRequest } from '../src/lab/prompt-state';
import type { PromptRequest } from '../src/lab/engine-contracts.generated';

test('clean server defaults preserve an accepted plan without a spurious brief revision', () => {
  const saved: PromptRequest = {
    prompt: 'STM32 sensor',
    answers: { adc_min_v: null, adc_max_v: null, pin_assignments: {} },
    documents: [],
  };
  assert.equal(samePromptRequest(saved, { prompt: 'STM32 sensor', answers: {} }), true);
  assert.equal(
    samePromptRequest(saved, { prompt: 'STM32 sensor', answers: { adc_min_v: 0 } }),
    false,
  );
});

test('pin order is immaterial while electrical and source changes invalidate the brief', () => {
  const saved: PromptRequest = {
    prompt: 'STM32 sensor',
    answers: { adc_min_v: 0, pin_assignments: { adc0: 'PA0', control: 'PB1' } },
    documents: [{ id: 'limits', title: 'Sensor data', text: 'Maximum 3 V' }],
  };
  const reordered: PromptRequest = {
    ...saved,
    answers: { pin_assignments: { control: 'PB1', adc0: 'PA0' }, adc_min_v: 0 },
  };
  assert.equal(samePromptRequest(saved, reordered), true);
  assert.equal(
    samePromptRequest(saved, { ...saved, answers: { ...saved.answers, adc_min_v: 0.1 } }),
    false,
  );
  assert.equal(
    samePromptRequest(saved, {
      ...saved,
      documents: [{ id: 'limits', title: 'Sensor data', text: 'Maximum 5 V' }],
    }),
    false,
  );
  assert.equal(saved.documents?.[0].text, 'Maximum 3 V');
});
