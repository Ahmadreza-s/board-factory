import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampZoom,
  connectedReferences,
  fitPerspectiveDistance,
  isCurrentModel,
  modelNetSegments,
  modelPoint,
} from '../src/lab/viewport-geometry';

test('model drawing preserves the shared lower-left coordinate convention', () => {
  const geometry = { height_mm: 55 };
  assert.deepEqual(modelPoint({ x_mm: 0, y_mm: 0 }, geometry), { x: 5, y: 60 });
  assert.deepEqual(modelPoint({ x_mm: 80, y_mm: 55 }, geometry), { x: 85, y: 5 });
  assert.deepEqual(modelPoint({ x_mm: 4, y_mm: 4 }, geometry), { x: 9, y: 56 });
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
