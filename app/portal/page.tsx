import { redirect } from 'next/navigation';
import { readProjects } from '@/lib/portal/project-view';
import { currentActor } from '@/lib/portal/server';
import PortalApp from '@/components/portal/PortalApp';
import { canAccessPortalPreview } from '@/lib/portal/access';
import { notFound } from 'next/navigation';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Client portal | Senior By Design', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  const actor = await currentActor();
  if (!actor) redirect('/account/login');
  if (!canAccessPortalPreview(actor)) notFound();
  const section = (await params).path?.[0];
  if (section && section !== 'overview') return <PortalApp />;
  return <PortalApp initial={await readProjects(actor, true)} />;
}
