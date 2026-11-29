import type { BoardStudyDocument, StudyPart, StudyPin, StudySection } from './board-study';
export interface DrawPin extends StudyPin {
  x: number;
  y: number;
  innerX: number;
  innerY: number;
  labelX: number;
  labelY: number;
  anchor: 'start' | 'end';
  numberX: number;
  numberY: number;
}
export interface DrawPart {
  part: StudyPart;
  x: number;
  y: number;
  width: number;
  height: number;
  pins: DrawPin[];
}
export interface DrawSection {
  section: StudySection;
  x: number;
  y: number;
  width: number;
  height: number;
  parts: DrawPart[];
}
export interface StudyLayout {
  width: number;
  height: number;
  sections: DrawSection[];
}
function placePart(part: StudyPart, x: number, y: number, compact: boolean): DrawPart {
  const width = compact ? 190 : 380;
  const multi = part.pins.length > 3,
    height = compact
      ? 106
      : multi
        ? Math.max(
            230,
            (part.type === 'U' ? Math.ceil(part.pins.length / 2) : part.pins.length) * 28 + 92,
          )
        : 182;
  const pins: DrawPin[] = part.pins.map((p, i) => {
    if (multi) {
      const left = part.type === 'U' && i < Math.ceil(part.pins.length / 2);
      const row = part.type === 'U' ? (left ? i : part.pins.length - 1 - i) : i;
      const py = y + 68 + row * 28;
      return {
        ...p,
        x: x + (left ? 50 : 330),
        y: py,
        innerX: x + (left ? 120 : 260),
        innerY: py,
        labelX: x + (left ? 44 : 336),
        labelY: py - 6,
        anchor: left ? 'end' : 'start',
        numberX: x + (left ? 110 : 270),
        numberY: py - 6,
      };
    }
    if (part.pins.length === 3) {
      const left = i === 0,
        py = y + (i === 1 ? 106 : i === 2 ? 58 : 82);
      return {
        ...p,
        x: x + (left ? 80 : 286),
        y: py,
        innerX: x + (left ? 166 : 214),
        innerY: py,
        labelX: x + (left ? 74 : 292),
        labelY: py - 6,
        anchor: left ? 'end' : 'start',
        numberX: x + (left ? 137 : 246),
        numberY: py - 6,
      };
    }
    const left = i === 0,
      py = y + 80;
    return {
      ...p,
      x: x + (left ? 88 : 292),
      y: py,
      innerX: x + (left ? 164 : 216),
      innerY: py,
      labelX: x + (left ? 82 : 298),
      labelY: py - 7,
      anchor: left ? 'end' : 'start',
      numberX: x + (left ? 130 : 250),
      numberY: py - 7,
    };
  });
  return { part, x, y, width, height, pins };
}
export function layoutStudy(study: BoardStudyDocument): StudyLayout {
  const sections: DrawSection[] = [],
    compact = study.basis === 'concept';
  let y = 20;
  for (const section of study.sections) {
    const parts = section.refs
        .map((ref) => study.parts.find((p) => p.ref === ref)!)
        .filter(Boolean),
      drawn: DrawPart[] = [];
    const columns = compact ? 4 : 2;
    let rowY = y + 72;
    for (let row = 0; row < parts.length; row += columns) {
      const group = parts
        .slice(row, row + columns)
        .map((part, i) => placePart(part, 40 + i * (compact ? 195 : 400), rowY, compact));
      drawn.push(...group);
      rowY += Math.max(...group.map((part) => part.height)) + 12;
    }
    const height = rowY - y + 10;
    sections.push({ section, x: 20, y, width: 820, height, parts: drawn });
    y += height + 24;
  }
  return { width: 860, height: Math.max(200, y), sections };
}
