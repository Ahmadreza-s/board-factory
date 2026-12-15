import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateComponentInventory,
  componentInventoryCsv,
  componentPurchaseQuantity,
  filterInventoryGroups,
  parseBoardQuantity,
  type InventoryPart,
} from '../src/lab/component-inventory';

const part = (
  reference: string,
  value: string,
  mpn: string | null,
  footprint = 'Library:0805',
): InventoryPart => ({
  reference,
  value,
  manufacturer_part_number: mpn,
  footprint,
  package: '0805',
});

test('quantities count unique physical references, not lines, pins or duplicate placements', () => {
  const c1 = part('C1', '100n', 'CAP-100N');
  const c2 = part('C2', '100n', 'CAP-100N');
  const result = aggregateComponentInventory({
    revision: 'r1',
    parts: [c2, c1, { ...c1 }, part('R1', '10k', 'RES-10K')],
    geometry: {
      placements: [
        { reference: 'C1' },
        { reference: 'C1' },
        { reference: 'C2' },
        { reference: 'R1' },
      ],
    },
  });
  assert.equal(result.status, 'available');
  assert.equal(result.componentCount, 3);
  assert.equal(result.groups.length, 2);
  assert.deepEqual(result.groups[0].references, ['C1', 'C2']);
  assert.equal(result.groups[0].quantityPerBoard, 2);
  assert.equal(result.categoryCounts.capacitors, 2);
  assert.equal(result.placedComponentCount, 3);
  assert.deepEqual(result.duplicateReferences, ['C1']);
});

test('MPN, value and footprint each remain part of the exact purchase identity', () => {
  const result = aggregateComponentInventory({
    parts: [
      part('C1', '100n', 'A'),
      part('C2', '100n', 'B'),
      part('C3', '1u', 'A'),
      part('C4', '100n', 'A', 'Library:0603'),
      part('C5', '100n', 'A'),
    ],
  });
  assert.equal(result.componentCount, 5);
  assert.equal(result.groups.length, 4);
  assert.deepEqual(
    result.groups.find(
      (row) =>
        row.manufacturerPartNumber === 'A' &&
        row.value === '100n' &&
        row.footprint === 'Library:0805',
    )?.references,
    ['C1', 'C5'],
  );
});

test('mounting holes are features, while real hardware parts remain purchasable', () => {
  const result = aggregateComponentInventory({
    parts: [
      part('U1', 'MCU', 'STM32', 'MCU:LQFP32'),
      part('H1', 'Mounting hole', null, 'MountingHole:MountingHole_2.7mm'),
      part('H5', 'Screw', 'SCREW-M2', 'Hardware:Screw'),
    ],
    geometry: {
      placements: [{ reference: 'U1' }, { reference: 'H1' }, { reference: 'H5' }],
      mounting_holes: [
        { reference: 'H1' },
        { reference: 'H2' },
        { reference: 'H3' },
        { reference: 'H4' },
      ],
    },
  });
  assert.equal(result.componentCount, 2);
  assert.equal(result.categoryCounts.ics, 1);
  assert.equal(result.categoryCounts.other, 1);
  assert.deepEqual(result.mechanicalReferences, ['H1', 'H2', 'H3', 'H4']);
  assert.equal(result.placedComponentCount, 2);
  assert(!componentInventoryCsv(result, 3).includes('MountingHole:MountingHole_2.7mm'));
});

test('unknown or empty source data never produces a zero-component BOM', () => {
  for (const source of [
    null,
    undefined,
    { parts: [] },
    { parts: [part('H1', 'Hole', null, 'MountingHole:MountingHole_2.7mm')] },
  ]) {
    const result = aggregateComponentInventory(source);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.componentCount, null);
    assert(Object.values(result.categoryCounts).every((count) => count === null));
    assert.throws(() => componentInventoryCsv(result, 1), /referenced design inventory/);
  }
});

test('placement coverage stays unknown or unrecorded without inventing DNP/external parts', () => {
  const parts = [part('R1', '10k', 'RES'), part('R2', '10k', 'RES')];
  const unspecified = aggregateComponentInventory({ parts });
  assert.equal(unspecified.componentCount, 2);
  assert.equal(unspecified.placedComponentCount, null);
  assert.equal(unspecified.groups[0].placedReferences, null);
  const recorded = aggregateComponentInventory({
    parts,
    geometry: { placements: [{ reference: 'R1' }] },
  });
  assert.equal(recorded.componentCount, 2);
  assert.equal(recorded.placedComponentCount, 1);
  assert.equal(recorded.unplacedComponentCount, 1);
  assert.deepEqual(recorded.groups[0].references, ['R1', 'R2']);
});

test('conflicting duplicate identities are excluded and keep the complete total unknown', () => {
  const result = aggregateComponentInventory({
    parts: [
      part('R1', '10k', 'A'),
      part('R1', '1k', 'B'),
      part('R1', '10k', 'A'),
      part('R2', '10k', 'A'),
    ],
  });
  assert.equal(result.status, 'partial');
  assert.equal(result.componentCount, null);
  assert.equal(result.identifiedComponentCount, 1);
  assert.deepEqual(result.conflictingReferences, ['R1']);
  assert.deepEqual(result.groups[0].references, ['R2']);
  assert(componentInventoryCsv(result, 3).includes('"partial","R1"'));
});

test('board quantities are bounded whole integers with exact multiplication', () => {
  for (const quantity of [1, 3, 10, 10000]) {
    assert.equal(parseBoardQuantity(String(quantity)), quantity);
    assert.equal(componentPurchaseQuantity(7, quantity), 7 * quantity);
  }
  for (const invalid of ['', '1.5', '1e2', ' 3 ', '0', '-1', '10001', NaN, Infinity, 1.5])
    assert.equal(parseBoardQuantity(invalid), null);
  assert.equal(componentPurchaseQuantity(7, null), null);
  assert.equal(componentPurchaseQuantity(7, 0), null);
  assert.equal(componentPurchaseQuantity(1.5, 3), null);
});

test('natural reference order and case-insensitive search retain exact source identity', () => {
  const result = aggregateComponentInventory({
    parts: [
      part('R10', '10k', 'RES-10K'),
      part('R2', '10k', 'RES-10K'),
      part('R1', '10k', 'RES-10K'),
      part('C1', '100n', 'CAP-100N'),
    ],
  });
  const resistors = filterInventoryGroups(result.groups, 'res-10k');
  assert.deepEqual(resistors[0].references, ['R1', 'R2', 'R10']);
  assert.equal(filterInventoryGroups(result.groups, 'R2').length, 1);
  assert.equal(filterInventoryGroups(result.groups, 'library:0805', 'capacitors').length, 1);
  assert.equal(result.componentCount, 4);
});

test('CSV preserves grouped refs/counts, escapes source text and neutralizes spreadsheet formulas', () => {
  const result = aggregateComponentInventory({
    revision: 'r1',
    parts: [part('R1', '=1+1', 'A,"B"'), part('R2', '=1+1', 'A,"B"')],
  });
  const csv = componentInventoryCsv(result, 3);
  assert(csv.startsWith('\uFEFF"Design revision"'));
  assert(csv.includes('"A,""B"""'));
  assert(csv.includes('"\'=1+1"'));
  assert(csv.includes('"R1, R2","2","","3","6"'));
  assert(csv.endsWith('\r\n'));
});
