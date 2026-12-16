'use client';

import type { ReactNode } from 'react';
import { Activity, ArrowLeft, Download, FileText, Network, PenTool } from 'lucide-react';
import { cn } from './ui/cn';

export const projectTabs = [
  'Design',
  'Requirements',
  'Agent plan',
  'Execution',
  'Deliverables',
] as const;
export type ProjectTab = (typeof projectTabs)[number];
export type ProjectStatusTone = '' | 'blue' | 'green' | 'amber' | 'red';
const icons = {
  Design: PenTool,
  Requirements: FileText,
  'Agent plan': Network,
  Execution: Activity,
  Deliverables: Download,
};

export function ProjectFrame({
  title,
  version,
  statusLabel,
  statusTone = '',
  selectedTab,
  onTabChange,
  onBack,
  revisionLabel = 'Saved revision',
  profileLabel,
  className,
  children,
}: {
  title: string;
  version: number;
  statusLabel: string;
  statusTone?: ProjectStatusTone;
  selectedTab: ProjectTab;
  onTabChange: (tab: ProjectTab) => void;
  onBack: () => void;
  revisionLabel?: string;
  profileLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn('project-workspace', selectedTab === 'Design' && 'is-design', className)}
      data-testid="project-frame"
    >
      <header className="project-heading">
        <div className="project-heading-title">
          <button className="breadcrumb" onClick={onBack}>
            <ArrowLeft size={14} />
            All projects
          </button>
          <h1 dir="auto">{title}</h1>
          <div className="project-identifiers">
            <span>Brief v{version}</span>
            <span>{revisionLabel}</span>
          </div>
        </div>
        <div className="project-heading-state">
          <span className={cn('status-badge', statusTone)}>{statusLabel}</span>
          {profileLabel && <span className="small muted">{profileLabel}</span>}
        </div>
      </header>
      <nav className="workspace-nav" aria-label="Project steps" data-testid="project-workflow">
        {projectTabs.map((tab) => {
          const Icon = icons[tab];
          return (
            <button
              key={tab}
              className={cn(selectedTab === tab && 'active')}
              aria-current={selectedTab === tab ? 'page' : undefined}
              onClick={() => onTabChange(tab)}
            >
              <Icon size={16} />
              {tab}
            </button>
          );
        })}
      </nav>
      <div
        className="project-frame-content"
        data-testid="project-content"
        data-project-tab={selectedTab}
      >
        {children}
      </div>
    </div>
  );
}
