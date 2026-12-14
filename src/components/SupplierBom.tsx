'use client';

import { useEffect, useRef, useState } from 'react';
import { observeSupplierBom, type SupplierBomReport } from '@/lib/engineering-service/client';

export function SupplierBom({ id }: { id: string }) {
  const [quantity, setQuantity] = useState('1');
  const [report, setReport] = useState<SupplierBomReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const count = Number(quantity);
  const valid = Number.isInteger(count) && count >= 1 && count <= 10000;
  useEffect(() => () => pending.current?.abort(), []);

  function clearLookup() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setReport(null);
    setError('');
  }

  async function lookup() {
    if (!valid || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    setReport(null);
    try {
      const result = await observeSupplierBom(id, count, request.signal);
      if (!request.signal.aborted) setReport(result);
    } catch (reason) {
      if (!request.signal.aborted)
        setError(reason instanceof Error ? reason.message : 'Supplier lookup failed.');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) clearLookup();
      }}
    >
      <summary>Supplier availability and pricing</summary>
      <p className="small muted">
        The lookup sends manufacturer part numbers to Mouser. Results are temporary and can change
        when you place an order.
      </p>
      <label className="field">
        <span>Number of boards</span>
        <input
          type="number"
          min={1}
          max={10000}
          step={1}
          value={quantity}
          disabled={busy}
          onChange={(event) => {
            setQuantity(event.target.value);
            setReport(null);
          }}
        />
      </label>
      <button className="btn" disabled={!valid || busy} onClick={lookup}>
        {busy ? 'Checking Mouser…' : 'Check with Mouser'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          <p role="status">
            {report.provider} · {report.status}
            {report.observed_at && (
              <>
                {' '}
                · <time>{new Date(report.observed_at).toLocaleString()}</time>
              </>
            )}
          </p>
          <ul>
            {report.lines.map((line) => (
              <li key={line.mpn}>
                <strong>{line.mpn}</strong> · {line.required_quantity} required ·{' '}
                {line.status.replaceAll('_', ' ')}
                {line.supplier_offers.length > 0 && (
                  <ul>
                    {line.supplier_offers.map((offer, index) => {
                      const price = [...offer.price_breaks]
                        .sort((a, b) => b.minimum_quantity - a.minimum_quantity)
                        .find((tier) => tier.minimum_quantity <= line.required_quantity);
                      return (
                        <li key={offer.supplier_sku + index}>
                          {offer.supplier_sku}
                          {' · '}
                          {offer.stock_quantity ?? 'unknown'} in stock
                          {' · '}MOQ {offer.minimum_order_quantity ?? 'unknown'}
                          {price && (
                            <>
                              {' '}
                              · {price.supplier_display_price ?? price.unit_price}
                              {price.currency && ' ' + price.currency} per unit
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
