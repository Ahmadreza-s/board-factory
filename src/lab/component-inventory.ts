import type { EngineeringDesign, Part } from './engine-contracts.generated';

export const inventoryCategories = [
  { id: 'capacitors', label: 'Capacitors', singular: 'capacitor' },
  { id: 'resistors', label: 'Resistors', singular: 'resistor' },
  { id: 'ics', label: 'ICs', singular: 'IC' },
  { id: 'connectors', label: 'Connectors', singular: 'connector' },
  { id: 'diodes', label: 'Diodes', singular: 'diode' },
  { id: 'other', label: 'Other components', singular: 'other component' },
] as const;
export type InventoryCategory = (typeof inventoryCategories)[number]['id'];
export type InventoryPart = Pick<
  Part,
  'reference' | 'value' | 'manufacturer_part_number' | 'footprint' | 'package'
>;
export type InventorySource = {
  parts: readonly InventoryPart[];
  revision?: string;
  title?: string;
  geometry?: {
    placements?: readonly { reference: string }[];
    mounting_holes?: readonly { reference: string }[];
  };
};
export type InventoryGroup = {
  key: string;
  category: InventoryCategory;
  manufacturerPartNumber: string | null;
  value: string;
  footprint: string;
  packages: string[];
  references: string[];
  quantityPerBoard: number;
  placedReferences: string[] | null;
};
export type ComponentInventorySummary = {
  status: 'available' | 'partial' | 'unavailable';
  revision: string | null;
  title: string | null;
  groups: InventoryGroup[];
  componentCount: number | null;
  identifiedComponentCount: number;
  categoryCounts: Record<InventoryCategory, number | null>;
  mechanicalReferences: string[];
  placedComponentCount: number | null;
  unplacedComponentCount: number | null;
  duplicateReferences: string[];
  conflictingReferences: string[];
  unidentifiedEntries: number;
};

function referenceKey(value: string) {
  return value.trim().toUpperCase();
}
function naturalCompare(first: string, second: string) {
  return first.localeCompare(second, 'en', { numeric: true, sensitivity: 'base' });
}
function partIdentity(part: InventoryPart) {
  return JSON.stringify([part.manufacturer_part_number, part.value, part.footprint]);
}

export function componentCategory(reference: string): InventoryCategory {
  const prefix = reference
    .trim()
    .match(/^[a-z]+/i)?.[0]
    .toUpperCase();
  if (prefix === 'C' || prefix === 'CP') return 'capacitors';
  if (prefix === 'R' || prefix === 'RN' || prefix === 'RP') return 'resistors';
  if (prefix === 'U' || prefix === 'IC') return 'ics';
  if (prefix === 'J' || prefix === 'P' || prefix === 'CN' || prefix === 'CON') return 'connectors';
  if (prefix === 'D' || prefix === 'LED') return 'diodes';
  return 'other';
}

