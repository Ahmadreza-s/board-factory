'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CircuitBoard,
  Cpu,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { EngineeringDesign, Net1 } from './engine-contracts.generated';
import { functionalGroups, functionalNetSegments } from './viewport-geometry';
import { cn } from './ui/cn';

const icons = {
  controller: Cpu,
  power: Zap,
  analog: SlidersHorizontal,
  interfaces: Radio,
  outputs: ArrowUpRight,
  debug: ShieldCheck,
  mechanical: CircuitBoard,
};

export function FunctionalModel({
  design,
  reference,
  net,
  onSelectReference,
  zoom,
  pan,
}: {
  design: EngineeringDesign;
  reference: string;
  net: Net1 | undefined;
  onSelectReference: (reference: string) => void;
  zoom: number;
  pan: { x: number; y: number };
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const id = useId();
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [anchors, setAnchors] = useState<Record<string, { x: number; y: number }>>({});
  const groups = functionalGroups(design);
  const groupKey = groups
    .map((group) => group.id + ':' + group.parts.map((part) => part.reference).join(','))
    .join('|');
  useEffect(() => {
    const root = sheet.current;
    if (!root) return;
    const measure = () => {
      const next: Record<string, { x: number; y: number }> = {};
      for (const card of root.querySelectorAll<HTMLElement>('[data-functional-group]'))
        next[card.dataset.functionalGroup!] = {
          x: card.offsetLeft + card.offsetWidth / 2,
          y: card.offsetTop + card.offsetHeight / 2,
        };
      setAnchors((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const card of root.querySelectorAll<HTMLElement>('[data-functional-group]'))
      observer.observe(card);
    return () => observer.disconnect();
  }, [groupKey]);
  const links = net ? functionalNetSegments(net, groups) : [];
  return (
    <div
      className="dv-model-scroll"
      tabIndex={0}
      role="region"
      aria-label="Functional model canvas"
    >
      <div
        className="dv-model-sheet"
        ref={sheet}
        style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}
        role="group"
        aria-label="Shared functional design model"
      >
        <div className="dv-model-intro">
          <span>SHARED DESIGN MODEL</span>
          <h3>System architecture</h3>
          <p>
            {groups.filter((group) => group.id !== 'mechanical').length} functional groups ·{' '}
            {design.parts.length} components · {design.nets.length} nets
          </p>
        </div>
        <svg className="dv-model-connections" aria-hidden="true">
          {links.map((link) => {
            const start = anchors[link.from],
              end = anchors[link.to];
            return start && end ? (
              <line
                key={link.from + link.to}
                className="dv-model-net"
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
              />
            ) : null;
          })}
        </svg>
        <div className="dv-functional-grid">
          {groups
            .filter((group) => group.id !== 'mechanical')
            .map((group) => {
              const Icon = icons[group.id as keyof typeof icons] ?? CircuitBoard;
              const connected = net?.terminals.some((terminal) =>
                group.parts.some((part) => part.reference === terminal.reference),
              );
              const expanded = expandedGroups.includes(group.id);
              const primary = group.parts.slice(0, 2);
              const selected = group.parts.find(
                (part) => part.reference === reference && !primary.includes(part),
              );
              const shown = expanded ? group.parts : selected ? [...primary, selected] : primary;
              return (
                <section
                  key={group.id}
                  data-functional-group={group.id}
                  className={cn('dv-function-card', 'dv-function-' + group.id, {
                    'is-connected': connected,
                  })}
                  aria-label={group.title}
                >
                  <header>
                    <span className="dv-function-icon">
                      <Icon size={18} />
                    </span>
                    <div>
                      <h4>{group.title}</h4>
                      <p>{group.detail}</p>
                    </div>
                    <span className="dv-function-count">{group.parts.length}</span>
                  </header>
                  <div className="dv-function-parts" id={id + '-' + group.id}>
                    {shown.map((part) => (
                      <div
                        key={part.reference}
                        className={cn('dv-function-part', {
                          'is-selected': reference === part.reference,
                        })}
                      >
                        <button
                          type="button"
                          aria-label={'Inspect ' + part.reference}
                          aria-pressed={reference === part.reference}
                          onClick={() => onSelectReference(part.reference)}
                        >
                          {part.reference}
                        </button>
                        <span>
                          <strong>{part.value}</strong>
                          <small>
                            {part.manufacturer_part_number || part.footprint.split(':').at(-1)}
                          </small>
                        </span>
                      </div>
                    ))}
                  </div>
                  {group.id === 'controller' && (
                    <div className="dv-controller-facts">
                      <span>{design.firmware.clock_hz / 1_000_000} MHz</span>
                      <span>{design.firmware.flash_bytes / 1024} KB flash</span>
                      <span>{design.firmware.ram_bytes / 1024} KB RAM</span>
                    </div>
                  )}
                  {(group.parts.length > shown.length || expanded) && (
                    <button
                      type="button"
                      className="dv-function-expand"
                      aria-expanded={expanded}
                      aria-controls={id + '-' + group.id}
                      onClick={() =>
                        setExpandedGroups((previous) =>
                          expanded
                            ? previous.filter((item) => item !== group.id)
                            : [...previous, group.id],
                        )
                      }
                    >
                      {expanded ? 'Show fewer parts' : `Show all ${group.parts.length} parts`}
                    </button>
                  )}
                </section>
              );
            })}
        </div>
        <div className="dv-model-summary">
          <span>
            {design.geometry.width_mm} × {design.geometry.height_mm} mm
          </span>
          <span>{design.geometry.copper_layers.length} copper layers</span>
          <span>{design.geometry.mounting_holes.length} mounting holes</span>
          <span>
            {design.parts.length} parts · {design.nets.length} nets
          </span>
          <strong>Functional view · no routed copper</strong>
        </div>
      </div>
    </div>
  );
}
