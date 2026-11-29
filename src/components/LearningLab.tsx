'use client';
import { sitePath } from '@/lib/site-path';
import { readStored } from '@/lib/persistence';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, FlaskConical, Layers3, Plus, RotateCcw, Upload } from 'lucide-react';
import type { EditProject, Project } from '@/lib/project';
import {
  CSV_COLUMNS,
  FEATURES,
  TARGETS,
  datasetId,
  datasetJson,
  importMeasurementCsv,
  mergeMeasurements,
  parseDataset,
  predict,
  readMeasurement,
  syntheticMeasurements,
  trainFeedback,
  type Evaluation,
  type Inputs,
  type Measurement,
  type Target,
} from '@/lib/learning/feedback';
import { projectContext, suggestedNominal } from '@/lib/learning/context';
import {
  ANALYSIS_SKILLS,
  NEO_VERIFICATION_PLAN,
  verificationMarkdown,
} from '@/lib/learning/skills';
import { reviewBoard } from '@/lib/learning/review';
import { proposeRcRevision, rcTopology, revisionPatch } from '@/lib/learning/rc-revision';
import { BoardEvidence } from './BoardEvidence';
import './learning-lab.css';

const ROOT_KEY = 'board-factory.feedback.1';
const fmt = (x: number) =>
  Number(x.toPrecision(5)).toLocaleString('en-US', { maximumSignificantDigits: 5 });
const download = (name: string, text: string, type = 'application/json') => {
  const url = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};
const problem = (e: unknown) =>
  e instanceof Error ? e.message : 'This operation could not be completed.';
