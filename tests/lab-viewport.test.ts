import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import type { Part } from '../src/lab/engine-contracts.generated';
import {
  checkAssemblyGlb,
  checkPreviewList,
  checkedPreviewBytes,
  checkSchematicRegions,
  type Preview,
} from '../src/lab/preview-integrity';
import {
  clampZoom,
  connectedReferences,
  displayDesignTitle,
  fitPerspectiveDistance,
  fitSvgSheet,
  focusSvgRegion,
  svgRenderRect,
  zoomSvgAt,
  clampSvgZoom,
  functionalGroups,
  functionalNetSegments,
  isCurrentModel,
  modelNetSegments,
  modelPoint,
} from '../src/lab/viewport-geometry';

test('workspace headings format channel counts without changing native model titles', () => {
  assert.equal(
    displayDesignTitle('STM32 sensor/control · 1 analog channel(s)'),
    'STM32 sensor/control · 1 analog channel',
  );
  assert.equal(
    displayDesignTitle('STM32 sensor/control · 2 analog channel(s)'),
    'STM32 sensor/control · 2 analog channels',
  );
  assert.equal(displayDesignTitle('Custom sensor controller'), 'Custom sensor controller');
});

test('model drawing preserves the shared lower-left coordinate convention', () => {
  const geometry = { height_mm: 55 };
  assert.deepEqual(modelPoint({ x_mm: 0, y_mm: 0 }, geometry), { x: 5, y: 60 });
  assert.deepEqual(modelPoint({ x_mm: 80, y_mm: 55 }, geometry), { x: 85, y: 5 });
  assert.deepEqual(modelPoint({ x_mm: 4, y_mm: 4 }, geometry), { x: 9, y: 56 });
});

function part(reference: string, nets: [string, ...string[]]): Part {
  return {
    reference,
    value: reference + ' value',
    manufacturer_part_number: reference + '-MPN',
    package: 'Controlled',
    symbol: 'Lab:' + reference,
    footprint: 'Lab:' + reference,
    library_revision: 'a'.repeat(64),
    evidence_ids: [],
    pins: nets.map((net, index) => ({
      number: String(index + 1),
      name: 'PIN' + index,
      electrical_type: 'passive' as const,
      net,
      no_connect: false,
    })) as Part['pins'],
  };
}

test('functional architecture groups every actual part once by its pin roles', () => {
  const parts = [
    part('U42', ['ADC0', 'UART_TX', '3V3']),
    part('J10', ['SENSOR0', 'GND']),
    part('R20', ['SENSOR0', 'ADC0']),
    part('C20', ['ADC0', 'GND']),
    part('U8', ['5V', '3V3', 'GND']),
    part('J11', ['SWDIO', 'SWCLK']),
    part('J12', ['UART_TX', 'UART_RX']),
    part('D9', ['LED', 'LED_A']),
    part('H1', ['GND']),
  ];
  const groups = functionalGroups({ parts, firmware: { mcu_reference: 'U42' } });
  assert.deepEqual(
    groups.flatMap((group) => group.parts.map((item) => item.reference)).sort(),
    parts.map((item) => item.reference).sort(),
  );
  assert.deepEqual(
    groups.find((group) => group.id === 'analog')?.parts.map((item) => item.reference),
    ['J10', 'R20', 'C20'],
  );
  assert.equal(groups.find((group) => group.id === 'controller')?.parts[0].reference, 'U42');
  assert.deepEqual(
    functionalNetSegments(
      {
        terminals: [
          { reference: 'U42', pin: '1' },
          { reference: 'R20', pin: '2' },
          { reference: 'C20', pin: '1' },
        ],
      },
      groups,
    ),
    [{ from: 'controller', to: 'analog' }],
  );
});

