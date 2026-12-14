'use client';

import { useState } from 'react';
import { Activity, CircuitBoard, ClipboardCheck, Download, Layers3, Network } from 'lucide-react';
import { sitePath } from '@/lib/site-path';
import { saveFile } from './ui';
import './customer-outputs.css';

const packages = [
  {
    id: 'kicad',
    title: 'Design · KiCad',
    description: 'Editable schematic, PCB, project libraries, Gerbers, and drill files.',
    button: 'Download KiCad project',
    icon: CircuitBoard,
  },
  {
    id: 'simulation',
    title: 'Simulate · MATLAB / Simulink',
    description:
      'Model-building MATLAB script and ngspice simulation traces. Native MATLAB execution is pending.',
    button: 'Download MATLAB / Simulink',
    icon: Activity,
  },
  {
    id: 'altium-handoff',
    title: 'Schematic · Altium',
    description:
      'Import-ready KiCad project and connectivity evidence. Native Altium import and .SchDoc export are pending.',
    button: 'Download Altium handoff',
    icon: Network,
  },
  {
    id: 'freecad-bom',
    title: 'BOQ / BOM · FreeCAD',
    description: 'Native enclosure, STEP files, mechanical quantities, and the electronics BOM.',
    button: 'Download FreeCAD and BOM',
    icon: Layers3,
  },
  {
    id: 'test-debug',
    title: 'Test & Debug',
    description: 'Native CAD and SPICE checks plus firmware emulation and debug evidence.',
    button: 'Download test and debug evidence',
    icon: ClipboardCheck,
  },
] as const;

type PackageId = (typeof packages)[number]['id'];
type Manifest = {
  schema_version?: number;
  sample?: string;
  design_revision?: string;
  engineering_approved?: boolean;
  physical_testing?: string;
  packages?: Partial<Record<PackageId, { filename: string; bytes: number; sha256: string }>>;
};

const outputPath = '/customer-outputs/';
const mediaType = (response: Response) =>
  response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();

async function readPreviewFile(name: string) {
  const response = await fetch(sitePath(outputPath + name), { cache: 'no-store' });
  if ([401, 403].includes(response.status))
    throw Error('Reload the preview and sign in again to download the sample files.');
  if (!response.ok) throw Error('The preview could not retrieve this sample file.');
  if (mediaType(response) === 'text/html')
    throw Error('Reload the preview and sign in again to download the sample files.');
  return response;
}

async function downloadPackage(id: PackageId) {
  const filename = id + '.zip';
  const response = await readPreviewFile('manifest.json');
  const manifest = (await response.json()) as Manifest | null;
  const entry = manifest?.packages?.[id];
  if (
    manifest?.schema_version !== 1 ||
    manifest.sample !== 'stm32-pir' ||
    typeof manifest.design_revision !== 'string' ||
    !manifest.design_revision ||
    manifest.engineering_approved !== false ||
    manifest.physical_testing !== 'pending' ||
    entry?.filename !== filename ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes < 4 ||
    !/^[a-f0-9]{64}$/.test(entry.sha256)
  )
    throw Error('The sample download manifest is invalid.');

  const file = await readPreviewFile(filename);
  if (!['application/zip', 'application/octet-stream'].includes(mediaType(file) ?? ''))
    throw Error('The preview did not return a ZIP archive.');
  const bytes = await file.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (
    bytes.byteLength !== entry.bytes ||
    ![0x50, 0x4b, 3, 4].every((byte, i) => signature[i] === byte)
  )
    throw Error('The sample ZIP is incomplete or invalid.');

  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const checksum = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (checksum !== entry.sha256)
    throw Error('The sample ZIP did not match its published checksum.');

  saveFile(filename, bytes, 'application/zip');
  return filename;
}

export function CustomerOutputs() {
  const [active, setActive] = useState<PackageId | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function download(id: PackageId) {
    setActive(id);
    setError('');
    setNotice('');
    try {
      setNotice(`Verified ${await downloadPackage(id)}. Download started.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The sample could not be downloaded.');
    } finally {
      setActive(null);
    }
  }

  return (
    <section className="card customer-outputs" aria-labelledby="customer-outputs-title">
      <header className="customer-outputs-heading">
        <h2 id="customer-outputs-title">Customer downloads</h2>
        <p>STM32 PIR reference design. Engineering approval and physical testing are pending.</p>
      </header>
      <ul className="customer-outputs-list">
        {packages.map(({ id, title, description, button, icon: Icon }) => (
          <li className="customer-outputs-row" key={id}>
            <span className="customer-output-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <div className="customer-output-description">
              <h3>{title}</h3>
              <p>{description}</p>
            </div>
            <button type="button" className="btn" disabled={!!active} onClick={() => download(id)}>
              <Download size={15} aria-hidden="true" />
              {active === id ? 'Verifying ZIP…' : button}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error customer-outputs-feedback" role="alert">
          {error}
        </p>
      )}
      <p className="small muted customer-outputs-feedback" role="status">
        {notice}
      </p>
    </section>
  );
}
