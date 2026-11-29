import type { Metadata } from 'next';
import Studio from '@/components/Studio';
import { paths, sectionFromPath } from '@/lib/navigation';
export const dynamicParams = false;
export function generateStaticParams() {
  return Object.values(paths)
    .filter((p) => p !== '/')
    .map((path) => ({ section: path.slice(1, -1) }));
}
export async function generateMetadata({
  params,
}: {
  params: Promise<{ section: string }>;
}): Promise<Metadata> {
  const { section } = await params;
  const title = section
    .split('-')
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
  return { title: title + ' — Board Factory' };
}
export default async function LabPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return <Studio initialSection={sectionFromPath('/' + section + '/')} />;
}
