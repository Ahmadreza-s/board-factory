'use client';
import { useMemo } from 'react';
import { Download, Thermometer, ChartNoAxesColumn, Settings2 } from 'lucide-react';
import type { EditProject, Project } from '../lib/project';
import {
  normalizeStudy,
  thermalBudget,
  toleranceStudy,
  variationCSV,
  type Study,
} from '../lib/analysis/variation';
import { Field, Note, saveFile } from './ui';

export function AnalysisBench({
  p,
  edit,
  thermal = false,
}: {
  p: Project;
  edit: EditProject;
  thermal?: boolean;
}) {
  const s = useMemo(() => normalizeStudy(p.study), [p.study]);
  const result = useMemo(() => {
    if (thermal) return null;
    try {
      return { data: toleranceStudy(p.circuit, s) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [p.circuit, s, thermal]);
  function field(k: keyof Study, label: string, min: number, max: number, step: number) {
    return (
      <Field label={label}>
        <input
          key={k + '-' + s[k]}
          type="number"
          min={min}
          max={max}
          step={step}
          defaultValue={s[k]}
          onBlur={(e) => {
            if (e.target.value && e.target.checkValidity())
              edit({ study: { ...s, [k]: +e.target.value } });
            else e.target.value = String(s[k]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </Field>
    );
  }
  const t = thermalBudget(p.config.variant, s),
    data = result?.data;
  const digits = (v: number) => Number(v.toPrecision(6)).toString();
  return (
    <section className="card below">
      <div className="panel-head">
        <span className="panel-title">
          {thermal ? <Thermometer size={17} /> : <ChartNoAxesColumn size={17} />}{' '}
          {thermal ? 'Conversion loss & thermal budget' : 'Component tolerance study'}
        </span>
        <span className="panel-code">{thermal ? 'STEADY STATE' : '64 TRIALS'}</span>
      </div>
      <div className="study-body">
        <div>
          <p className="small muted">
            {thermal
              ? 'Start with a conversion efficiency and a proposed thermal path to estimate the base temperature.'
              : 'Vary the fitted R, L and C values and resolve the same circuit 64 times. The frequency probe measures small-signal output magnitude.'}
          </p>
          <div className="form-grid">
            {thermal ? (
              <>
                {field('efficiencyPct', 'Conversion efficiency (%)', 80, 99.9, 0.1)}
                {field('outputPct', 'Rated output (%)', 1, 100, 1)}
                {field('ambientC', 'Ambient (°C)', -40, 90, 1)}
                {field('baseLimitC', 'Design base limit (°C)', 0, 160, 1)}
                {field('thermalKPerW', 'Base to ambient (K/W)', 0.01, 10, 0.01)}
              </>
            ) : (
              <>
                {field('resistorPct', 'Resistor tolerance (±%)', 0, 20, 0.1)}
                {field('reactivePct', 'L / C tolerance (±%)', 0, 30, 0.1)}
                {field('frequencyHz', 'Frequency probe (Hz)', 1, 1e7, 1)}
              </>
            )}
          </div>
        </div>
        <div>
          {thermal ? (
            <>
              <div className="readouts">
                <div className="readout">
                  <span>Loss to dissipate</span>
                  <strong>
                    {t.lossW.toFixed(1)} <small>W</small>
                  </strong>
                </div>
                <div className="readout">
                  <span>Estimated base</span>
                  <strong>
                    {t.baseC.toFixed(1)} <small>°C</small>
                  </strong>
                </div>
              </div>
              <div className="kv">
                <span>Required base-to-ambient path</span>
                <b>
                  {t.requiredKPerW >= 0
                    ? '≤ ' + t.requiredKPerW.toFixed(3) + ' K/W'
                    : 'Ambient exceeds design limit'}
                </b>
              </div>
              <div className="kv">
                <span>Temperature margin</span>
                <b>{t.marginC.toFixed(1)} °C</b>
              </div>
              <Note warn={t.marginC < 0}>
                The catalog gives 96.5% peak efficiency. Actual efficiency at this load, the thermal
                path and the base temperature limit require measurements. This lumped estimate
                assumes all conversion loss enters the base.
              </Note>
            </>
          ) : data ? (
            <>
              <div className="readouts">
                {(['dc', 'ac'] as const).map((k) => (
                  <div className="readout" key={k}>
                    <span>{k === 'dc' ? 'Nominal DC output' : 'Nominal AC amplitude'}</span>
                    <strong>
                      {digits(data.nominal[k])} <small>V</small>
                    </strong>
                  </div>
                ))}
              </div>
              {(['dc', 'ac'] as const).map((k) => (
                <div className="kv" key={k}>
                  <span>{k.toUpperCase()} sample range · 5th to 95th percentile</span>
                  <b>
                    {digits(data[k].p05)}–{digits(data[k].p95)} V
                  </b>
                </div>
              ))}
              <p className="study-caption">
                Repeatable uniform independent variations. These are model samples. Real tolerances,
                drift and common batch effects require bench data.
              </p>
              <button
                className="btn"
                onClick={() => saveFile('component-tolerance.csv', variationCSV(data), 'text/csv')}
              >
                <Download size={15} />
                Export trials
              </button>
            </>
          ) : (
            <Note warn>{result?.error}</Note>
          )}
        </div>
      </div>
    </section>
  );
}
