import { sitePath } from '@/lib/site-path';
import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/geist/index.css';

import '@/lib/labs/circuit-lab.css';
import '@/lib/labs/power-lab.css';
import './globals.css';
import '@/components/workbench.css';
import '@/components/board-evidence.css';
import '@/components/circuit-editor.css';
export const metadata: Metadata = {
  title: 'Board Factory — Electronics Workbench',
  description:
    'An interactive engineering workbench for catalog analysis, 3D PCB placement, circuit simulation and prototype fabrication.',
  icons: { icon: sitePath('/assets/mark.svg?v=board-factory') },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0c1013' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  );
}
