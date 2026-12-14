'use client';
import { useState } from 'react';
import { FileJson, Play, SearchCheck } from 'lucide-react';
import type {
  PromptAssessment,
  PromptRequest,
  PromptAnswers,
  RunReviewPlan,
} from '@/lib/engineering-service/contracts.generated';
import {
  type AgentPlanMode,
  assessPrompt,
  createPromptRun,
  planEngineeringAgents,
  planPromptRun,
  readEngineeringDocuments,
  staticEngineering,
} from '@/lib/engineering-service/client';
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
const reviews = {
  brief: 'Approve the technical brief',
  parts: 'Approve the listed parts for this prototype',
  changes: 'Approve the proposed CAD actions',
};
const emptyReview = { brief: false, parts: false, changes: false };

export function PromptDesign({ onCreated }: { onCreated: (id: string) => void }) {
  const [prompt, setPrompt] = useState(example);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [documents, setDocuments] = useState<NonNullable<PromptRequest['documents']>>([]);
  const [assessment, setAssessment] = useState<PromptAssessment | null>(null);
  const [plan, setPlan] = useState<RunReviewPlan | null>(null);
  const [agentMode, setAgentMode] = useState<AgentPlanMode>('local');
  const [agentPlan, setAgentPlan] = useState<Awaited<
    ReturnType<typeof planEngineeringAgents>
  > | null>(null);
  const [approved, setApproved] = useState(emptyReview);
  const [reviewer, setReviewer] = useState('');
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
    return { prompt, answers: supplied as PromptAnswers, documents };
  }
  function setSources(sources: NonNullable<PromptRequest['documents']>) {
    setDocuments(sources);
    setAnswers({});
    setAssessment(null);
    setPlan(null);
    setAgentPlan(null);
  }
  async function importSources(file: File) {
    setBusy(true);
    setError('');
    try {
      setSources(await readEngineeringDocuments(file));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Source documents could not be loaded.');
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    setBusy(true);
    setError('');
    setPlan(null);
    try {
      setAssessment(await assessPrompt(body()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check the prompt.');
    } finally {
      setBusy(false);
    }
  }
  async function review() {
    if (!assessment) return;
    setBusy(true);
    setError('');
    setApproved(emptyReview);
    try {
      setPlan(await planPromptRun(body(), assessment));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not prepare the review plan.');
    } finally {
      setBusy(false);
    }
  }
  async function consultAgents() {
    setBusy(true);
    setError('');
    setAgentPlan(null);
    try {
      setAgentPlan(await planEngineeringAgents(body(), agentMode));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not prepare the agent plan.');
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    if (!assessment || !plan || !Object.values(approved).every(Boolean)) return;
    setBusy(true);
    setError('');
    try {
      const run = await createPromptRun(
        body(),
        assessment,
        { ...approved, reviewer: reviewer.trim(), input_hash: plan.input_hash },
        crypto.randomUUID(),
      );
      setPlan(null);
      onCreated(run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the design run.');
      setPlan(null);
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
        {staticEngineering
          ? 'Check requirements and download the draft here. Use the local engineering workbench to run KiCad, build firmware, and review manufacturing files.'
          : 'Generated boards have separate design runs. Open their downloaded native project in KiCad.'}
      </p>
      <label className="field pd-prompt">
        <span>Board requirements</span>
        <textarea
          rows={7}
          maxLength={12000}
          dir="auto"
          value={prompt}
          disabled={busy}
          onChange={(e) => {
            setPrompt(e.target.value);
            setAssessment(null);
            setPlan(null);
            setAgentPlan(null);
            setAnswers({});
          }}
        />
      </label>
      <details>
        <summary>Source documents</summary>
        <label className="field">
          <span>Load source documents from JSON</span>
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void importSources(file);
            }}
          />
        </label>
        {documents.length > 0 && (
          <>
            <ul>
              {documents.map((document) => (
                <li key={document.id}>{document.title}</li>
              ))}
            </ul>
            <button type="button" className="btn" disabled={busy} onClick={() => setSources([])}>
              Remove source documents
            </button>
          </>
        )}
      </details>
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
      {!staticEngineering && (
        <details>
          <summary>Engineering agents</summary>
          <label className="field">
            <span>Agent planning mode</span>
            <select
              disabled={busy}
              value={agentMode}
              onChange={(e) => {
                setAgentMode(e.target.value === 'openai' ? 'openai' : 'local');
                setAgentPlan(null);
              }}
            >
              <option value="local">Local engineering rules</option>
              <option value="openai">OpenAI (send normalized engineering facts)</option>
            </select>
          </label>
          <button className="btn" disabled={busy || !prompt.trim()} onClick={consultAgents}>
            Run engineering agents
          </button>
          {agentPlan && (
            <div className="pd-assessment">
              <p role="status">
                Agent plan ready · {agentPlan.mode} ·{' '}
                {agentPlan.assessment_status.replaceAll('_', ' ')}
              </p>
              {agentPlan.agent_reports.map((report) => (
                <details key={report.role} open>
                  <summary>
                    {report.role[0].toUpperCase() + report.role.slice(1)} agent · {report.outcome}
                  </summary>
                  <ul>
                    {report.observations.map((item) => (
                      <li key={item.evidence_id}>
                        {item.observation} · <code>{item.evidence_id}</code>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </details>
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
                disabled={busy}
                onChange={(e) => {
                  setAnswers((value) => ({ ...value, [question.field]: e.target.value }));
                  setAgentPlan(null);
                }}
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
            <>
              <div className="er-actions">
                {!staticEngineering && !plan && (
                  <button className="btn primary" disabled={busy} onClick={review}>
                    Review before generating
                  </button>
                )}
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
              {plan && (
                <fieldset className="er-review" disabled={busy}>
                  <legend>Generation review</legend>
                  <p>
                    Design revision <code>{plan.design_revision}</code>
                  </p>
                  <details>
                    <summary>Proposed parts and footprints</summary>
                    <ul>
                      {assessment.design.parts.map((part) => (
                        <li key={part.reference}>
                          {part.reference} · {part.manufacturer_part_number || part.value} ·{' '}
                          {part.footprint}
                        </li>
                      ))}
                    </ul>
                  </details>
                  <ul>
                    {plan.actions.map((action) => (
                      <li key={action}>{action}</li>
                    ))}
                  </ul>
                  <label className="field">
                    <span>Generation reviewer</span>
                    <input
                      value={reviewer}
                      maxLength={80}
                      onChange={(e) => setReviewer(e.target.value)}
                    />
                  </label>
                  {(Object.keys(reviews) as (keyof typeof reviews)[]).map((key) => (
                    <div key={key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={approved[key]}
                          onChange={(e) => setApproved({ ...approved, [key]: e.target.checked })}
                        />{' '}
                        {reviews[key]}
                      </label>
                    </div>
                  ))}
                  <button
                    className="btn primary"
                    disabled={!reviewer.trim() || !Object.values(approved).every(Boolean)}
                    onClick={generate}
                  >
                    <Play size={15} /> Generate STM32 design
                  </button>
                </fieldset>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