export function aggregateComponentInventory(
  design: InventorySource | EngineeringDesign | null | undefined,
): ComponentInventorySummary {
  const emptyCounts = Object.fromEntries(
    inventoryCategories.map(({ id }) => [id, null]),
  ) as ComponentInventorySummary['categoryCounts'];
  const base: ComponentInventorySummary = {
    status: 'unavailable',
    revision: design?.revision || null,
    title: design?.title || null,
    groups: [],
    componentCount: null,
    identifiedComponentCount: 0,
    categoryCounts: emptyCounts,
    mechanicalReferences: [],
    placedComponentCount: null,
    unplacedComponentCount: null,
    duplicateReferences: [],
    conflictingReferences: [],
    unidentifiedEntries: 0,
  };
  if (!design || !Array.isArray(design.parts) || !design.parts.length) return base;
  const placements = Array.isArray(design.geometry?.placements)
    ? new Set(design.geometry.placements.map((item) => referenceKey(item.reference)))
    : null;
  const mechanical = new Map(
    (design.geometry?.mounting_holes ?? [])
      .filter((item) => item.reference.trim())
      .map((item) => [referenceKey(item.reference), item.reference.trim()]),
  );
  const byReference = new Map<string, InventoryPart>();
  const duplicates = new Set<string>(),
    conflicts = new Map<string, string>();
  let unidentifiedEntries = 0;
  for (const part of design.parts) {
    const key = referenceKey(part.reference);
    if (!key || !/^[A-Z]+\d+[A-Z]?$/.test(key)) {
      unidentifiedEntries++;
      continue;
    }
    if (conflicts.has(key)) continue;
    const previous = byReference.get(key);
    if (previous) {
      if (partIdentity(previous) === partIdentity(part)) duplicates.add(previous.reference.trim());
      else {
        conflicts.set(key, previous.reference.trim());
        byReference.delete(key);
      }
      continue;
    }
    byReference.set(key, part);
  }
  const groups = new Map<string, InventoryGroup & { categories: Set<InventoryCategory> }>();
  for (const [key, part] of byReference) {
    if (mechanical.has(key) || /mounting[_ -]?hole/i.test(part.footprint)) {
      mechanical.set(key, part.reference.trim());
      continue;
    }
    const identity = partIdentity(part);
    let group = groups.get(identity);
    if (!group) {
      group = {
        key: identity,
        category: componentCategory(part.reference),
        categories: new Set(),
        manufacturerPartNumber: part.manufacturer_part_number,
        value: part.value,
        footprint: part.footprint,
        packages: [],
        references: [],
        quantityPerBoard: 0,
        placedReferences: placements ? [] : null,
      };
      groups.set(identity, group);
    }
    group.categories.add(componentCategory(part.reference));
    group.references.push(part.reference.trim());
    if (part.package && !group.packages.includes(part.package)) group.packages.push(part.package);
    if (placements?.has(key)) group.placedReferences!.push(part.reference.trim());
  }
  const rows = [...groups.values()]
    .map(({ categories, ...group }) => ({
      ...group,
      category: categories.size === 1 ? group.category : ('other' as const),
      references: group.references.sort(naturalCompare),
      placedReferences: group.placedReferences?.sort(naturalCompare) ?? null,
      packages: group.packages.sort(naturalCompare),
      quantityPerBoard: group.references.length,
    }))
    .sort(
      (first, second) =>
        inventoryCategories.findIndex((item) => item.id === first.category) -
          inventoryCategories.findIndex((item) => item.id === second.category) ||
        naturalCompare(first.value, second.value) ||
        naturalCompare(first.manufacturerPartNumber ?? '', second.manufacturerPartNumber ?? '') ||
        naturalCompare(first.footprint, second.footprint),
    );
  const identifiedComponentCount = rows.reduce((total, row) => total + row.quantityPerBoard, 0);
  const partial = conflicts.size > 0 || unidentifiedEntries > 0;
  const categoryCounts = { ...emptyCounts };
  if (identifiedComponentCount) {
    for (const { id } of inventoryCategories)
      categoryCounts[id] = rows
        .filter((row) => row.category === id)
        .reduce((total, row) => total + row.quantityPerBoard, 0);
  }
  const placedComponentCount =
    placements && identifiedComponentCount
      ? rows.reduce((total, row) => total + row.placedReferences!.length, 0)
      : null;
  return {
    ...base,
    status: !identifiedComponentCount ? 'unavailable' : partial ? 'partial' : 'available',
    groups: rows,
    componentCount: identifiedComponentCount && !partial ? identifiedComponentCount : null,
    identifiedComponentCount,
    categoryCounts,
    mechanicalReferences: [...mechanical.values()].sort(naturalCompare),
    placedComponentCount,
    unplacedComponentCount:
      placedComponentCount === null ? null : identifiedComponentCount - placedComponentCount,
    duplicateReferences: [...duplicates].sort(naturalCompare),
    conflictingReferences: [...conflicts.values()].sort(naturalCompare),
    unidentifiedEntries,
  };
}

export function parseBoardQuantity(value: string | number): number | null {
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 10000 ? quantity : null;
}

export function componentPurchaseQuantity(
  quantityPerBoard: number,
  boardQuantity: number | null,
): number | null {
  if (
    boardQuantity === null ||
    parseBoardQuantity(boardQuantity) === null ||
    !Number.isSafeInteger(quantityPerBoard) ||
    quantityPerBoard < 0
  )
    return null;
  const total = quantityPerBoard * boardQuantity;
  return Number.isSafeInteger(total) ? total : null;
}

export function filterInventoryGroups(
  groups: readonly InventoryGroup[],
  search: string,
  category: InventoryCategory | 'all' = 'all',
) {
  const query = search.trim().toLocaleLowerCase('en');
  return groups.filter(
    (group) =>
      (category === 'all' || group.category === category) &&
      (!query ||
        [
          group.manufacturerPartNumber,
          group.value,
          group.footprint,
          ...group.packages,
          ...group.references,
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase('en')
          .includes(query)),
  );
}

function csvCell(value: string | number | null) {
  let text = value === null ? '' : String(value);
  if (typeof value === 'string' && /^[\s]*[=+@\-\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function componentInventoryCsv(
  inventory: ComponentInventorySummary,
  boardQuantity: number,
): string {
  if (inventory.status === 'unavailable' || parseBoardQuantity(boardQuantity) === null)
    throw Error('A referenced design inventory and valid board quantity are required.');
  const rows: (string | number | null)[][] = [
    [
      'Design revision',
      'Scope',
      'Category',
      'Manufacturer part number',
      'Value',
      'Footprint',
      'Package',
      'References',
      'Quantity per board',
      'Placed per board',
      'Board quantity',
      'Quantity for boards',
      'Inventory status',
      'References needing review',
    ],
  ];
  for (const group of inventory.groups)
    rows.push([
      inventory.revision,
      'Declared on-board components; mounting features and external module internals excluded',
      inventoryCategories.find((item) => item.id === group.category)!.label,
      group.manufacturerPartNumber,
      group.value,
      group.footprint,
      group.packages.join('; '),
      group.references.join(', '),
      group.quantityPerBoard,
      group.placedReferences?.length ?? null,
      boardQuantity,
      componentPurchaseQuantity(group.quantityPerBoard, boardQuantity),
      inventory.status,
      inventory.conflictingReferences.join(', '),
    ]);
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
