'use client';
import { useState } from 'react';
import { Activity, Power, Volume2, Volume1, Radio, Download } from 'lucide-react';
import { remoteCarrierHz, keyProfile, irFrame } from '@/lib/remote/transmitter';
import { remoteTests } from '@/lib/remote/files';
import { Heading, Metric } from './ProcessLabs';
import { Field, Note, saveFile } from './ui';
import type { EditProject, Project } from '@/lib/project';

function ByteInput({
  label,
  n,
  onValue,
}: {
  label: string;
  n: number;
  onValue: (v: number) => void;
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        min="0"
        max="255"
        step="1"
        key={n}
        defaultValue={n}
        onBlur={(e) => {
          if (e.target.value && e.target.checkValidity()) onValue(+e.target.value);
          else e.target.value = String(n);
        }}
      />
    </Field>
  );
}
function pulsePath(frame: ReturnType<typeof irFrame>) {
  let time = 0;
  const extent = 1000;
  return (
    frame.pulses
      .map((s, i) => {
        const y = s.mark ? 22 : 85;
        time += s.us;
        return (i ? 'V' + y : 'M0 ' + y) + ' H' + ((extent * time) / frame.durationUs).toFixed(3);
      })
      .join(' ') + ' V85'
  );
}

export function RemoteBench({ p, edit }: { p: Project; edit: EditProject }) {
  const [key, setKey] = useState(0);
  const profile = p.remote ?? { address: 0, commands: [16, 17, 18] };
  let decoder: ReturnType<typeof keyProfile>;
  try {
    decoder = keyProfile(p);
  } catch (error) {
    return (
      <>
        <Heading
          category="Infrared"
          title="Remote test bench"
          desc="Check the keypad wiring against the firmware interface."
        />
        <Note warn>{(error as Error).message}</Note>
      </>
    );
  }
  const chosen = decoder.keys[key],
    frame = irFrame(profile.address, chosen.command);
  const path = pulsePath(frame);
  return (
    <>
      <Heading
        category="Protocol analysis"
        title="Infrared test bench"
        desc="Follow a key press from the ADC window to the transmitted NEC frame."
      />
      <div className="lab-split">
        <section className="card pad">
          <h2 className="ic-heading">
            <Radio size={18} />
            Remote controls
          </h2>
          <div className="remote-keys">
            {decoder.keys.map((k, i) => {
              const Icon = [Power, Volume2, Volume1][i];
              return (
                <button
                  key={k.id}
                  className={'btn ' + (key === i ? 'primary' : '')}
                  aria-pressed={key === i}
                  onClick={() => setKey(i)}
                >
                  <Icon size={17} />
                  {k.label}
                </button>
              );
            })}
          </div>
          <ByteInput
            label="Receiver address (0–255)"
            n={profile.address}
            onValue={(v) => edit({ remote: { ...profile, address: v } })}
          />
          <ByteInput
            label={chosen.label + ' command (0–255)'}
            n={chosen.command}
            onValue={(v) =>
              edit({
                remote: {
                  ...profile,
                  commands: profile.commands.map((c, i) => (i === key ? v : c)),
                },
              })
            }
          />
          <p className="small muted">
            Select the address and commands for your receiver. Changing these bytes regenerates the
            firmware source.
          </p>
        </section>
        <section className="card">
          <div className="panel-head">
            <span className="panel-title">
              <Activity size={17} />
              Transmitter output
            </span>
            <code>PB2 / J2.4</code>
          </div>
          <div className="pad">
            <div className="readouts">
              <Metric name="Pressed ADC code" value={String(chosen.adc)} unit="/ 1023" />
              <Metric name="Carrier" value={(remoteCarrierHz / 1000).toFixed(2)} unit="kHz" />
              <Metric name="Frame length" value={(frame.durationUs / 1000).toFixed(2)} unit="ms" />
            </div>
            <h3>Frame envelope</h3>
            <svg
              className="ir-scope"
              viewBox="0 0 1000 111"
              role="img"
              aria-label={'NEC pulse train for ' + chosen.label}
            >
              <g stroke="var(--line)" strokeDasharray="4 5">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
                  <path key={i} d={'M' + i * 100 + ' 5v94'} />
                ))}
              </g>
              <path
                d={path}
                stroke="var(--accent)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
            </svg>
            <div className="chart-labels">
              <span>0 ms</span>
              <span>{(frame.durationUs / 1000).toFixed(2)} ms</span>
            </div>
            <div className="kv">
              <span>Address / complement / key / complement</span>
              <code>
                {frame.bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('  ')}
              </code>
            </div>
            <div className="kv">
              <span>Accepted ADC range</span>
              <code>
                {chosen.low}–{chosen.high} counts
              </code>
            </div>
            <div className="kv">
              <span>Emitter harness</span>
              <code>680 Ω · TSAL6200 / 940 nm</code>
            </div>
            <button
              className="btn"
              onClick={() =>
                saveFile(
                  chosen.id + '-ir-envelope.csv',
                  remoteTests(p)['simulation/ir/' + chosen.id + '-envelope.csv'],
                  'text/csv',
                )
              }
            >
              <Download size={15} />
              Export pulse timing
            </button>
          </div>
        </section>
      </div>
      <Note>
        The waveform shows the ideal mark envelope. Confirm carrier duty and optical range with the
        assembled transmitter and intended receiver. The firmware emits one frame per stable,
        single-key press.
      </Note>
    </>
  );
}