const identity = {
  id: 'run-123',
  project_id: 'project-123',
  project_version: 2,
  design_revision: 'design-current',
};
function previewFixture() {
  return {
    run_id: identity.id,
    project_id: identity.project_id,
    project_version: identity.project_version,
    design_revision: identity.design_revision,
    previews: (['schematic', 'pcb', 'mechanical', 'assembly', 'pcb_back'] as const).map(
      (kind): Preview => ({
        kind,
        title: kind,
        available: false,
        download_path: null,
        sha256: null,
        bytes: null,
        media_type: null,
        inspection_only: true,
      }),
    ),
  };
}

test('inspection descriptors remain bound to one project, revision and known file kind', () => {
  const list = previewFixture();
  assert.equal(checkPreviewList(list, identity).previews.length, 5);
  assert.throws(
    () => checkPreviewList({ ...list, design_revision: 'old' }, identity),
    /different project revision/,
  );
  list.previews[3] = { ...list.previews[2] };
  assert.throws(() => checkPreviewList(list, identity), /duplicate/);
  const wrongPath = previewFixture();
  wrongPath.previews[3] = {
    kind: 'assembly',
    title: 'Assembly',
    available: true,
    download_path: '/runs/other/previews/assembly',
    sha256: 'a'.repeat(64),
    bytes: 32,
    media_type: 'model/gltf-binary',
    inspection_only: true,
  };
  assert.throws(() => checkPreviewList(wrongPath, identity), /revision and size/);
});

test('inspection readers reject wrong hashes, mismatched ETags and oversized bodies', async () => {
  const body = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const item: Preview = {
    kind: 'pcb',
    title: 'PCB',
    available: true,
    download_path: '/runs/run-123/previews/pcb',
    sha256,
    bytes: body.byteLength,
    media_type: 'image/svg+xml',
    inspection_only: true,
  };
  const response = (payload: Uint8Array<ArrayBuffer>, digest = sha256) =>
    new Response(payload, { headers: { ETag: '"' + digest + '"' } });
  assert.deepEqual(new Uint8Array(await checkedPreviewBytes(response(body), item)), body);
  await assert.rejects(checkedPreviewBytes(response(body, '0'.repeat(64)), item), /digest differs/);
  await assert.rejects(
    checkedPreviewBytes(response(new Uint8Array(body.byteLength)), item),
    /recorded artifact/,
  );
  await assert.rejects(
    checkedPreviewBytes(response(body), { ...item, bytes: body.byteLength - 1 }),
    /declared size/,
  );
});

