import type {
  EngineeringDesign,
  Geometry,
  Net1,
  Part,
  Placement,
} from './engine-contracts.generated';

export const VIEWPORT_PADDING_MM = 5;

export function displayDesignTitle(title: string) {
  return title.replace(
    /\b(\d+) analog channel\(s\)/g,
    (_, count: string) => `${count} analog ${Number(count) === 1 ? 'channel' : 'channels'}`,
  );
}

export function modelPoint(
  point: { x_mm: number; y_mm: number },
  geometry: Pick<Geometry, 'height_mm'>,
) {
  return {
    x: point.x_mm + VIEWPORT_PADDING_MM,
    y: geometry.height_mm - point.y_mm + VIEWPORT_PADDING_MM,
  };
}

export function connectedReferences(net: Pick<Net1, 'terminals'>) {
  return [...new Set(net.terminals.map((terminal) => terminal.reference))];
}

export function modelNetSegments(
  net: Pick<Net1, 'terminals'>,
  placements: Placement[],
  geometry: Pick<Geometry, 'height_mm'>,
) {
  const references = connectedReferences(net);
  const points = references.flatMap((reference) => {
    const placement = placements.find((item) => item.reference === reference);
    return placement ? [{ reference, ...modelPoint(placement, geometry) }] : [];
  });
  return points.slice(1).map((point) => ({ from: points[0], to: point }));
}

export function partConnections(design: Pick<EngineeringDesign, 'nets'>, reference: string) {
  return design.nets.filter((net) =>
    net.terminals.some((terminal) => terminal.reference === reference),
  );
}

export function clampZoom(value: number) {
  return Math.round(Math.max(0.5, Math.min(6, value)) * 100) / 100;
}

export type SvgBox = [number, number, number, number];
export type SvgViewport = { width: number; height: number };
export type SvgNavigation = {
  zoom: number;
  pan: { x: number; y: number };
  regionId: string | null;
};

export function fitSvgSheet(viewBox: SvgBox, viewport: SvgViewport, padding = 24) {
  const scale = Math.min(
    Math.max(1, viewport.width - padding * 2) / viewBox[2],
    Math.max(1, viewport.height - padding * 2) / viewBox[3],
  );
  return { width: viewBox[2] * scale, height: viewBox[3] * scale, scale };
}

export function clampSvgZoom(zoom: number, fit: { width: number; height: number }) {
  const maximum = Math.min(32, 12288 / fit.width, 12288 / fit.height);
  return Math.max(0.25, Math.min(maximum, Number.isFinite(zoom) ? zoom : 1));
}

export function svgRenderRect(
  fit: { width: number; height: number },
  viewport: SvgViewport,
  navigation: Pick<SvgNavigation, 'zoom' | 'pan'>,
) {
  const width = fit.width * navigation.zoom,
    height = fit.height * navigation.zoom;
  return {
    x: (viewport.width - width) / 2 + navigation.pan.x,
    y: (viewport.height - height) / 2 + navigation.pan.y,
    width,
    height,
  };
}

export function zoomSvgAt(
  navigation: SvgNavigation,
  requestedZoom: number,
  anchor: { x: number; y: number },
  viewport: SvgViewport,
  fit: { width: number; height: number },
): SvgNavigation {
  const zoom = clampSvgZoom(requestedZoom, fit);
  const ratio = zoom / navigation.zoom;
  return {
    zoom,
    pan: {
      x: (anchor.x - viewport.width / 2) * (1 - ratio) + navigation.pan.x * ratio,
      y: (anchor.y - viewport.height / 2) * (1 - ratio) + navigation.pan.y * ratio,
    },
    regionId: null,
  };
}

export function focusSvgRegion(
  viewBox: SvgBox,
  bounds: SvgBox,
  viewport: SvgViewport,
  regionId: string,
  padding = 24,
): SvgNavigation {
  const fit = fitSvgSheet(viewBox, viewport, padding);
  const zoom = clampSvgZoom(
    Math.min(
      Math.max(1, viewport.width - padding * 2) / (bounds[2] * fit.scale),
      Math.max(1, viewport.height - padding * 2) / (bounds[3] * fit.scale),
    ),
    fit,
  );
  return {
    zoom,
    pan: {
      x: (viewBox[2] / 2 - (bounds[0] + bounds[2] / 2 - viewBox[0])) * fit.scale * zoom,
      y: (viewBox[3] / 2 - (bounds[1] + bounds[3] / 2 - viewBox[1])) * fit.scale * zoom,
    },
    regionId,
  };
}

export function fitPerspectiveDistance(radius: number, verticalFovDegrees: number, aspect: number) {
  const verticalHalfFov = (verticalFovDegrees * Math.PI) / 360;
  const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * aspect);
  return (radius * 1.12) / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov));
}

export function isCurrentModel(
  design: Pick<EngineeringDesign, 'revision'> | null,
  run: { design_revision: string } | null,
) {
  return Boolean(design && run && design.revision === run.design_revision);
}

export type FunctionalGroup = {
  id: string;
  title: string;
  detail: string;
  parts: Part[];
};

export function functionalGroups(design: {
  parts: Part[];
  firmware: Pick<EngineeringDesign['firmware'], 'mcu_reference'>;
}): FunctionalGroup[] {
  const definitions = [
    ['controller', 'Controller', 'MCU and assigned GPIO'],
    ['power', 'Power & decoupling', 'Supply, regulation and bypass'],
    ['analog', 'Sensor inputs', 'Sensor interfaces and RC filters'],
    ['interfaces', 'Communication', 'UART, I²C and pull-ups'],
    ['outputs', 'Control & indication', 'Logic output and status'],
    ['debug', 'Startup & debug', 'SWD, reset and boot configuration'],
    ['mechanical', 'Board mounting', 'Mechanical features from the shared model'],
    ['support', 'Support parts', 'Other modelled components'],
  ];
  const groups = definitions.map(([id, title, detail]) => ({
    id,
    title,
    detail,
    parts: [] as Part[],
  }));
  for (const part of design.parts) {
    const nets = part.pins.map((pin) => pin.net ?? '');
    const id =
      part.reference === design.firmware.mcu_reference
        ? 'controller'
        : part.reference.startsWith('H') || part.pins.length === 0
          ? 'mechanical'
          : nets.some((net) => /^(ADC|SENSOR)\d+$/.test(net))
            ? 'analog'
            : nets.some((net) => /^(UART_|I2C_)/.test(net))
              ? 'interfaces'
              : nets.some((net) => /^(CONTROL|LED)/.test(net))
                ? 'outputs'
                : nets.some((net) => /^(SWDIO|SWCLK|NRST|BOOT0)$/.test(net))
                  ? 'debug'
                  : nets.every((net) => ['3V3', '5V', 'GND'].includes(net))
                    ? 'power'
                    : 'support';
    groups.find((group) => group.id === id)!.parts.push(part);
  }
  return groups.filter((group) => group.parts.length);
}

export function functionalNetSegments(net: Pick<Net1, 'terminals'>, groups: FunctionalGroup[]) {
  const ids = [
    ...new Set(
      connectedReferences(net).flatMap((reference) => {
        const group = groups.find((item) =>
          item.parts.some((part) => part.reference === reference),
        );
        return group ? [group.id] : [];
      }),
    ),
  ];
  return ids.slice(1).map((id) => ({ from: ids[0], to: id }));
}
