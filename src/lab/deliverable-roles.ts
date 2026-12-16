/** Shared workflow roles; each project describes its own available file formats. */
export const deliverableRoleLabels = {
  design: 'Design',
  simulate: 'Simulation',
  schematic: 'Schematic',
  'boq-bom': 'BOQ / BOM',
  'test-debug': 'Test / Debug',
} as const;
export type DeliverableRoleId = keyof typeof deliverableRoleLabels;
