'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import type { SchematicRegionIndex } from './preview-integrity';
import {
  clampSvgZoom,
  fitSvgSheet,
  focusSvgRegion,
  svgRenderRect,
  zoomSvgAt,
  type SvgBox,
  type SvgNavigation,
  type SvgViewport,
} from './viewport-geometry';

export type NativeSvgApi = {
  zoomBy: (factor: number) => void;
  fit: () => void;
  focusRegion: (id: string | null) => void;
  focusReference: (reference: string) => void;
  panBy: (offset: { x: number; y: number }) => void;
};
export type NativeSvgRegions = Pick<
  SchematicRegionIndex,
  'view_box' | 'regions' | 'default_region_id'
>;
type Props = {
  url: string;
  alt: string;
  regions: NativeSvgRegions | null;
  zoom: number;
  pan: { x: number; y: number };
  regionId: string | null | undefined;
  onNavigate: (navigation: SvgNavigation) => void;
  onError: () => void;
};

export const NativeSvg = forwardRef<NativeSvgApi, Props>(function NativeSvg(
  { url, alt, regions, zoom, pan, regionId, onNavigate, onError },
  ref,
) {
  const surface = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    pan: { x: number; y: number };
  } | null>(null);
  const [viewport, setViewport] = useState<SvgViewport>({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const layout = useRef<{ key: string; scale: number } | null>(null);
  const box = useMemo<SvgBox>(
    () => regions?.view_box ?? [0, 0, natural.width, natural.height],
    [regions, natural.width, natural.height],
  );
  const ready = box[2] > 0 && box[3] > 0 && viewport.width > 0 && viewport.height > 0;
  const padding = viewport.width <= 500 ? 16 : 24;
  const fit = useMemo(
    () => (ready ? fitSvgSheet(box, viewport, padding) : null),
    [ready, box, viewport, padding],
  );
  const navigation: SvgNavigation = { zoom, pan, regionId: regionId ?? null };
  const rect = fit ? svgRenderRect(fit, viewport, navigation) : null;
  const current = useRef({ navigation, viewport, fit, box, regions, onNavigate });
  useEffect(() => {
    current.current = {
      navigation: { zoom, pan, regionId: regionId ?? null },
      viewport,
      fit,
      box,
      regions,
      onNavigate,
    };
  }, [zoom, pan, regionId, viewport, fit, box, regions, onNavigate]);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      setViewport((previous) =>
        previous.width === next.width && previous.height === next.height ? previous : next,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!fit) return;
    const key = [...box, viewport.width, viewport.height].join(':');
    if (layout.current?.key === key) return;
    const previous = layout.current;
    layout.current = { key, scale: fit.scale };
    const requested = regionId === undefined ? regions?.default_region_id : regionId;
    const focus = regions?.regions.find((item) => item.id === requested);
    const nextZoom = clampSvgZoom(zoom, fit);
    const ratio = previous ? (fit.scale / previous.scale) * (nextZoom / zoom) : 1;
    const next = focus
      ? focusSvgRegion(box, focus.bounds, viewport, focus.id, padding)
      : {
          zoom: nextZoom,
          pan: { x: pan.x * ratio, y: pan.y * ratio },
          regionId: null,
        };
    current.current.navigation = next;
    onNavigate(next);
  }, [fit, box, viewport, regionId, regions, zoom, pan, onNavigate, padding]);

  const publish = useCallback((next: SvgNavigation) => {
    current.current.navigation = next;
    current.current.onNavigate(next);
  }, []);
  const zoomBy = useCallback(
    (factor: number, anchor?: { x: number; y: number }) => {
      const state = current.current;
      if (!state.fit) return;
      publish(
        zoomSvgAt(
          state.navigation,
          state.navigation.zoom * factor,
          anchor ?? { x: state.viewport.width / 2, y: state.viewport.height / 2 },
          state.viewport,
          state.fit,
        ),
      );
    },
    [publish],
  );
  const focusRegion = useCallback(
    (id: string | null) => {
      const state = current.current;
      const region = state.regions?.regions.find((item) => item.id === id);
      if (region)
        publish(
          focusSvgRegion(
            state.box,
            region.bounds,
            state.viewport,
            region.id,
            state.viewport.width <= 500 ? 16 : 24,
          ),
        );
      else publish({ zoom: 1, pan: { x: 0, y: 0 }, regionId: null });
    },
    [publish],
  );
  useImperativeHandle(ref, () => ({
    zoomBy: (factor) => zoomBy(factor),
    fit: () => focusRegion(null),
    focusRegion,
    panBy: (offset) => {
      const state = current.current;
      publish({
        ...state.navigation,
        pan: { x: state.navigation.pan.x + offset.x, y: state.navigation.pan.y + offset.y },
        regionId: null,
      });
    },
    focusReference: (reference) => {
      const region = current.current.regions?.regions
        .filter((item) => item.references.includes(reference))
        .sort(
          (first, second) =>
            first.bounds[2] * first.bounds[3] - second.bounds[2] * second.bounds[3],
        )[0];
      if (region) focusRegion(region.id);
    },
  }));
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !current.current.fit) return;
      event.preventDefault();
      const delta =
        event.deltaY *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      if (event.shiftKey) {
        const state = current.current;
        publish({
          ...state.navigation,
          pan: { x: state.navigation.pan.x - delta, y: state.navigation.pan.y },
          regionId: null,
        });
      } else {
        const bounds = element.getBoundingClientRect();
        zoomBy(Math.exp(Math.max(-0.7, Math.min(0.7, -delta * 0.002))), {
          x: event.clientX - bounds.left,
          y: event.clientY - bounds.top,
        });
      }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [publish, zoomBy]);
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (
      !fit ||
      (event.button !== 0 && event.button !== 1) ||
      (event.pointerType === 'touch' && zoom <= 1)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      pan: { ...current.current.navigation.pan },
    };
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    publish({
      ...current.current.navigation,
      pan: { x: start.pan.x + event.clientX - start.x, y: start.pan.y + event.clientY - start.y },
      regionId: null,
    });
  }
  return (
    <div
      ref={surface}
      className="dv-svg-surface"
      tabIndex={0}
      role="region"
      aria-label="Native SVG drawing"
      data-render-width={rect?.width}
      data-render-height={rect?.height}
      data-svg-zoom={zoom}
      data-focus-region={
        regionId ?? (zoom !== 1 || pan.x !== 0 || pan.y !== 0 ? 'custom' : 'overview')
      }
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Exact verified native SVG bytes remain isolated in a Blob image at actual rendering dimensions. */}
      <img
        ref={image}
        className="dv-native-svg"
        src={url}
        alt={alt}
        draggable={false}
        style={
          rect
            ? {
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                visibility: 'visible',
              }
            : { visibility: 'hidden' }
        }
        onLoad={(event) =>
          setNatural({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          })
        }
        onError={onError}
      />
    </div>
  );
});
