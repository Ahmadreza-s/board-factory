'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Boxes, Download, Search, X } from 'lucide-react';
import type { EngineeringDesign } from './engine-contracts.generated';
import {
  aggregateComponentInventory,
  componentInventoryCsv,
  componentPurchaseQuantity,
  filterInventoryGroups,
  inventoryCategories,
  parseBoardQuantity,
  type InventoryCategory,
} from './component-inventory';
import { cn } from './ui/cn';
import './component-inventory.css';

const number = (value: number) => value.toLocaleString('en-US');
const categoryMark: Record<InventoryCategory, string> = {
  capacitors: 'C',
  resistors: 'R',
  ics: 'U',
  connectors: 'J',
  diodes: 'D',
  other: '…',
};

export function ComponentInventory({
  design,
  className,
}: {
  design: EngineeringDesign | null;
  className?: string;
}) {
  const inventory = useMemo(() => aggregateComponentInventory(design), [design]);
  const [quantity, setQuantity] = useState('1');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<InventoryCategory | 'all'>('all');
  const [exportMessage, setExportMessage] = useState('');
  const objectUrl = useRef<string | null>(null);
  const id = useId();
  const boardQuantity = parseBoardQuantity(quantity);
  const hasInventory = inventory.status !== 'unavailable';
  const groups = useMemo(
    () => filterInventoryGroups(inventory.groups, query, category),
    [inventory.groups, query, category],
  );
  const total =
    inventory.componentCount === null
      ? null
      : componentPurchaseQuantity(inventory.componentCount, boardQuantity);
  const matchingCount = groups.reduce((sum, group) => sum + group.quantityPerBoard, 0);
  const partial = inventory.status === 'partial';
  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  function exportCsv() {
    if (!boardQuantity || !hasInventory) return;
    const text = componentInventoryCsv(inventory, boardQuantity);
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = objectUrl.current;
    link.download = `component-inventory-${(inventory.revision || 'design').replace(/[^a-z0-9._-]/gi, '-')}-${boardQuantity}-boards.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setExportMessage(
      `CSV exported for ${number(boardQuantity)} ${boardQuantity === 1 ? 'board' : 'boards'}${partial ? '; identified references only' : ''}.`,
    );
  }

  return (
    <section className={cn('ci-root', className)} aria-label="Component inventory">
      <header className="ci-heading">
        <div className="ci-heading-copy">
          <span className="ci-kicker">
            <Boxes size={15} aria-hidden="true" />
            PER-BOARD INVENTORY
          </span>
          <h2>Component inventory</h2>
          <p>Actual design references grouped by exact part number, value and footprint.</p>
        </div>
        {hasInventory && (
          <div className="ci-plan-controls">
            <label htmlFor={id + '-boards'}>
              Board quantity
              <input
                id={id + '-boards'}
                type="number"
                inputMode="numeric"
                min="1"
                max="10000"
                step="1"
                value={quantity}
                aria-invalid={boardQuantity === null || undefined}
                aria-describedby={
                  boardQuantity === null ? id + '-quantity-error' : id + '-quantity-hint'
                }
                onChange={(event) => {
                  setQuantity(event.target.value);
                  setExportMessage('');
                }}
              />
            </label>
            <button
              type="button"
              className="ci-export"
              onClick={exportCsv}
              disabled={boardQuantity === null}
            >
              <Download size={15} aria-hidden="true" />
              Export components CSV
            </button>
          </div>
        )}
      </header>
      {!hasInventory ? (
        <div className="ci-unavailable" role="status">
          <span className="ci-unavailable-icon">
            <Boxes size={26} aria-hidden="true" />
          </span>
          <div>
            <h3>Verified model/BOM not available</h3>
            <p>
              Component quantities are unknown for this board. A source document or reference
              project does not establish a structured part list.
            </p>
            <p>
              Open a matching design model to calculate its components. Unknown quantities are not
              reported as zero.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="ci-source">
            <span className="ci-source-dot" />
            Current design model
            <code data-testid="inventory-design-revision">
              {inventory.revision || 'Revision not provided'}
            </code>
            <span>Declared components · assembly options not specified</span>
          </div>
          <div className="ci-quantity-note">
            <p id={id + '-quantity-hint'}>
              Whole boards, from 1 to 10,000. Quantities use the complete component list, including
              when a filter is active.
            </p>
            {boardQuantity === null && (
              <p id={id + '-quantity-error'} className="ci-error" role="alert">
                Enter a whole number from 1 to 10,000.
              </p>
            )}
          </div>
          <div className="ci-totals">
            <div>
              <strong data-testid="inventory-component-total">
                {inventory.componentCount === null
                  ? `≥ ${number(inventory.identifiedComponentCount)}`
                  : number(inventory.componentCount)}
              </strong>
              <span>{partial ? 'identified components per board' : 'components per board'}</span>
            </div>
            <div>
              <strong>{number(inventory.groups.length)}</strong>
              <span>distinct purchase lines</span>
            </div>
            <div>
              <strong data-testid="inventory-purchase-total">
                {total === null ? '—' : number(total)}
              </strong>
              <span>
                {boardQuantity
                  ? `components for ${number(boardQuantity)} ${boardQuantity === 1 ? 'board' : 'boards'}`
                  : 'enter a valid board quantity'}
              </span>
            </div>
            <div className="ci-mounting-total">
              <strong>{number(inventory.mechanicalReferences.length)}</strong>
              <span>mounting features · excluded from purchases</span>
            </div>
          </div>
          {partial && (
            <div className="ci-data-note" role="status">
              <AlertCircle size={16} aria-hidden="true" />
              <p>
                {inventory.conflictingReferences.length
                  ? `${inventory.conflictingReferences.join(', ')} have conflicting part identities. `
                  : ''}
                {inventory.unidentifiedEntries
                  ? `${number(inventory.unidentifiedEntries)} entries have no usable reference. `
                  : ''}
                These entries are excluded; the complete purchase total remains unknown.
              </p>
            </div>
          )}
          <div className="ci-categories" aria-label="Per-board component categories">
            {inventoryCategories.map((item) => {
              const count = inventory.categoryCounts[item.id];
              return (
                <button
                  type="button"
                  key={item.id}
                  data-inventory-category={item.id}
                  aria-pressed={category === item.id}
                  className={cn('ci-category', { 'is-selected': category === item.id })}
                  onClick={() => setCategory((value) => (value === item.id ? 'all' : item.id))}
                >
                  <span className="ci-category-mark" aria-hidden="true">
                    {categoryMark[item.id]}
                  </span>
                  <span>
                    <strong>{count === null ? '—' : number(count)}</strong>
                    <span>{count === 1 ? item.singular : item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="ci-breakdown-heading">
            <div>
              <h3>Component breakdown</h3>
              <p>
                {number(groups.length)} of {number(inventory.groups.length)} lines ·{' '}
                {number(matchingCount)} matching references
                {partial ? ' · identified rows only' : ''}
              </p>
            </div>
            <div className="ci-search-field">
              <label htmlFor={id + '-search'}>Search components</label>
              <div>
                <Search size={16} aria-hidden="true" />
                <input
                  id={id + '-search'}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="MPN, value, footprint or reference"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear component search"
                    onClick={() => setQuery('')}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
          {(query || category !== 'all') && (
            <div className="ci-filter-note">
              <span>
                {category === 'all'
                  ? 'All categories'
                  : inventoryCategories.find((item) => item.id === category)!.label}
                {query && ` · “${query}”`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCategory('all');
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          {groups.length ? (
            <div
              className="ci-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Component breakdown"
            >
              <table>
                <caption className="ci-sr-only">
                  Grouped component quantities for design revision{' '}
                  {inventory.revision || 'not provided'}. Mounting features are excluded.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Component / MPN</th>
                    <th scope="col">Value & footprint</th>
                    <th scope="col">References</th>
                    <th scope="col">Placement</th>
                    <th scope="col" className="ci-number">
                      Per board
                    </th>
                    <th scope="col" className="ci-number">
                      {boardQuantity
                        ? `For ${number(boardQuantity)} ${boardQuantity === 1 ? 'board' : 'boards'}`
                        : 'Purchase quantity'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => {
                    const purchase = componentPurchaseQuantity(
                      group.quantityPerBoard,
                      boardQuantity,
                    );
                    return (
                      <tr
                        key={group.key}
                        data-inventory-row="component"
                        data-references={group.references.join(',')}
                        data-quantity-per-board={group.quantityPerBoard}
                        data-purchase-quantity={purchase ?? undefined}
                        data-mpn={group.manufacturerPartNumber ?? undefined}
                      >
                        <td>
                          <strong>{group.manufacturerPartNumber || 'MPN not provided'}</strong>
                          <span className="ci-row-category">
                            {inventoryCategories.find((item) => item.id === group.category)!.label}
                          </span>
                        </td>
                        <td>
                          <strong>{group.value || 'Value not provided'}</strong>
                          <code>{group.footprint || 'Footprint not provided'}</code>
                          {group.packages.length > 0 && (
                            <span className="ci-package">{group.packages.join(' · ')}</span>
                          )}
                        </td>
                        <td>
                          <div className="ci-references">
                            {group.references.map((reference) => (
                              <span key={reference}>{reference}</span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <span
                            className={cn('ci-placement', {
                              'is-unrecorded':
                                group.placedReferences === null ||
                                group.placedReferences.length < group.quantityPerBoard,
                            })}
                          >
                            {group.placedReferences === null
                              ? 'Not specified'
                              : `${group.placedReferences.length}/${group.quantityPerBoard} recorded`}
                          </span>
                        </td>
                        <td className="ci-number ci-per-board">{number(group.quantityPerBoard)}</td>
                        <td className="ci-number ci-purchase">
                          {purchase === null ? '—' : number(purchase)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ci-no-results">
              <Search size={23} aria-hidden="true" />
              <h3>No matching components</h3>
              <p>
                Change the search or clear the category filter. The board totals above still use all
                identified parts.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCategory('all');
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          <footer className="ci-scope">
            <div>
              <strong>What is included</strong>
              <p>
                Only named component references in this design. External modules and their internal
                parts are not expanded. No DNP exclusions are inferred.
              </p>
            </div>
            <div>
              <strong>Placement & mounting</strong>
              <p>
                {inventory.placedComponentCount === null
                  ? 'Component placement has not been specified.'
                  : `${number(inventory.placedComponentCount)} components have placement entries${inventory.unplacedComponentCount ? `; ${number(inventory.unplacedComponentCount)} do not` : ''}.`}
                {inventory.mechanicalReferences.length > 0 &&
                  ` ${inventory.mechanicalReferences.join(', ')} are mounting features, not purchase components.`}
                {inventory.duplicateReferences.length > 0 &&
                  ' Repeated references were counted once.'}
              </p>
            </div>
          </footer>
          <p className="ci-export-status" role="status" aria-live="polite">
            {exportMessage}
          </p>
        </>
      )}
    </section>
  );
}
