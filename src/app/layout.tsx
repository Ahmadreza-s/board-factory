import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/geist/index.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Board Factory — Electronics Studio',
  description:
    'Turn a supported electronics brief into a reviewed, revision-bound board design and engineering deliverables.',
  icons: { icon: (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/assets/mark.svg' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f5f7fa' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  );
}
