'use client';
import { useState } from 'react';
import { FileJson, Play, SearchCheck } from 'lucide-react';
import type {
  PromptAssessment,
  PromptRequest,
  PromptAnswers,
} from '@/lib/engineering-service/contracts.generated';
import { assessPrompt, createPromptRun } from '@/lib/engineering-service/client';
import { saveFile } from './ui';
import './engineering-runs.css';

const example =
  'Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 80 x 55 mm.';
const labels: Record<string, string> = {
  supply_v: 'Power input (V)',
  adc_min_v: 'Minimum sensor voltage (V)',
  adc_max_v: 'Maximum sensor voltage (V)',
  cutoff_hz: 'Nominal filter cutoff (Hz)',
  pin_assignments: 'Pin assignments (role=GPIO)',
  adc_channels: 'Analog channel count',
  uart_baud: 'UART baud rate',
  width_mm: 'Board width (mm)',
  height_mm: 'Board height (mm)',
  sample_rate_hz: 'Nominal sampling rate (Hz)',
  sensor_current_ma: 'External sensor current (mA)',
};

export function PromptDesign({ onCreated }: { onCreated: (id: string) => void }) {
  const [prompt, setPrompt] = useState(example);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [assessment, setAssessment] = useState<PromptAssessment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function body(): PromptRequest {
    const supplied: Record<string, number | Record<string, string>> = {};
    for (const [field, text] of Object.entries(answers)) {
      if (!text.trim()) continue;
      if (field === 'pin_assignments') {
        const bindings: Record<string, string> = {};
        for (const item of text.split(/[,;\n]+/)) {
          const match = item.trim().match(/^(\w+)\s*=\s*(P[ABF]\d{1,2})$/i);
          if (!match) throw Error('Use role=GPIO, for example uart_tx=PA9, uart_rx=PA10.');
          bindings[match[1].toLowerCase()] = match[2].toUpperCase();
        }
        supplied[field] = bindings;
      } else {
        const value = Number(text);
        if (!Number.isFinite(value)) throw Error('Enter a finite numeric answer.');
        supplied[field] = value;
      }
    }
    return { prompt, answers: supplied as PromptAnswers, documents: [] };
  }
  async function check() {
    setBusy(true);
    setError('');
    try {
      setAssessment(await assessPrompt(body()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check the prompt.');
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    if (!assessment) return;
    setBusy(true);
    setError('');
    try {
      const run = await createPromptRun(body(), assessment, crypto.randomUUID());
      onCreated(run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the design run.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card er-panel pd-panel" aria-labelledby="prompt-design-title">
      <p className="eyebrow">Supported design family</p>
      <h2 id="prompt-design-title">Design an STM32 sensor board</h2>
      <p>
        Describe a low-voltage sensor and logic control board in English or Persian. Review the
        requirements, then generate a new native schematic, two-layer PCB, analog evidence and
        tested sensor/control firmware and a board test plan.
      </p>
      <p className="small muted">
        STM32F030K6 · regulated 5 V input · 1–2 analog inputs within 0–3.0 V · I²C · UART · SWD ·
        one logic output
      </p>
      <p className="small muted">
        Generated boards have separate design runs. Open their downloaded native project in KiCad.
      </p>
      <label className="field pd-prompt">
        <span>Board requirements</span>
        <textarea
          rows={7}
          maxLength={12000}
          dir="auto"
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            setAssessment(null);
            setAnswers({});
          }}
        />
      </label>
      <div className="er-actions">
        <button className="btn" disabled={busy || !prompt.trim()} onClick={check}>
          <SearchCheck size={15} />
          {busy
            ? 'Working…'
            : assessment?.questions.length
              ? 'Recheck with answers'
              : 'Check requirements'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {assessment && (
        <div className="pd-assessment">
          <p role="status" className={assessment.status === 'ready' ? 'note' : 'note amber'}>
            {assessment.status === 'ready'
              ? 'Requirements ready for supported synthesis'
              : assessment.status === 'unsupported'
                ? 'Request outside the supported design family'
                : 'Resolve these requirements before generation'}
          </p>
          {assessment.unsupported.length > 0 && (
            <ul>
              {assessment.unsupported.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          )}
          {assessment.questions.map((question, index) => (
            <label className="field pd-answer" key={question.field + index}>
              <span>{labels[question.field] || question.field}</span>
              <small>{question.message}</small>
              <input
                type={question.field === 'pin_assignments' ? 'text' : 'number'}
                step="any"
                value={answers[question.field] || ''}
                onChange={(e) =>
                  setAnswers((value) => ({ ...value, [question.field]: e.target.value }))
                }
              />
            </label>
          ))}
          {assessment.spec && assessment.design && (
            <>
              <p>
                <strong>{assessment.spec.adc_channels} analog channel(s)</strong> ·{' '}
                {assessment.spec.width_mm} × {assessment.spec.height_mm} mm ·{' '}
                {assessment.design.parts.length} placed parts · {assessment.spec.uart_baud} baud
              </p>
              <p className="small muted">
                Nominal cutoff and component-tolerance envelopes are checked separately. Full
                sensor/control application firmware and physical validation remain open.
              </p>
            </>
          )}
          <details>
            <summary>Sources, selections and declared assumptions</summary>
            <ul>
              {assessment.decisions.map((decision, index) => (
                <li key={'decision' + index}>{decision}</li>
              ))}
            </ul>
            <ul>
              {assessment.facts.map((fact, index) => (
                <li key={'fact' + index}>
                  <code>{fact.field}</code>: {fact.value} · <q dir="auto">{fact.excerpt}</q> ·{' '}
                  {fact.source_id}
                </li>
              ))}
            </ul>
          </details>
          {assessment.status === 'ready' && assessment.design && (
            <div className="er-actions">
              <button className="btn primary" disabled={busy} onClick={generate}>
                <Play size={15} />
                Generate STM32 design
              </button>
              <button
                className="btn"
                onClick={() =>
                  saveFile(
                    'stm32-design-draft.json',
                    JSON.stringify(assessment.design, null, 2),
                    'application/json',
                  )
                }
              >
                <FileJson size={15} />
                Download draft model
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
