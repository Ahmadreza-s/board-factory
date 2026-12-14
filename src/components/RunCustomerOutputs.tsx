'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { engineeringUrl } from '@/lib/engineering-service/client';

const statuses = {
  pending_run: 'Waiting for execution',
  awaiting_approval: 'Export approval required',
  available: 'Ready to download',
  partial: 'Native verification pending',
  unavailable: 'Unavailable',
} as const;
const roleNames = ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'];
type Deliverable = {
  id: string;
  label: string;
  status: keyof typeof statuses;
  detail: string;
  download_path: string | null;
  filename: string | null;
};

export function RunCustomerOutputs({ id }: { id: string }) {
  const [roles, setRoles] = useState<Deliverable[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = '/runs/' + encodeURIComponent(id) + '/deliverables';

  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(engineeringUrl(path), { cache: 'no-store' });
      if (!response.ok)
        throw Error('The run deliverables could not be loaded. Check the review evidence.');
      const value = await response.json();
      const entries: unknown = value?.roles;
      if (
        value?.run_id !== id ||
        !Array.isArray(entries) ||
        entries.length !== roleNames.length ||
        !entries.every(
          (role, index) =>
            role?.id === roleNames[index] &&
            typeof role.label === 'string' &&
            typeof role.detail === 'string' &&
            Object.hasOwn(statuses, role.status) &&
            (role.download_path === null ||
              (role.download_path === path + '/' + role.id &&
                typeof role.filename === 'string' &&
                /^[a-zA-Z0-9_ .-]+\.zip$/.test(role.filename))),
        )
      )
        throw Error('The run deliverable list is invalid.');
      setRoles(entries as Deliverable[]);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'The run deliverables could not be loaded.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && !roles) void load();
      }}
    >
      <summary>Customer deliverables for this run</summary>
      {busy && <p role="status">Loading customer deliverables…</p>}
      {error && (
        <p className="error" role="alert">
          {error}{' '}
          <button type="button" className="btn" onClick={load}>
            Retry
          </button>
        </p>
      )}
      {roles && (
        <ul>
          {roles.map((role) => (
            <li key={role.id}>
              <strong>{role.label}</strong> · {statuses[role.status]}
              <p className="small muted">{role.detail}</p>
              {role.download_path && role.filename && (
                <a
                  className="btn"
                  download={role.filename}
                  href={engineeringUrl(role.download_path)}
                >
                  <Download size={14} /> Download {role.label}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
