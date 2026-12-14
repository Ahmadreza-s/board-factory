'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Material, Mesh, Object3D } from 'three';
import { checkAssemblyGlb } from './preview-integrity';
import { fitPerspectiveDistance } from './viewport-geometry';

export type NativeSceneApi = {
  zoomBy: (amount: number) => void;
  reset: () => void;
  orient: (direction: 'top' | 'isometric') => void;
};
export type NativeMeshInfo = {
  triangles: number;
  meshes: number;
  components: number;
  packages: number;
  envelopes: number;
  dimensions: [number, number, number];
  sourcePcbSha256?: string;
};
type Props = {
  kind: 'assembly' | 'mechanical';
  data: ArrayBuffer;
  url: string;
  designRevision: string;
  reference: string | null;
  showEnvelopes: boolean;
  onReady: (info: NativeMeshInfo) => void;
  onSelectReference: (reference: string) => void;
};

export const NativeScene = forwardRef<NativeSceneApi, Props>(function NativeScene(
  { kind, data, url, designRevision, reference, showEnvelopes, onReady, onSelectReference },
  ref,
) {
  const mount = useRef<HTMLDivElement>(null);
  const api = useRef<NativeSceneApi | null>(null);
  const selection = useRef<((reference: string | null) => void) | null>(null);
  const visibility = useRef<((show: boolean) => void) | null>(null);
  const selectedReference = useRef<string | null>(reference);
  const envelopeVisibility = useRef(showEnvelopes);
  const [issue, setIssue] = useState('');
  const [ready, setReady] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (amount) => api.current?.zoomBy(amount),
      reset: () => api.current?.reset(),
      orient: (direction) => api.current?.orient(direction),
    }),
    [],
  );
  useEffect(() => {
    selectedReference.current = reference;
    selection.current?.(reference);
  }, [reference]);
  useEffect(() => {
    envelopeVisibility.current = showEnvelopes;
    visibility.current?.(showEnvelopes);
  }, [showEnvelopes]);

  useEffect(() => {
    let cancelled = false;
    let disposed = false;
    const disposers: (() => void)[] = [];
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.reverse()) dispose();
      api.current = null;
      selection.current = null;
      visibility.current = null;
    };
    void (async () => {
      const [THREE, { OrbitControls }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/controls/OrbitControls.js'),
      ]);
      if (cancelled || !mount.current) return;
      const host = mount.current;
      const assembly = kind === 'assembly' ? checkAssemblyGlb(data, designRevision) : null;
      let model: Object3D;
      if (assembly) {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        if (cancelled) return;
        const manager = new THREE.LoadingManager();
        manager.setURLModifier(() => {
          throw Error('External board model resources are not allowed.');
        });
        const gltf = await new GLTFLoader(manager).parseAsync(data, '');
        model = gltf.scene;
        model.scale.multiplyScalar(1000);
      } else {
        const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
        if (cancelled) return;
        const geometry = new STLLoader().parse(data);
        geometry.rotateX(-Math.PI / 2);
        geometry.computeVertexNormals();
        model = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: '#bdc9d8',
            roughness: 0.7,
            metalness: 0.12,
          }),
        );
      }
      const geometries = new Set<InstanceType<typeof THREE.BufferGeometry>>();
      const materials = new Set<Material>();
      model.traverse((object) => {
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        geometries.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
          materials.add(material);
      });
      const disposeModel = () => {
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
      };
      if (cancelled) {
        disposeModel();
        return;
      }
      disposers.push(disposeModel);
      let vertices = 0,
        triangles = 0,
        meshes = 0;
      const references = new Map<string, Object3D>();
      model.traverse((object) => {
        if (
          ['component-envelope', 'package-model'].includes(object.userData.kind) &&
          typeof object.userData.reference === 'string'
        )
          references.set(object.userData.reference, object);
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        const positions = mesh.geometry.getAttribute('position');
        if (!positions || !positions.count || !positions.array.every(Number.isFinite))
          throw Error('The native model contains invalid coordinates.');
        vertices += positions.count;
        triangles += (mesh.geometry.index?.count ?? positions.count) / 3;
        meshes++;
      });
      if (!meshes || vertices > 1_000_000 || !Number.isInteger(triangles))
        throw Error('The native model contains invalid or excessive geometry.');
      if (assembly && references.size !== assembly.componentCount)
        throw Error('The rendered assembly does not contain its declared components.');
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
        throw Error('The native model does not contain a bounded solid.');
      const center = bounds.getCenter(new THREE.Vector3());
      model.position.sub(center);
      model.updateMatrixWorld(true);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#f4f7fb');
      scene.add(model);
      const span = Math.max(size.x, size.y, size.z);
      const radius = size.length() / 2;
      const camera = new THREE.PerspectiveCamera(36, 1, Math.max(0.01, span / 1000), span * 25);
      const initialDirection = new THREE.Vector3(1.05, 1.12, 1.22).normalize();
      camera.position.copy(initialDirection).multiplyScalar(span * 2);
      let fittedDistance = 0;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
      } catch {
        throw Error('WebGL 2 is unavailable. You can save the verified inspection model below.');
      }
      disposers.push(() => {
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      const canvas = renderer.domElement;
      canvas.setAttribute(
        'aria-label',
        assembly ? 'Native board assembly 3D inspection' : 'Native enclosure tray 3D inspection',
      );
      canvas.setAttribute('role', 'img');
      canvas.tabIndex = 0;
      host.replaceChildren(canvas);
      scene.add(new THREE.HemisphereLight('#ffffff', '#d8e3ef', 2.5));
      const key = new THREE.DirectionalLight('#ffffff', 2.6);
      key.position.set(span, span * 1.8, span * 0.6);
      scene.add(key);
      const fill = new THREE.DirectionalLight('#e2ebf8', 1.2);
      fill.position.set(-span, span * 0.6, -span);
      scene.add(fill);
      const grid = new THREE.GridHelper(span * 1.7, 20, '#b9c7d8', '#dce4ef');
      grid.position.y = -size.y / 2 - Math.max(0.2, span / 350);
      scene.add(grid);
      disposers.push(() => {
        grid.geometry.dispose();
        for (const material of Array.isArray(grid.material) ? grid.material : [grid.material])
          material.dispose();
      });
      const controls = new OrbitControls(camera, canvas);
      controls.enableDamping = false;
      controls.minDistance = span * 0.32;
      controls.maxDistance = span * 5;
      controls.maxPolarAngle = Math.PI * (assembly ? 0.98 : 0.49);
      controls.listenToKeyEvents(canvas);
      disposers.push(() => {
        controls.stopListenToKeyEvents();
        controls.dispose();
      });
      const render = () => renderer.render(scene, camera);
      controls.addEventListener('change', render);
      disposers.push(() => controls.removeEventListener('change', render));
      const highlight = new THREE.Box3Helper(new THREE.Box3(), '#256fb6');
      highlight.visible = false;
      scene.add(highlight);
      disposers.push(() => {
        highlight.geometry.dispose();
        for (const material of Array.isArray(highlight.material)
          ? highlight.material
          : [highlight.material])
          material.dispose();
      });
      selection.current = (reference) => {
        const selected = reference ? references.get(reference) : null;
        highlight.visible = !!selected && envelopeVisibility.current;
        if (selected) highlight.box.setFromObject(selected).expandByScalar(0.25);
        render();
      };
      visibility.current = (show) => {
        for (const object of references.values()) object.visible = show;
        selection.current?.(selectedReference.current);
        render();
      };
      visibility.current(envelopeVisibility.current);
      const raycaster = new THREE.Raycaster();
      let pointerStart: { x: number; y: number } | null = null;
      const pointerDown = (event: PointerEvent) => {
        pointerStart = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
      };
      const pointerUp = (event: PointerEvent) => {
        if (!pointerStart || !assembly || !envelopeVisibility.current) return;
        const start = pointerStart;
        pointerStart = null;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
        const box = canvas.getBoundingClientRect();
        raycaster.setFromCamera(
          new THREE.Vector2(
            ((event.clientX - box.left) / box.width) * 2 - 1,
            -((event.clientY - box.top) / box.height) * 2 + 1,
          ),
          camera,
        );
        const hit = raycaster.intersectObjects([...references.values()], true)[0]?.object;
        let target: Object3D | null | undefined = hit;
        while (target && !target.userData.reference) target = target.parent;
        if (typeof target?.userData.reference === 'string')
          onSelectReference(target.userData.reference);
      };
      canvas.addEventListener('pointerdown', pointerDown);
      canvas.addEventListener('pointerup', pointerUp);
      disposers.push(() => {
        canvas.removeEventListener('pointerdown', pointerDown);
        canvas.removeEventListener('pointerup', pointerUp);
      });
      const resize = () => {
        const width = Math.max(1, host.clientWidth),
          height = Math.max(1, host.clientHeight);
        const relativeZoom = fittedDistance
          ? camera.position.distanceTo(controls.target) / fittedDistance
          : 1;
        const direction = camera.position.clone().sub(controls.target).normalize();
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        fittedDistance = fitPerspectiveDistance(radius, camera.fov, camera.aspect);
        controls.maxDistance = Math.max(span * 5, fittedDistance * 5);
        camera.far = controls.maxDistance + radius * 3;
        camera.updateProjectionMatrix();
        camera.position
          .copy(controls.target)
          .addScaledVector(
            direction,
            THREE.MathUtils.clamp(
              fittedDistance * relativeZoom,
              controls.minDistance,
              controls.maxDistance,
            ),
          );
        controls.update();
        render();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(host);
      disposers.push(() => observer.disconnect());
      const orient = (direction: 'top' | 'isometric') => {
        controls.target.set(0, 0, 0);
        camera.position
          .copy(
            direction === 'top' ? new THREE.Vector3(0, 1, 0.0001).normalize() : initialDirection,
          )
          .multiplyScalar(fittedDistance || span * 2);
        controls.update();
        render();
      };
      api.current = {
        zoomBy: (amount) => {
          const distance = camera.position
            .clone()
            .sub(controls.target)
            .multiplyScalar(1 / amount);
          distance.clampLength(controls.minDistance, controls.maxDistance);
          camera.position.copy(controls.target).add(distance);
          controls.update();
          render();
        },
        reset: () => orient('isometric'),
        orient,
      };
      if (cancelled) {
        cleanup();
        return;
      }
      resize();
      const dimensions: [number, number, number] = [size.x, size.z, size.y];
      host.dataset.nativeFormat = assembly ? 'gltf-binary' : 'stl';
      host.dataset.nativeMeshes = String(meshes);
      host.dataset.nativeComponents = String(references.size);
      host.dataset.nativePackages = String(
        [...references.values()].filter((object) => object.userData.kind === 'package-model')
          .length,
      );
      host.dataset.nativeEnvelopes = String(
        [...references.values()].filter((object) => object.userData.kind === 'component-envelope')
          .length,
      );
      host.dataset.boundsMm = JSON.stringify(dimensions);
      host.dataset.designRevision = designRevision;
      host.dataset.sourcePcbSha256 = assembly?.sourcePcbSha256 ?? '';
      host.dataset.ready = 'true';
      setReady(true);
      onReady({
        triangles,
        meshes,
        components: references.size,
        packages: [...references.values()].filter(
          (object) => object.userData.kind === 'package-model',
        ).length,
        envelopes: [...references.values()].filter(
          (object) => object.userData.kind === 'component-envelope',
        ).length,
        dimensions,
        sourcePcbSha256: assembly?.sourcePcbSha256,
      });
    })().catch((reason: unknown) => {
      cleanup();
      if (!cancelled)
        setIssue(
          reason instanceof Error ? reason.message : 'The native model could not be rendered.',
        );
    });
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [kind, data, designRevision, onReady, onSelectReference]);

  return (
    <>
      <div className="dv-native-scene" ref={mount} data-source-url={url} />
      {!ready && !issue && (
        <div className="dv-scene-loading" role="status">
          Loading native geometry…
        </div>
      )}
      {issue && (
        <div className="dv-scene-error" role="status">
          <p>{issue}</p>
          <a
            href={url}
            download={
              kind === 'assembly'
                ? 'inspection-board-assembly.glb'
                : 'inspection-enclosure-tray.stl'
            }
          >
            Save inspected {kind === 'assembly' ? 'GLB' : 'STL'}
          </a>
        </div>
      )}
    </>
  );
});
