'use client';

import { useState } from 'react';
import { pirScenarios, simulatePir } from '@/lib/engineering/pir-controller';
import { Field, saveFile } from './ui';

type ScenarioKey = keyof typeof pirScenarios;

function scenarioJson(key: ScenarioKey) {
  const { duration_ms, timing, inputs } = pirScenarios[key];
  return JSON.stringify({ duration_ms, timing, inputs }, null, 2);
}

export function PirControllerBench() {
  const [key, setKey] = useState<ScenarioKey>('motion');
  const [input, setInput] = useState(() => scenarioJson('motion'));
  const [result, setResult] = useState(() => simulatePir(pirScenarios.motion));
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);

  function choose(id: ScenarioKey) {
    setKey(id);
    setInput(scenarioJson(id));
    setResult(simulatePir(pirScenarios[id]));
    setError('');
    setChanged(false);
  }

  function run() {
    try {
      setResult(simulatePir(JSON.parse(input)));
      setError('');
      setChanged(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not simulate these input states.');
    }
  }

  return (
    <section className="card pad" id="pir-controller" aria-labelledby="pir-controller-title">
      <h2 id="pir-controller-title">PIR mirror controller simulation</h2>
      <p>
        Exercise the motion policy with an ideal isolated load command. All times are in
        milliseconds.
      </p>
      <div className="form-grid">
        <Field label="PIR scenario">
          <select value={key} onChange={(event) => choose(event.target.value as ScenarioKey)}>
            {Object.entries(pirScenarios).map(([id, scenario]) => (
              <option key={id} value={id}>
                {scenario.label}
              </option>
            ))}
          </select>
        </Field>
        <p role="status" aria-live="polite">
          {changed
            ? 'Input changed. Run again to update the trace.'
            : `Output on for ${result.on_ms} of ${result.duration_ms} ms.`}
        </p>
      </div>
      <details>
        <summary>Edit timing and input states</summary>
        <Field label="PIR scenario JSON">
          <textarea
            rows={9}
            spellCheck={false}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setChanged(true);
              setError('');
            }}
          />
        </Field>
      </details>
      <div className="er-actions">
        <button className="btn primary" onClick={run}>
          Run PIR simulation
        </button>
        <button
          className="btn"
          disabled={changed || Boolean(error)}
          onClick={() =>
            saveFile(
              'pir-controller-trace.json',
              JSON.stringify(result, null, 2),
              'application/json',
            )
          }
        >
          Export PIR trace
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <details open>
        <summary>Controller events</summary>
        {result.events.length ? (
          <ol aria-label="Controller events">
            {result.events.map(({ at_ms, event }) => (
              <li key={`${at_ms}:${event}`}>
                <code>{at_ms} ms</code> · {event}
              </li>
            ))}
          </ol>
        ) : (
          <p>No controller events.</p>
        )}
      </details>
      <p className="small muted">
        Behavioral simulation. Physical operation is pending verification.
      </p>
    </section>
  );
}
