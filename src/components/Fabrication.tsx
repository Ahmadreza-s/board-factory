'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Box,
  CircuitBoard,
  Code2,
  Download,
  FileJson,
  FileText,
  FolderDown,
  Layers3,
  Network,
  Printer,
  ScanLine,
  SlidersHorizontal,
  Activity,
} from 'lucide-react';
import { mountFabView } from '@/lib/cad/fab-view';
import { circuitBoardFiles, circuitBoardInfo } from '@/lib/cad/circuit-pcb';
import { staticEngineering } from '@/lib/engineering-service/client';
import { makeControllerFiles, firmware } from '@/lib/engineering/engineering';
import type { Project, EditProject } from '@/lib/project';
import type { FileMap } from '@/lib/engineering/types';
import { pack, type Pack } from '@/lib/package';
import { CopperEditor } from './CopperEditor';
import { CustomerOutputs } from './CustomerOutputs';
import { remoteCoreFiles } from '@/lib/remote/files';
import { remoteFirmware } from '@/lib/remote/transmitter';
import { Field, Modal, Note, saveFile } from './ui';
import { Heading } from './ProcessLabs';
import { EngineeringRuns } from './EngineeringRuns';
import { PromptDesign } from './PromptDesign';
function FabView({ files }: { files: FileMap }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const textFiles = Object.fromEntries(
      Object.entries(files).filter((kv): kv is [string, string] => typeof kv[1] === 'string'),
    );
    const ins = mountFabView(ref.current, textFiles);
    return () => ins.destroy();
  }, [files]);
  return <div ref={ref} />;
}
const cards = [
  [
    'acq',
    CircuitBoard,
    'Acquisition PCB',
    'ACQ4 board and schematic, copper, solder mask, drills, paste, BOM and pick-and-place.',
    'KiCad · Gerber · Excellon',
  ],
  [
    'firmware',
    Code2,
    'MCU firmware',
    'Bare-metal C with a reproducible build, UPDI instructions and matched images for stock profiles.',
    'C · Makefile · Intel HEX',
  ],
  [
    'signal',
    Layers3,
    'Signal PCB',
    'Generate an editable, routed two-layer PCB from the current low-voltage linear circuit.',
    'KiCad · Gerber · BOM',
  ],
  [
    'mechanical',
    Printer,
    'Housing and mold',
    'Printable base, lid, cavity and core, plus their editable parametric source.',
    'STL · 3MF · OpenSCAD',
  ],
  [
    'linear',
    Network,
    'Circuit analysis',
    'Export the edited netlist, DC operating point and AC response data.',
    'SPICE · CSV',
  ],
  [
    'simulation',
    Activity,
    'Simulation data',
    'Download the numerical results and assumptions for your configured benches.',
    'JSON · CSV · SPICE',
  ],
  [
    'project',
    FileJson,
    'Editable project',
    'Restore catalog evidence, placement, controls and review progress in Board Factory.',
    'JSON',
  ],
  [
    'brief',
    FileText,
    'Engineering brief',
    'Version the requirements, architecture, review notes and unresolved items.',
    'Markdown',
  ],
  [
    'architecture',
    Box,
    'Functional architecture',
    'A vector drawing of the project’s current functional blocks.',
    'SVG',
  ],
] as const;
export function Fabrication({ p, edit }: { p: Project; edit: EditProject }) {
  const [engineeringRun, setEngineeringRun] = useState('');
  const [copper, setCopper] = useState(false);
  const [files, setFiles] = useState<FileMap | null>(null),
    [code, setCode] = useState(false),
    [busy, setBusy] = useState(''),
    [err, setErr] = useState(''),
    [downloaded, setDownloaded] = useState('');
  const remote = p.exampleId === 'tv-remote';
  const changed =
    (p.config.referenceMv ?? 3300) !== 3300 || (p.config.samplePeriodMs ?? 250) !== 250;
  async function download(k: Pack) {
    setBusy(k);
    setErr('');
    await new Promise((r) => setTimeout(r, 30));
    try {
      const out = pack(p, k);
      saveFile(out.name, out.content, out.mime);
      setDownloaded(out.name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not generate the output.');
    } finally {
      setBusy('');
    }
  }
  function review(k: 'acq' | 'signal') {
    setErr('');
    try {
      setFiles(
        k === 'acq'
          ? remote
            ? remoteCoreFiles(p)
            : makeControllerFiles(p.config, p.daqParts)
          : circuitBoardFiles(p.circuit, { placements: p.passiveParts }),
      );
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const signal = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
  return (
    <>
      <Heading
        category="Manufacturing workspace"
        title="Fabrication outputs"
        desc="Review the plotted manufacturing data and export the active revision."
        action={
          <button className="btn primary" disabled={!!busy} onClick={() => download('all')}>
            <FolderDown size={17} />
            {busy === 'all' ? 'Packaging…' : 'Export project bundle'}
          </button>
        }
      />
      {process.env.NEXT_PUBLIC_CUSTOMER_OUTPUTS === '1' && <CustomerOutputs />}
      <div className="release-bar">
        <Archive size={20} />
        <div>
          <strong>Prototype release</strong>
          <p>
            {p.kind === 'neo'
              ? 'Fabrication scope covers the independent ACQ4 measurement board and supported signal circuit. The commercial inverter power PCB remains an open design.'
              : remote
                ? 'The remote uses an ACQ4 control core, a keypad PCB, three external switches and an infrared emitter harness.'
                : 'Fabrication output follows the supported signal circuit and its current placement.'}
          </p>
        </div>
      </div>
      <PromptDesign onCreated={setEngineeringRun} />
      {!staticEngineering && (
        <EngineeringRuns key={engineeringRun || 'history'} initialRunId={engineeringRun} />
      )}
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      {!signal.ok && <Note warn>Signal PCB unavailable in this revision. {signal.reason}</Note>}
      <div className="fab-edit-bar">
        <button className="btn" onClick={() => setCopper(true)}>
          <SlidersHorizontal size={15} />
          Edit signal-board copper
        </button>
      </div>
      {copper && (
        <Modal title="Copper trace editor" wide onClose={() => setCopper(false)}>
          <CopperEditor p={p} edit={edit} />
        </Modal>
      )}
      <div className="deliverables">
        {cards
          .filter(([k]) => p.kind === 'neo' || remote || (k !== 'firmware' && k !== 'acq'))
          .map(([k, I, title, desc, format]) => (
            <section className="card out-card" key={k}>
              <div className="out-top">
                <span className="part-symbol">
                  <I size={21} />
                </span>
                <code>{format}</code>
              </div>
              <h2>
                {remote && k === 'acq'
                  ? 'Remote control core'
                  : remote && k === 'signal'
                    ? 'Keypad PCB'
                    : title}
              </h2>
              <p>
                {remote && k === 'firmware'
                  ? 'Three-key ADC decoder and NEC transmitter for the ATtiny1614. Stock settings include the matched HEX.'
                  : desc}
              </p>
              <div className="splitline">
                <button
                  className="btn"
                  disabled={!!busy || (k === 'signal' && !signal.ok)}
                  onClick={() => download(k)}
                >
                  <Download size={14} />
                  {busy === k ? 'Preparing…' : 'Download'}
                </button>
                {(k === 'acq' || k === 'signal') && (
                  <button className="textbtn" onClick={() => review(k)}>
                    <ScanLine size={14} />
                    Inspect films
                  </button>
                )}
                {k === 'firmware' && (
                  <button
                    className="textbtn"
                    onClick={() => {
                      try {
                        if (remote) remoteFirmware(p);
                        setCode(true);
                      } catch (e) {
                        setErr((e as Error).message);
                      }
                    }}
                  >
                    <SlidersHorizontal size={14} />
                    Configure
                  </button>
                )}
              </div>
            </section>
          ))}
      </div>
      <p className="small muted" role="status">
        {downloaded ? 'Prepared ' + downloaded : ''}
      </p>
      {files && (
        <Modal title="Fabrication film inspector" wide onClose={() => setFiles(null)}>
          <FabView files={files} />
        </Modal>
      )}
      {code && remote && (
        <Modal wide title="Remote firmware source" onClose={() => setCode(false)}>
          <p>Set the receiver address and command bytes in Simulation.</p>
          <pre className="codeblock">{remoteFirmware(p)}</pre>
          <button className="btn primary" onClick={() => download('firmware')}>
            Download firmware
          </button>
        </Modal>
      )}
      {code && !remote && (
        <Modal wide title="Acquisition firmware" onClose={() => setCode(false)}>
          <div className="form-grid">
            {[
              ['referenceMv', 'ADC reference (mV)', 3000, 3600, 3300],
              ['samplePeriodMs', 'Sample period (ms)', 10, 5000, 250],
            ].map(([key, label, min, max, def]) => (
              <Field key={key} label={String(label)}>
                <input
                  type="number"
                  min={min}
                  max={max}
                  step="1"
                  defaultValue={p.config[key as 'referenceMv' | 'samplePeriodMs'] ?? def}
                  onBlur={(e) => {
                    if (e.target.value && e.target.checkValidity())
                      edit({ config: { ...p.config, [key]: +e.target.value } });
                  }}
                />
              </Field>
            ))}
          </div>
          <Note warn={changed}>
            {changed
              ? 'This profile includes modified source. Rebuild its HEX with the supplied Makefile.'
              : 'The stock profile includes compiled Intel HEX for this variant.'}
          </Note>
          <pre className="codeblock">{firmware(p.config)}</pre>
          <button className="btn primary" onClick={() => download('firmware')}>
            <Download size={15} />
            Download firmware
          </button>
        </Modal>
      )}
    </>
  );
}