function assemblyFixture(change?: (document: ReturnType<typeof assemblyDocument>) => void) {
  const document = assemblyDocument();
  change?.(document);
  const encoded = new TextEncoder().encode(JSON.stringify(document));
  const paddedLength = Math.ceil(encoded.byteLength / 4) * 4;
  const data = new ArrayBuffer(20 + paddedLength + 8 + 16);
  const view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  view.setUint32(12, paddedLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(data, 20, paddedLength).fill(32);
  new Uint8Array(data, 20, encoded.byteLength).set(encoded);
  view.setUint32(20 + paddedLength, 16, true);
  view.setUint32(24 + paddedLength, 0x004e4942, true);
  return data;
}
function assemblyDocument() {
  return {
    asset: {
      version: '2.0',
      extras: {
        modelKind: 'board-assembly',
        designRevision: identity.design_revision,
        sourcePcbSha256: 'a'.repeat(64),
        contractHash: 'b'.repeat(64),
        boardDimensionsMm: [80, 55, 1.6],
        componentCount: 2,
        packageModelCount: 1,
        envelopeCount: 1,
        units: 'metres',
        upAxis: '+Y',
        scope: 'Native PCB and controlled package geometry for inspection',
      },
    },
    buffers: [{ byteLength: 16, uri: undefined as string | undefined }],
    images: [] as { uri: string }[],
    nodes: [
      { name: 'PCB', extras: { kind: 'pcb', reference: '' } },
      { name: 'U1', extras: { kind: 'package-model', reference: 'U1' } },
      { name: 'R1', extras: { kind: 'component-envelope', reference: 'R1' } },
    ],
  };
}

test('assembly decoder verifies self-contained GLB framing, coordinates and source identity', () => {
  const metadata = checkAssemblyGlb(assemblyFixture(), identity.design_revision);
  assert.equal(metadata.packageModelCount, 1);
  assert.deepEqual(metadata.boardDimensionsMm, [80, 55, 1.6]);
  assert.throws(() => checkAssemblyGlb(assemblyFixture(), 'wrong-revision'), /design revision/);
  assert.throws(
    () =>
      checkAssemblyGlb(
        assemblyFixture((doc) => {
          doc.buffers[0].uri = 'https://example.invalid/model.bin';
        }),
        identity.design_revision,
      ),
    /own geometry/,
  );
  assert.throws(
    () =>
      checkAssemblyGlb(
        assemblyFixture((doc) => {
          doc.images.push({ uri: 'external.png' });
        }),
        identity.design_revision,
      ),
    /own geometry/,
  );
  assert.throws(
    () =>
      checkAssemblyGlb(
        assemblyFixture((doc) => {
          doc.asset.extras.units = 'mm';
        }),
        identity.design_revision,
      ),
    /design revision/,
  );
  assert.throws(
    () =>
      checkAssemblyGlb(
        assemblyFixture((doc) => {
          doc.nodes[2].name = 'U1';
          doc.nodes[2].extras.reference = 'U1';
        }),
        identity.design_revision,
      ),
    /design revision/,
  );
  const truncated = assemblyFixture().slice(0, -1);
  assert.throws(() => checkAssemblyGlb(truncated, identity.design_revision), /complete GLB/);
});

test('net model deduplicates component anchors without inventing absent placements', () => {
  const net = {
    terminals: [
      { reference: 'U1', pin: '1' },
      { reference: 'U1', pin: '17' },
      { reference: 'C1', pin: '1' },
      { reference: 'missing', pin: '1' },
    ],
  };
  const placements = [
    { reference: 'U1', x_mm: 20, y_mm: 20, rotation_deg: 0, side: 'top' as const },
    { reference: 'C1', x_mm: 30, y_mm: 15, rotation_deg: 90, side: 'top' as const },
  ];
  assert.deepEqual(connectedReferences(net), ['U1', 'C1', 'missing']);
  assert.deepEqual(modelNetSegments(net, placements, { height_mm: 55 }), [
    { from: { reference: 'U1', x: 25, y: 40 }, to: { reference: 'C1', x: 35, y: 45 } },
  ]);
  assert.deepEqual(
    modelNetSegments({ terminals: [{ reference: 'missing', pin: '1' }] }, placements, {
      height_mm: 55,
    }),
    [],
  );
});

test('historical native previews never inherit a newer draft identity', () => {
  assert.equal(isCurrentModel({ revision: 'p3-new' }, { design_revision: 'p3-old' }), false);
  assert.equal(isCurrentModel(null, { design_revision: 'p3-old' }), false);
  assert.equal(isCurrentModel({ revision: 'p3-same' }, { design_revision: 'p3-same' }), true);
});

test('zoom remains bounded and can return to exact fit', () => {
  assert.equal(clampZoom(100), 6);
  assert.equal(clampZoom(-1), 0.5);
  assert.equal(clampZoom(1), 1);
});

test('native SVG zoom changes rendering dimensions and preserves the cursor source point', () => {
  const viewport = { width: 1006, height: 544 };
  const fit = fitSvgSheet([0, 0, 297, 210], viewport);
  const before = { zoom: 1, pan: { x: 0, y: 0 }, regionId: null };
  const anchor = { x: 680, y: 220 };
  const after = zoomSvgAt(before, 8, anchor, viewport, fit);
  const oldRect = svgRenderRect(fit, viewport, before),
    nextRect = svgRenderRect(fit, viewport, after);
  assert.equal(nextRect.width, oldRect.width * 8);
  assert.equal(nextRect.height, oldRect.height * 8);
  assert(
    Math.abs((anchor.x - oldRect.x) / oldRect.width - (anchor.x - nextRect.x) / nextRect.width) <
      1e-9,
  );
  assert(
    Math.abs((anchor.y - oldRect.y) / oldRect.height - (anchor.y - nextRect.y) / nextRect.height) <
      1e-9,
  );
  assert(clampSvgZoom(1000, fit) * Math.max(fit.width, fit.height) <= 12288 + 1e-7);
});

test('source region focusing maps exact SVG coordinates into the visible viewport', () => {
  const box: [number, number, number, number] = [12, 8, 297, 210];
  const region: [number, number, number, number] = [26, 22, 75, 44];
  for (const viewport of [
    { width: 1006, height: 544 },
    { width: 662, height: 520 },
    { width: 360, height: 450 },
  ]) {
    const padding = viewport.width <= 500 ? 16 : 24;
    const fit = fitSvgSheet(box, viewport, padding);
    const focused = focusSvgRegion(box, region, viewport, 'power', padding);
    const rect = svgRenderRect(fit, viewport, focused);
    const x = rect.x + (region[0] - box[0]) * fit.scale * focused.zoom;
    const y = rect.y + (region[1] - box[1]) * fit.scale * focused.zoom;
    assert(x >= padding - 1e-7 && y >= padding - 1e-7);
    assert(x + region[2] * fit.scale * focused.zoom <= viewport.width - padding + 1e-7);
    assert(y + region[3] * fit.scale * focused.zoom <= viewport.height - padding + 1e-7);
    assert.equal(focused.regionId, 'power');
  }
});

test('schematic focus metadata cannot mix preview hashes, revisions or unbounded regions', () => {
  const index = {
    schema_version: 1,
    run_id: identity.id,
    project_id: identity.project_id,
    project_version: identity.project_version,
    design_revision: identity.design_revision,
    index_sha256: 'a'.repeat(64),
    preview_sha256: 'b'.repeat(64),
    schematic_sha256: 'c'.repeat(64),
    paper: 'A4',
    view_box: [0, 0, 297, 210],
    default_region_id: 'power',
    regions: [
      { id: 'power', title: 'Power supply', bounds: [10, 10, 70, 45], references: ['U2', 'J1'] },
    ],
  };
  assert.equal(checkSchematicRegions(index, identity, 'b'.repeat(64)).default_region_id, 'power');
  assert.throws(() => checkSchematicRegions(index, identity, 'd'.repeat(64)), /native source/);
  assert.throws(
    () => checkSchematicRegions({ ...index, design_revision: 'old' }, identity, 'b'.repeat(64)),
    /native source/,
  );
  assert.throws(
    () =>
      checkSchematicRegions(
        { ...index, regions: [{ ...index.regions[0], bounds: [290, 10, 70, 45] }] },
        identity,
        'b'.repeat(64),
      ),
    /bounds/,
  );
  assert.throws(
    () =>
      checkSchematicRegions({ ...index, default_region_id: 'unindexed' }, identity, 'b'.repeat(64)),
    /identifiers/,
  );
});

test('native STL fit keeps the whole bounding sphere within both camera axes', () => {
  const radius = 68;
  const verticalFov = 38;
  for (const aspect of [0.4, 0.65, 1, 1.5, 2.5]) {
    const distance = fitPerspectiveDistance(radius, verticalFov, aspect);
    const apparentHalfAngle = Math.asin(radius / distance);
    const verticalHalfFov = (verticalFov * Math.PI) / 360;
    const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * aspect);
    assert(apparentHalfAngle < verticalHalfFov, 'vertical extent must fit with margin');
    assert(apparentHalfAngle < horizontalHalfFov, 'horizontal extent must fit with margin');
  }
  assert(
    fitPerspectiveDistance(radius, verticalFov, 0.4) >
      fitPerspectiveDistance(radius, verticalFov, 1),
  );
  assert.equal(
    fitPerspectiveDistance(radius, verticalFov, 2),
    fitPerspectiveDistance(radius, verticalFov, 1),
  );
  assert.equal(
    fitPerspectiveDistance(radius * 2, verticalFov, 0.65),
    fitPerspectiveDistance(radius, verticalFov, 0.65) * 2,
  );
});