function readLocal(): Measurement[] {
  return (
    readStored(
      localStorage,
      ROOT_KEY,
      '.feedback.1',
      (text) => parseDataset(JSON.parse(text)),
      (rows) => datasetJson(rows),
    ) ?? []
  );
}
type Draft = {
  unitId: string;
  revision: string;
  instrument: string;
  nominal: string;
  measured: string;
  condition: string;
  ambient: string;
};
function initialForm(p: Project | undefined, target: Target): Draft {
  const d = TARGETS[target];
  return {
    unitId: '',
    revision: '',
    instrument: '',
    nominal: String(suggestedNominal(p, target)),
    condition: String(d.defaultCondition),
    ambient: '25',
    measured: '',
  };
}
function Dataset({
  p,
  edit,
  projectName,
}: {
  p?: Project;
  edit?: EditProject;
  projectName: string;
}) {
  const project = p?.id || 'local-prototype';
  const [target, setTarget] = useState<Target>(p?.kind === 'neo' ? 'thermal' : 'output'),
    [demo, setDemo] = useState(false);
  const [all, setAll] = useState<Measurement[]>([]),
    [form, setForm] = useState<Draft>(() =>
      initialForm(p, p?.kind === 'neo' ? 'thermal' : 'output'),
    ),
    [editId, setEditId] = useState('');
  const [message, setMessage] = useState(''),
    [failure, setFailure] = useState(''),
    [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [storage, setStorage] = useState(true),
    [loaded, setLoaded] = useState(false),
    [archiveReady, setArchiveReady] = useState(false);
  const upload = useRef<HTMLInputElement>(null),
    d = TARGETS[target];
  const board = useMemo(() => projectContext(p, target), [p, target]);
  const records = useMemo(
    () =>
      demo
        ? syntheticMeasurements(project, target, board)
        : all.filter(
            (r) => r.project === project && r.target === target && r.provenance === 'measured',
          ),
    [all, board, demo, project, target],
  );
  const recordHash = useMemo(() => datasetId(records), [records]);
  const stampKey =
    ROOT_KEY + '.training.' + project + '.' + target + '.' + (demo ? 'demo' : 'measured');
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Browser-only storage must be restored after server hydration.
      setAll(readLocal());
    } catch (e) {
      setStorage(false);
      setFailure(
        'Local storage could not be read. Export your dataset to retain this session. ' +
          problem(e),
      );
    }
    setLoaded(true);
    const sync = (event: StorageEvent) => {
      if (event.key === ROOT_KEY)
        try {
          setAll(readLocal());
        } catch (e) {
          setFailure(problem(e));
        }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore the cached training session only after browser storage is available.
    setArchiveReady(false);
    setEvaluation(null);
    try {
      if (localStorage.getItem(stampKey) === recordHash) setEvaluation(trainFeedback(records));
    } catch {
      // A missing or stale training stamp leaves the model untrained.
    }
  }, [recordHash, stampKey, loaded, records]);
  const [probe, setProbe] = useState({ nominal: '', condition: '', ambient: '25' });
  const [formSource, setFormSource] = useState<{
    p: typeof p;
    target: typeof target;
    demo: boolean;
  } | null>(null);
  if (
    !formSource ||
    formSource.p !== p ||
    formSource.target !== target ||
    formSource.demo !== demo
  ) {
    setFormSource({ p, target, demo });
    const f = initialForm(p, target);
    setForm(f);
    setEditId('');
    setArchiveReady(false);
    setMessage('');
    setFailure('');
    setProbe({ nominal: f.nominal, condition: f.condition, ambient: '25' });
  }
  const rowsByUnit = new Set(records.map((x) => x.unitId.trim().toLowerCase())).size;
  const cleanOnAction = () => {
    setMessage('');
    setFailure('');
  };
  function keep(incoming: Measurement[]) {
    let base = all;
    if (storage)
      try {
        base = readLocal();
      } catch {
        setStorage(false);
      }
    const combined = mergeMeasurements(base, incoming);
    if (storage)
      try {
        localStorage.setItem(ROOT_KEY, datasetJson(combined));
      } catch {
        setStorage(false);
        setMessage('Browser storage is full. Export the session dataset.');
      }
    setAll(combined);
    return combined;
  }
  function save() {
    cleanOnAction();
    try {
      const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
      const existing = editId ? records.find((x) => x.id === editId) : undefined;
      const row = readMeasurement({
        id: editId || crypto.randomUUID(),
        project,
        target,
        provenance: 'measured',
        unitId: form.unitId,
        revision: form.revision,
        instrument: form.instrument,
        nominal: num(form.nominal),
        measured: num(form.measured),
        condition: num(form.condition),
        ambient: num(form.ambient),
        board: existing?.board || board,
        timestamp: existing?.timestamp || new Date().toISOString(),
      });
      keep([row]);
      setEditId('');
      setForm({ ...form, measured: '' });
      setMessage('Measurement recorded. Retrain after adding or editing readings.');
    } catch (e) {
      setFailure(problem(e));
    }
  }
  async function importFile(file?: File) {
    if (!file) return;
    cleanOnAction();
    try {
      if (file.size > 2500000) throw Error('Choose a file of 2.5 MB or less.');
      const text = await file.text(),
        incoming = /\.csv$/i.test(file.name)
          ? importMeasurementCsv(text, project, target, board)
          : parseDataset(JSON.parse(text));
      if (incoming.some((r) => r.provenance === 'synthetic'))
        throw Error(
          'Import a measured dataset. Generated examples remain available under Synthetic example.',
        );
      keep(incoming);
      const count = incoming.filter(
        (r) => r.project === project && r.target === target && r.provenance === 'measured',
      ).length;
      setMessage(
        'Imported ' +
          incoming.length +
          ' readings. ' +
          count +
          ' measured rows match this project and target.',
      );
    } catch (e) {
      setFailure(problem(e));
    } finally {
      if (upload.current) upload.current.value = '';
    }
  }
  function archive() {
    cleanOnAction();
    try {
      const selection = new Set(records.map((r) => r.id)),
        base = storage ? readLocal() : all;
      const rest = base.filter((r) => !selection.has(r.id));
      if (storage) localStorage.setItem(ROOT_KEY, datasetJson(rest));
      setAll(rest);
      setArchiveReady(false);
      setEvaluation(null);
      setEditId('');
      setMessage(
        'The selected readings were archived from this browser. Restore the JSON export to continue training.',
      );
    } catch (e) {
      setFailure(problem(e));
    }
  }
  function train() {
    cleanOnAction();
    try {
      const out = trainFeedback(records);
      setEvaluation(out);
      if (storage)
        try {
          localStorage.setItem(stampKey, recordHash);
        } catch {
          // The trained model remains usable if its cache stamp cannot be saved.
        }
      setMessage(
        'Grouped validation completed. Deployment weights were refitted on the full selected dataset.',
      );
    } catch (e) {
      setFailure(problem(e));
    }
  }
  const currentModel = evaluation?.trained.dataId === recordHash ? evaluation : null;
  const probeInput: Inputs = {
    nominal: Number(probe.nominal),
    condition: Number(probe.condition),
    ambient: Number(probe.ambient),
    board,
  };
  const supported =
    probe.nominal.trim() &&
    probe.condition.trim() &&
    probe.ambient.trim() &&
    probeInput.nominal >= d.min &&
    probeInput.nominal <= d.max &&
    probeInput.condition >= d.condMin &&
    probeInput.condition <= d.condMax &&
    probeInput.ambient >= -60 &&
    probeInput.ambient <= 125;
  const inference = currentModel && supported ? predict(currentModel.trained, probeInput) : null;
  const editReading = (r: Measurement) => {
    setForm({
      unitId: r.unitId,
      revision: r.revision,
      instrument: r.instrument,
      nominal: String(r.nominal),
      measured: String(r.measured),
      condition: String(r.condition),
      ambient: String(r.ambient),
    });
    setEditId(r.id);
    setMessage('Editing a recorded measurement. Its original geometry snapshot is preserved.');
  };
  return (
    <div className="lr-stack">
      <section className="lr-card">
        <div className="lr-line">
          <div>
            <h3>Measurement dataset</h3>
            <p>
              {projectName} · {board.scope}
            </p>
          </div>
          <div className="lr-switch" aria-label="Dataset provenance">
            <button aria-pressed={!demo} onClick={() => setDemo(false)}>
              My measurements
            </button>
            <button aria-pressed={demo} onClick={() => setDemo(true)}>
              Synthetic example
            </button>
          </div>
        </div>
        <div className="lr-fields">
          <label>
            Prediction target
            <select value={target} onChange={(e) => setTarget(e.target.value as Target)}>
              {Object.entries(TARGETS).map(([id, m]) => (
                <option value={id} key={id}>
                  {m.name} ({m.unit})
                </option>
              ))}
            </select>
          </label>
          <span className="lr-meta">
            {records.length} readings · {rowsByUnit} distinct units or lots
          </span>
        </div>
        <p>{d.protocol}</p>
        <p className="lr-source">
          {demo
            ? 'The example readings are generated. Their validation score describes this synthetic dataset only.'
            : 'Measured rows stay in this browser. Each record preserves its revision, instrument and board geometry snapshot.'}
        </p>
        <div className="lr-tools">
          <button
            onClick={() =>
              download('feedback-' + target + '.json', datasetJson(records, currentModel))
            }
            disabled={!records.length}
          >
            <Download size={15} /> Export dataset
          </button>
          {!demo && (
            <>
              <button onClick={() => upload.current?.click()}>
                <Upload size={15} /> Import JSON or CSV
              </button>
              <input
                ref={upload}
                hidden
                type="file"
                accept=".csv,.json"
                onChange={(e) => void importFile(e.target.files?.[0])}
              />
              <button
                onClick={() =>
                  download('measurement-template.csv', CSV_COLUMNS.join(',') + '\r\n', 'text/csv')
                }
              >
                CSV template
              </button>
            </>
          )}
          <button className="lr-primary" onClick={train}>
            <RotateCcw size={15} /> Train and validate
          </button>
        </div>
        {!demo && records.length > 0 && (
          <details className="lr-archive">
            <summary>Archive this dataset</summary>
            <p>
              Save a JSON backup of this project and target before clearing its readings from
              browser storage. Other project datasets stay available.
            </p>
            <div className="lr-tools">
              <button
                onClick={() => {
                  download(
                    'archive-' + project + '-' + target + '.json',
                    datasetJson(records, currentModel),
                  );
                  setArchiveReady(true);
                }}
              >
                Download archive
              </button>
              <button disabled={!archiveReady} onClick={archive}>
                Remove these {records.length} saved readings
              </button>
            </div>
          </details>
        )}
      </section>
      {!storage && (
        <p className="lr-error" role="status">
          Browser persistence is unavailable. Export the dataset before leaving this session.
        </p>
      )}
      {!demo && (
        <form
          className="lr-card"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="lr-line">
            <h3>{editId ? 'Edit measurement' : 'Record prototype feedback'}</h3>
            {editId && (
              <button
                type="button"
                onClick={() => {
                  setEditId('');
                  setForm(initialForm(p, target));
                }}
              >
                Cancel edit
              </button>
            )}
          </div>
          <div className="lr-fields">
            {(
              [
                ['unitId', 'Unit or fabrication lot'],
                ['revision', 'Board revision'],
                ['instrument', 'Instrument or report reference'],
                ['nominal', 'Nominal model (' + d.unit + ')'],
                ['measured', 'Measured value (' + d.unit + ')'],
                ['condition', d.condition + ' (' + d.conditionUnit + ')'],
                ['ambient', 'Ambient temperature (°C)'],
              ] as const
            ).map(([key, label], i) => (
              <label key={key}>
                {label}
                <input
                  required
                  type={i < 3 ? 'text' : 'number'}
                  step={i < 3 ? undefined : 'any'}
                  maxLength={i < 3 ? 160 : undefined}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <div className="lr-line">
            <small>
              {board.areaCm2
                ? board.componentCount +
                  ' parts · ' +
                  board.netCount +
                  ' nets · ' +
                  fmt(board.areaCm2) +
                  ' cm² · ' +
                  board.viaCount +
                  ' vias'
                : board.scope}
            </small>
            <button className="lr-primary" type="submit">
              <Plus size={15} />
              {editId ? 'Save correction' : 'Record reading'}
            </button>
          </div>
        </form>
      )}
      {failure && (
        <p className="lr-alert" role="alert">
          {failure}
        </p>
      )}
      {message && (
        <p className="lr-status" role="status">
          {message}
        </p>
      )}
      {currentModel ? (
        <section className="lr-card">
          <div className="lr-line">
            <h3>Held-out prototype performance</h3>
            <button
              onClick={() =>
                download(
                  'feedback-weights-' + target + '.json',
                  JSON.stringify(
                    {
                      format: 'board-factory-residual-model',
                      version: 1,
                      features: FEATURES,
                      unit: d.unit,
                      fit: 'Ridge λ=1, unpenalized intercept',
                      weights: currentModel.trained,
                    },
                    null,
                    2,
                  ),
                )
              }
            >
              <Download size={15} /> Export weights
            </button>
          </div>
          <div className="lr-metrics">
            {[
              ['Nominal MAE', currentModel.baselineMae],
              ['Learned MAE', currentModel.modelMae],
              ['Learned RMSE', currentModel.rmse],
            ].map(([name, value]) => (
              <div key={name}>
                <small>{name}</small>
                <strong>
                  {fmt(Number(value))} <em>{d.unit}</em>
                </strong>
              </div>
            ))}
          </div>
          <p>
            {currentModel.nTrain} training rows · {currentModel.nTest} held-out rows. Held-out
            units: {currentModel.testUnits.join(', ')}. Repeated observations of a unit always stay
            together.
          </p>
          <p>
            {currentModel.beatsBaseline
              ? 'The correction reduced mean absolute error on these held-out units.'
              : 'The nominal estimate matched or beat the correction on these held-out units. Collect independent measurements before using the correction.'}
          </p>
          <details>
            <summary>Inspect validation points and model</summary>
            <div className="lr-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Held-out unit</th>
                    <th>Nominal</th>
                    <th>Corrected</th>
                    <th>Measured</th>
                  </tr>
                </thead>
                <tbody>
                  {currentModel.points.slice(0, 40).map((m, i) => (
                    <tr key={i}>
                      <td>{m.unitId}</td>
                      <td>{fmt(m.nominal)}</td>
                      <td>{fmt(m.predicted)}</td>
                      <td>{fmt(m.actual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              A seven-feature ridge model predicts the difference between measured and nominal
              values. Scaling and validation weights are learned only from the training groups.
              Exported inference weights use all {currentModel.trained.count} rows after scoring.
            </p>
          </details>
          <h4>Predict a new operating point</h4>
          <div className="lr-fields">
            {(
              [
                ['nominal', 'Nominal (' + d.unit + ')'],
                ['condition', d.condition + ' (' + d.conditionUnit + ')'],
                ['ambient', 'Ambient (°C)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  step="any"
                  value={probe[key]}
                  onChange={(e) => setProbe({ ...probe, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {inference ? (
            <div className="lr-prediction">
              <strong>
                {fmt(inference.value)} {d.unit}
              </strong>
              <span>
                Estimated value · correction {inference.correction >= 0 ? '+' : ''}
                {fmt(inference.correction)} {d.unit}
              </span>
              <p>
                {inference.outOfDomain.length
                  ? 'Extrapolation on ' +
                    inference.outOfDomain.join(', ') +
                    '. Collect a nearby operating point before using this estimate.'
                  : inference.value < d.min || inference.value > d.max
                    ? 'The prediction exceeds the physical bounds for this target. Recheck the setup.'
                    : !currentModel.beatsBaseline
                      ? 'Use the nominal estimate until independent validation shows an improvement.'
                      : d.followup}
              </p>
            </div>
          ) : (
            <p>Enter a valid operating point within the supported target range.</p>
          )}
        </section>
      ) : (
        <section className="lr-card">
          <h3>Calibration model</h3>
          <p>
            Train on at least eight actual readings across four separately identified units or lots.
            The model compares held-out prediction error with the original engineering estimate.
            Geometry changes and operating conditions are learned from the saved snapshots.
          </p>
        </section>
      )}
      {p && edit && target === 'cutoff' && !demo && <Revision p={p} edit={edit} all={all} />}
      {!!records.length && (
        <details className="lr-card">
          <summary>Inspect readings ({records.length})</summary>
          <div className="lr-scroll">
            <table>
              <thead>
                <tr>
                  <th>Unit / revision</th>
                  <th>Nominal</th>
                  <th>Measured</th>
                  <th>{d.condition}</th>
                  <th>Instrument</th>
                  {!demo && <th>Edit</th>}
                </tr>
              </thead>
              <tbody>
                {records
                  .slice(-80)
                  .reverse()
                  .map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.unitId} / {r.revision}
                      </td>
                      <td>{fmt(r.nominal)}</td>
                      <td>{fmt(r.measured)}</td>
                      <td>{fmt(r.condition)}</td>
                      <td>{r.instrument}</td>
                      {!demo && (
                        <td>
                          <button aria-label={'Edit ' + r.unitId} onClick={() => editReading(r)}>
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {records.length > 80 && (
            <p>Showing the latest 80 rows. The dataset export contains all readings.</p>
          )}
        </details>
      )}
    </div>
  );
}

function Revision({ p, edit, all }: { p: Project; edit: EditProject; all: Measurement[] }) {
  const rc = rcTopology(p.circuit),
    board = useMemo(() => projectContext(p, 'cutoff'), [p]);
  const [selected, setSelected] = useState(p.id),
    [target, setTarget] = useState(String(Math.round(rc?.cutoff || 1000))),
    [amplitude, setAmplitude] = useState('1'),
    [ambient, setAmbient] = useState('25');
  const [confirmed, setConfirmed] = useState(false),
    [message, setMessage] = useState('');
  const sources = useMemo(
    () => [
      ...new Set([
        p.id,
        ...all
          .filter((r) => r.target === 'cutoff' && r.provenance === 'measured')
          .map((r) => r.project),
      ]),
    ],
    [p.id, all],
  );
  const preview = useMemo(() => {
    if (!rc)
      return {
        reason: 'Open a first-order RC project to adjust its cutoff using validated measurements.',
      };
    const rows = all.filter(
      (r) => r.project === selected && r.target === 'cutoff' && r.provenance === 'measured',
    );
    if (![target, amplitude, ambient].every((x) => x.trim()))
      return { reason: 'Enter the target, excitation and ambient for this revision.' };
    try {
      return proposeRcRevision(
        p,
        board,
        rows,
        trainFeedback(rows),
        Number(target),
        Number(amplitude),
        Number(ambient),
      );
    } catch (e) {
      return { reason: problem(e) };
    }
  }, [p, board, rc, all, selected, target, amplitude, ambient]);
  const [reviewSource, setReviewSource] = useState({
    p,
    selected,
    target,
    amplitude,
    ambient,
    all,
  });
  if (
    reviewSource.p !== p ||
    reviewSource.selected !== selected ||
    reviewSource.target !== target ||
    reviewSource.amplitude !== amplitude ||
    reviewSource.ambient !== ambient ||
    reviewSource.all !== all
  ) {
    setReviewSource({ p, selected, target, amplitude, ambient, all });
    setConfirmed(false);
    setMessage('');
  }
  const option = 'option' in preview ? preview.option : undefined;
  return (
    <section className="lr-card">
      <h3>Apply a calibrated component revision</h3>
      <p>
        Fit a measured cutoff profile to this circuit. The preview checks independent held-out
        units, board features, resistor value and the measured operating range before suggesting a
        standard capacitor.
      </p>
      <div className="lr-fields">
        <label>
          Measured source project
          <select value={selected} onChange={(e) => setSelected(e.target.value)}>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s === p.id ? 'Current project' : s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Requested cutoff (Hz)
          <input
            type="number"
            step="any"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        <label>
          Excitation (V)
          <input
            type="number"
            step="any"
            value={amplitude}
            onChange={(e) => setAmplitude(e.target.value)}
          />
        </label>
        <label>
          Ambient (°C)
          <input
            type="number"
            step="any"
            value={ambient}
            onChange={(e) => setAmbient(e.target.value)}
          />
        </label>
      </div>
      <p>{preview.reason}</p>
      {option && (
        <>
          <div className="lr-metrics">
            <div>
              <small>{option.ref} · capacitance</small>
              <strong>
                {fmt(option.oldF * 1e9)} → {fmt(option.newF * 1e9)} <em>nF</em>
              </strong>
            </div>
            <div>
              <small>Expected cutoff</small>
              <strong>
                {fmt(option.currentHz)} → {fmt(option.predictedHz)} <em>Hz</em>
              </strong>
            </div>
            <div>
              <small>New nominal cutoff</small>
              <strong>
                {fmt(option.nominalHz)} <em>Hz</em>
              </strong>
            </div>
          </div>
          <label className="lr-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{' '}
            I verified the equivalent source impedance, loading, package, dielectric and measurement
            fixture for this revision.
          </label>
          <button
            className="lr-primary"
            disabled={!confirmed}
            onClick={() => {
              try {
                edit(revisionPatch(p, option));
                setConfirmed(false);
                setMessage(
                  'Applied the capacitor revision. Measure the revised first article and record the result.',
                );
              } catch (e) {
                setMessage(problem(e));
              }
            }}
          >
            Apply to circuit
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
type StageRecord = {
  status: 'Open' | 'Evidence recorded' | 'Reviewed';
  reference: string;
  reviewer: string;
};
const blankStage = (): StageRecord => ({ status: 'Open', reference: '', reviewer: '' });
function stageRecords(value: unknown): Record<string, StageRecord> {
  const result: Record<string, StageRecord> = {};
  if (typeof value !== 'object' || !value) return result;
  for (const s of NEO_VERIFICATION_PLAN) {
    const item = (value as Record<string, unknown>)[s.id];
    if (typeof item !== 'object' || !item) continue;
    const r = item as Record<string, unknown>,
      reference = typeof r.reference === 'string' ? r.reference.slice(0, 250) : '',
      reviewer = typeof r.reviewer === 'string' ? r.reviewer.slice(0, 100) : '';
    const status =
      r.status === 'Reviewed' && reference.trim() && reviewer.trim()
        ? 'Reviewed'
        : r.status !== 'Open' && reference.trim()
          ? 'Evidence recorded'
          : 'Open';
    result[s.id] = { status, reference, reviewer };
  }
  return result;
}
function Verification({ projectId }: { projectId: string }) {
  const key = ROOT_KEY + '.verification.' + projectId;
  const [rows, setRows] = useState<Record<string, StageRecord>>({}),
    [message, setMessage] = useState('');
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate this project's persisted verification records on the client.
      setRows(stageRecords(JSON.parse(localStorage.getItem(key) || '{}')));
    } catch {
      setRows({});
      setMessage('Browser records could not be read. Export new records before closing.');
    }
  }, [key]);
  const save = (id: string, patch: Partial<StageRecord>) => {
    const existing = rows[id] || blankStage(),
      row = { ...existing, ...patch };
    if (
      (row.status === 'Reviewed' && (!row.reference.trim() || !row.reviewer.trim())) ||
      (row.status === 'Evidence recorded' && !row.reference.trim())
    ) {
      if ('status' in patch) {
        setMessage('Record an evidence reference. A reviewed stage also requires a reviewer.');
        return;
      }
      row.status = 'Open';
    }
    const next = { ...rows, [id]: row };
    setRows(next);
    setMessage('');
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setMessage('This browser cannot save the record. Export a copy.');
    }
  };
  return (
    <section className="lr-stack">
      <header className="lr-card">
        <div className="lr-line">
          <div>
            <h3>NEO prototype verification</h3>
            <p>
              {Object.values(rows).filter((x) => x.status === 'Reviewed').length} of{' '}
              {NEO_VERIFICATION_PLAN.length} stages marked reviewed for this project.
            </p>
          </div>
          <div className="lr-tools">
            <button
              onClick={() =>
                download('neo-verification.md', verificationMarkdown(), 'text/markdown')
              }
            >
              <Download size={15} /> Plan
            </button>
            <button
              onClick={() =>
                download(
                  'neo-verification-record.json',
                  JSON.stringify({ version: 1, project: projectId, records: rows }, null, 2),
                )
              }
            >
              Export record
            </button>
          </div>
        </div>
        <p>
          Each stage relates a published requirement to a physical test or qualification record.
          Attach a report reference and reviewer to track the evidence for a specific prototype.
        </p>
      </header>
      {message && (
        <p className="lr-error" role="status">
          {message}
        </p>
      )}
      {NEO_VERIFICATION_PLAN.map((s) => {
        const row = rows[s.id] || blankStage();
        return (
          <details className="lr-card lr-detail" key={s.id}>
            <summary>
              <span>
                <small>{s.stage}</small>
                {s.title}
              </span>
              <em>{row.status}</em>
            </summary>
            <dl className="lr-dl">
              {[
                ['Catalog evidence', s.catalog],
                ['Open design information', s.uncertainty],
                ['Verification method', s.method],
                ['Evidence to retain', s.record],
                ['Acceptance review', s.decision],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="lr-links">
              {s.sources.map((x) => (
                <a key={x.url} href={sitePath(x.url)} target="_blank" rel="noreferrer">
                  {x.name}
                </a>
              ))}
            </div>
            <div className="lr-fields">
              <label>
                Report ID or file reference
                <input
                  maxLength={250}
                  value={row.reference}
                  onChange={(e) => save(s.id, { reference: e.target.value })}
                />
              </label>
              <label>
                Reviewer
                <input
                  maxLength={100}
                  value={row.reviewer}
                  onChange={(e) => save(s.id, { reviewer: e.target.value })}
                />
              </label>
              <label>
                Review state
                <select
                  value={row.status}
                  onChange={(e) => save(s.id, { status: e.target.value as StageRecord['status'] })}
                >
                  {['Open', 'Evidence recorded', 'Reviewed'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
          </details>
        );
      })}
    </section>
  );
}
function Analysis({ p }: { p?: Project }) {
  const findings = useMemo(() => (p ? reviewBoard(p) : []), [p]);
  return (
    <section className="lr-stack">
      {p && (
        <div className="lr-card">
          <h3>Current project checks</h3>
          <div className="lr-findings">
            {findings.map((f) => (
              <article key={f.skill}>
                <div className="lr-line">
                  <strong>{ANALYSIS_SKILLS.find((s) => s.id === f.skill)?.title}</strong>
                  <small>{f.status}</small>
                </div>
                <p>{f.result}</p>
                <p>{f.next}</p>
              </article>
            ))}
          </div>
        </div>
      )}
      <div className="lr-card">
        <h3>Engineering analysis skills</h3>
        <p>
          Open an analysis method to inspect the required inputs, reproducible procedure and
          evidence to retain.
        </p>
      </div>
      {ANALYSIS_SKILLS.map((s) => (
        <details className="lr-card lr-detail" key={s.id}>
          <summary>
            <span>{s.title}</span>
            <BookOpen size={17} />
          </summary>
          <p>{s.description}</p>
          <dl className="lr-dl">
            <div>
              <dt>Required inputs</dt>
              <dd>{s.inputs.join(' · ')}</dd>
            </div>
            <div>
              <dt>Procedure</dt>
              <dd>
                <ol>
                  {s.steps.map((v) => (
                    <li key={v}>{v}</li>
                  ))}
                </ol>
              </dd>
            </div>
            <div>
              <dt>Expected evidence</dt>
              <dd>{s.evidence}</dd>
            </div>
            <div>
              <dt>Interpretation</dt>
              <dd>{s.boundary}</dd>
            </div>
          </dl>
          <div className="lr-links">
            <a download href={sitePath('/analysis-skills/' + s.id + '/SKILL.md')}>
              Download skill (Markdown)
            </a>
            {s.sources.map((src) => (
              <a key={src.url} href={sitePath(src.url)} target="_blank" rel="noreferrer">
                {src.name}
              </a>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
export function LearningLab({
  p,
  edit,
  projectName,
}: { p?: Project; edit?: EditProject; projectName?: string } = {}) {
  const [panel, setPanel] = useState('feedback');
  const tabs = [
    { id: 'feedback', label: 'Feedback model', icon: FlaskConical },
    { id: 'analysis', label: 'Board analysis', icon: Layers3 },
    ...(p && edit ? [{ id: 'evidence', label: 'Board evidence', icon: BookOpen }] : []),
    ...(!p || p.kind === 'neo'
      ? [{ id: 'verification', label: 'NEO verification', icon: BookOpen }]
      : []),
  ];
  return (
    <div className="learning-lab">
      <header className="lr-head">
        <h1>Design intelligence</h1>
        <p>Connect design predictions to measured hardware and fabrication results.</p>
      </header>
      <nav className="lr-tabs" aria-label="Learning lab views">
        {tabs.map((t) => (
          <button key={t.id} aria-pressed={panel === t.id} onClick={() => setPanel(t.id)}>
            <t.icon size={16} />
            {t.label}
          </button>
        ))}
      </nav>
      {panel === 'evidence' && p && edit ? (
        <BoardEvidence p={p} edit={edit} />
      ) : panel === 'analysis' ? (
        <Analysis p={p} />
      ) : panel === 'verification' && (!p || p.kind === 'neo') ? (
        <Verification key={p?.id || 'neo'} projectId={p?.id || 'neo'} />
      ) : (
        <Dataset
          key={p?.id || 'local'}
          p={p}
          edit={edit}
          projectName={projectName || p?.title || 'Local prototype'}
        />
      )}
    </div>
  );
}
