'use client';

import { useState } from 'react';
import { engineeringUrl } from '@/lib/engineering-service/client';

const engines = {
  simulink: 'Simulink',
  'simscape-electrical': 'Simscape Electrical',
  ads: 'Keysight ADS',
} as const;
type Inventory = Record<keyof typeof engines, { available: boolean; detail: string }>;

export function SpecialtySimulators() {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    setBusy(true);
    setError('');
    setInventory(null);
    try {
      const response = await fetch(engineeringUrl('/specialty-simulators'), { cache: 'no-store' });
      if (!response.ok) throw Error('Start the local engineering service to check these tools.');
      const { tools } = await response.json();
      if (
        !tools ||
        Object.keys(engines).some(
          (id) =>
            typeof tools[id]?.available !== 'boolean' || typeof tools[id]?.detail !== 'string',
        )
      )
        throw Error('The local engineering service returned an invalid tool inventory.');
      setInventory(tools);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Simulator tools could not be checked.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card pad" aria-labelledby="specialty-simulators">
      <h2 id="specialty-simulators">Specialty simulators</h2>
      <p className="small muted">
        Check the local executables for the system-control, electrical and RF reference models.
      </p>
      <button className="btn" disabled={busy} onClick={check}>
        {busy ? 'Checking…' : 'Check local simulators'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {inventory && (
        <ul aria-label="Specialty simulator availability">
          {(Object.keys(engines) as (keyof typeof engines)[]).map((id) => (
            <li key={id}>
              <strong>{engines[id]}</strong> ·{' '}
              {inventory[id].available ? 'Executable detected' : 'Unavailable'}
              <p className="small muted">{inventory[id].detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
