import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Art, Face, Piece, Projection } from './cad-types';

export interface DisplayPiece {
  p: Piece;
  x: number;
  y: number;
  z: number;
  opacity: number;
  layer: number;
}
export interface SurfaceRenderer {
  render: (pieces: DisplayPiece[], p: Projection, explode: number) => void;
  hide: () => void;
  clear: () => void;
  destroy: () => void;
}
type GroupData = {
  group: THREE.Group;
  resources: (THREE.Material | THREE.Texture | THREE.BufferGeometry)[];
  lastOpacity: number;
  materials: THREE.Material[];
};
function finish(color: string, piece: Piece) {
  const srgb = new THREE.Color(color).convertLinearToSRGB();
  const high = Math.max(srgb.r, srgb.g, srgb.b),
    chroma = high - Math.min(srgb.r, srgb.g, srgb.b);
  if (piece.layer <= 1)
    return { roughness: 0.57, metalness: 0.015, specularIntensity: 0.18, envMapIntensity: 0.38 };
  if (piece.family === 'L' && srgb.r > srgb.g * 1.45 && srgb.r > 0.42)
    return { roughness: 0.31, metalness: 0.8, specularIntensity: 1, envMapIntensity: 0.86 };
  if (piece.ref === 'HS1' || (chroma < 0.16 && high > 0.61))
    return { roughness: 0.36, metalness: 0.72, specularIntensity: 1, envMapIntensity: 0.69 };
  if (srgb.r > 0.61 && srgb.g > 0.42 && srgb.b < srgb.r * 0.74)
    return { roughness: 0.4, metalness: 0.6, specularIntensity: 0.83, envMapIntensity: 0.65 };
  if (high < 0.34)
    return { roughness: 0.76, metalness: 0, specularIntensity: 0.18, envMapIntensity: 0.36 };
  return { roughness: 0.64, metalness: 0.02, specularIntensity: 0.31, envMapIntensity: 0.48 };
}
// Through holes are cut through both the substrate and its solder-mask decal.
function boredFaces(p: Piece): Face[] {
  if (!p.bores?.length) return p.faces;
  const top = p.faces.find((f) => f.n[1] > 0.999),
    bottom = p.faces.find((f) => f.n[1] < -0.999);
  if (!top || !bottom) return p.faces;
  const outer = top.points.map((v) => new THREE.Vector2(v[0], v[2]));
  const rings = p.bores.map((b) =>
    Array.from({ length: b.r > 0.12 ? 20 : 12 }, (_, i) => {
      const k = b.r > 0.12 ? 20 : 12,
        a = (2 * Math.PI * i) / k;
      return new THREE.Vector2(b.x + b.r * Math.cos(a), b.z + b.r * Math.sin(a));
    }),
  );
  const triangulation = THREE.ShapeUtils.triangulateShape(outer, rings),
    vertices = outer.concat(...rings);
  const shell = p.faces.filter((f) => f !== top && f !== bottom),
    hi = top.points[0][1],
    lo = bottom.points[0][1];
  for (const face of [top, bottom])
    for (const tri of triangulation) {
      const y = face === top ? hi : lo;
      shell.push({
        ...face,
        points: tri.map((index) => [vertices[index].x, y, vertices[index].y]),
      });
    }
  rings.forEach((ring, i) => {
    const bore = p.bores![i];
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j],
        b = ring[(j + 1) % ring.length],
        cx = (a.x + b.x) / 2,
        cz = (a.y + b.y) / 2,
        len = Math.hypot(cx - bore.x, cz - bore.z);
      shell.push({
        ...top,
        n: [(bore.x - cx) / len, 0, (bore.z - cz) / len],
        albedo: bore.plated ? '#ae8b57' : '#766648',
        points: [
          [a.x, lo, a.y],
          [a.x, hi, a.y],
          [b.x, hi, b.y],
          [b.x, lo, b.y],
        ],
      });
    }
  });
  return shell;
}
function decal(
  art: Art[],
  at: number,
  bottom: boolean,
  bores: Piece['bores'],
): { mesh: THREE.Mesh; res: (THREE.Material | THREE.Texture | THREE.BufferGeometry)[] } | null {
  let lx = Infinity,
    rx = -Infinity,
    lz = Infinity,
    rz = -Infinity;
  function ext(x: number, z: number, pad = 0.015) {
    lx = Math.min(lx, x - pad);
    rx = Math.max(rx, x + pad);
    lz = Math.min(lz, z - pad);
    rz = Math.max(rz, z + pad);
  }
  for (const a of art) {
    if (a.pts) {
      for (const v of a.pts) ext(v[0], v[2], (a.width || 0.025) / 2 + 0.012);
    }
    if (a.point && a.text) {
      const size = a.size || 0.16,
        span = size * (a.text.length + 0.8) * 0.7,
        side = a.align || 'center';
      ext(
        a.point[0] - (side === 'right' ? span : side === 'center' ? span / 2 : 0),
        a.point[2] - size * 0.68,
      );
      ext(
        a.point[0] + (side === 'left' ? span : side === 'center' ? span / 2 : 0),
        a.point[2] + size * 0.68,
      );
    }
  }
  if (!Number.isFinite(lx) || rx <= lx || rz <= lz) return null;
  const c = document.createElement('canvas'),
    quality = Math.min(120, 1500 / Math.max(rx - lx, rz - lz));
  c.width = Math.max(4, Math.ceil((rx - lx) * quality));
  c.height = Math.max(4, Math.ceil((rz - lz) * quality));
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const sx = c.width / (rx - lx),
    sy = c.height / (rz - lz);
  ctx.setTransform(sx, 0, 0, sy, -lx * sx, -lz * sy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const a of art) {
    if (a.text !== undefined && a.point) {
      ctx.save();
      ctx.fillStyle = a.color;
      ctx.translate(a.point[0], a.point[2]);
      const em = (a.size || 0.16) / 48;
      ctx.scale(em, em);
      ctx.font = (a.bold ? 'bold ' : '') + '48px ui-monospace, Menlo, monospace';
      ctx.textAlign = a.align || 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.text, 0, 0);
      ctx.restore();
    } else if (a.pts?.length) {
      ctx.beginPath();
      ctx.moveTo(a.pts[0][0], a.pts[0][2]);
      for (let i = 1; i < a.pts.length; i++) ctx.lineTo(a.pts[i][0], a.pts[i][2]);
      if (a.loop || a.solid) ctx.closePath();
      if (a.solid) {
        ctx.fillStyle = a.color;
        ctx.fill();
      } else {
        ctx.lineWidth = a.width || 0.025;
        ctx.strokeStyle = a.color;
        ctx.stroke();
      }
    }
  }
  if (bores?.length) {
    ctx.globalCompositeOperation = 'destination-out';
    for (const bore of bores) {
      ctx.beginPath();
      ctx.arc(bore.x, bore.z, bore.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const geo = new THREE.BufferGeometry(),
    y = at + (bottom ? -0.002 : 0.002);
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([lx, y, lz, lx, y, rz, rx, y, rz, rx, y, lz], 3),
  );
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 1, 1], 2));
  geo.setIndex(bottom ? [2, 1, 0, 3, 2, 0] : [0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    alphaTest: 0.03,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, res: [geo, mat, texture] };
}
export function buildSurface(p: Piece, reflection?: THREE.Texture): GroupData {
  const group = new THREE.Group(),
    resources: GroupData['resources'] = [],
    materials: THREE.Material[] = [];
  const batches = new Map<
    string,
    {
      positions: number[];
      normals: number[];
      colors: number[];
      metalness: number;
      roughness: number;
      specularIntensity: number;
      envMapIntensity: number;
    }
  >();
  for (const f of boredFaces(p)) {
    const albedo = f.albedo || f.fill,
      props = finish(albedo, p),
      key = props.metalness + '/' + props.roughness;
    let b = batches.get(key);
    if (!b) {
      b = { positions: [], normals: [], colors: [], ...props };
      batches.set(key, b);
    }
    const col = new THREE.Color(albedo);
    for (let k = 1; k < f.points.length - 1; k++) {
      const a = f.points[0],
        c = f.points[k],
        d = f.points[k + 1];
      const ux = c[0] - a[0],
        uy = c[1] - a[1],
        uz = c[2] - a[2],
        vx = d[0] - a[0],
        vy = d[1] - a[1],
        vz = d[2] - a[2];
      const dot =
        (uy * vz - uz * vy) * f.n[0] + (uz * vx - ux * vz) * f.n[1] + (ux * vy - uy * vx) * f.n[2];
      for (const v of [a, dot < 0 ? d : c, dot < 0 ? c : d]) {
        b.positions.push(...v);
        b.normals.push(...f.n);
        b.colors.push(col.r, col.g, col.b);
      }
    }
  }
  for (const b of batches.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(b.colors, 3));
    const mat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      envMap: reflection || null,
      metalness: b.metalness,
      roughness: b.roughness,
      specularIntensity: b.specularIntensity,
      envMapIntensity: b.envMapIntensity,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    resources.push(geo, mat);
    materials.push(mat);
  }
  for (const [items, bottom] of [
    [p.art, false],
    [p.under || [], true],
  ] as const) {
    const layers = new Map<number, Art[]>();
    for (const a of items) {
      const v = a.point || a.pts?.[0];
      if (!v) continue;
      const key = Math.round(v[1] * 20) / 20;
      const layer = layers.get(key) || [];
      layer.push(a);
      layers.set(key, layer);
    }
    for (const [approx, slice] of layers) {
      const ys = slice.map((a) => (a.point || a.pts?.[0])?.[1] || approx),
        y = bottom ? Math.min(...ys) : Math.max(...ys);
      const item = decal(slice, y, bottom, p.bores);
      if (item) {
        group.add(item.mesh);
        resources.push(...item.res);
        materials.push(item.mesh.material as THREE.Material);
      }
    }
  }
  return { group, resources, materials, lastOpacity: 1 };
}
export function setProjectionCamera(camera: THREE.OrthographicCamera, p: Projection) {
  const right = new THREE.Vector3(p.ca, 0, -p.sa),
    up = new THREE.Vector3(-p.sa * p.se, p.ce, -p.ca * p.se),
    dir = new THREE.Vector3(p.sa * p.ce, p.se, p.ca * p.ce);
  const target = right
    .multiplyScalar((p.width / 2 - p.ox) / p.scale)
    .add(up.multiplyScalar((p.oy - p.height / 2) / p.scale));
  camera.position.copy(target).addScaledVector(dir, 42);
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
  camera.left = -p.width / (2 * p.scale);
  camera.right = -camera.left;
  camera.top = p.height / (2 * p.scale);
  camera.bottom = -camera.top;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
export function createSurfaceRenderer(
  container: HTMLElement,
  overlay: HTMLCanvasElement,
): SurfaceRenderer {
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.domElement.className = 'board-factory-gpu-surface';
  Object.assign(renderer.domElement.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  });
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.insertBefore(renderer.domElement, overlay);
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 120);
  const room = new RoomEnvironment(),
    generator = new THREE.PMREMGenerator(renderer),
    environment = generator.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.67;
  room.dispose();
  generator.dispose();
  scene.add(new THREE.HemisphereLight(0xdbf1ee, 0x344841, 0.52));
  const key = new THREE.DirectionalLight(0xffefd9, 1.9);
  key.position.set(-7, 14, -4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, {
    left: -11,
    right: 11,
    top: 11,
    bottom: -11,
    near: 0.1,
    far: 37,
  });
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.00022;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xb6d8e8, 0.78);
  rim.position.set(7, 6, 5);
  scene.add(rim);
  const planeG = new THREE.PlaneGeometry(65, 65),
    planeM = new THREE.ShadowMaterial({ opacity: 0.39 }),
    ground = new THREE.Mesh(planeG, planeM);
  ground.receiveShadow = true;
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const floor = new THREE.GridHelper(52, 52, 0x687775, 0x53615f);
  floor.material.transparent = true;
  floor.material.opacity = 0.22;
  floor.material.depthWrite = false;
  scene.add(floor);
  const cache = new Map<Piece, GroupData>();
  let w = 0,
    h = 0,
    pixelRatio = 0;
  function dispose(g: GroupData) {
    scene.remove(g.group);
    g.resources.forEach((r) => r.dispose());
  }
  return {
    render(pieces, p, e) {
      renderer.domElement.style.visibility = 'visible';
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (p.width !== w || p.height !== h || ratio !== pixelRatio) {
        w = p.width;
        h = p.height;
        pixelRatio = ratio;
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, h, false);
      }
      const seen = new Set<Piece>();
      let shadowChanged = ground.position.y !== -0.47 - 1.55 * e;
      for (const i of pieces) {
        seen.add(i.p);
        let g = cache.get(i.p);
        if (!g) {
          g = buildSurface(i.p, environment.texture);
          cache.set(i.p, g);
          scene.add(g.group);
          shadowChanged = true;
        }
        if (
          !g.group.visible ||
          g.group.position.x !== i.x ||
          g.group.position.y !== i.y ||
          g.group.position.z !== i.z ||
          g.lastOpacity !== i.opacity
        )
          shadowChanged = true;
        g.group.visible = true;
        g.group.position.set(i.x, i.y, i.z);
        if (g.lastOpacity !== i.opacity) {
          for (const m of g.materials) {
            m.opacity = i.opacity;
            const transparent = i.opacity < 0.999 || m instanceof THREE.MeshBasicMaterial;
            if (m.transparent !== transparent) {
              m.transparent = transparent;
              m.needsUpdate = true;
            }
            m.depthWrite = !transparent;
          }
          g.lastOpacity = i.opacity;
        }
      }
      for (const [piece, g] of cache)
        if (!seen.has(piece) && g.group.visible) {
          g.group.visible = false;
          shadowChanged = true;
        }
      if (shadowChanged) renderer.shadowMap.needsUpdate = true;
      setProjectionCamera(camera, p);
      floor.position.y = -0.48 - 1.55 * e;
      floor.visible = p.se > 0;
      ground.position.y = -0.47 - 1.55 * e;
      ground.visible = p.se > 0;
      renderer.render(scene, camera);
    },
    clear() {
      for (const g of cache.values()) dispose(g);
      cache.clear();
    },
    hide() {
      renderer.domElement.style.visibility = 'hidden';
    },
    destroy() {
      for (const g of cache.values()) dispose(g);
      cache.clear();
      planeG.dispose();
      planeM.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      key.shadow.map?.dispose();
      environment.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
