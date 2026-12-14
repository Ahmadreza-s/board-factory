import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/geist/index.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Board Factory — AI Electronics Lab',
  description:
    'Turn a supported electronics brief into a reviewed, revision-bound board design and engineering deliverables.',
  icons: { icon: '/assets/mark.svg' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#08111f' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  );
}
