import type { Metadata } from 'next';
import { PerformanceDashboard } from '@/components/PerformanceDashboard';
import { PageHeader } from '@/components/ui';
import { requireRole } from '@/lib/auth/current-user';

export const metadata: Metadata = { title: 'لوحة المتابعة' };

export default async function SupervisorDashboard() {
  // Each page checks access itself; the scope always comes from the signed-in user.
  const user = await requireRole('supervisor');
  return (
    <>
      <PageHeader title="لوحة متابعة المشرف" subtitle="طلاب مجموعاتك فقط" />
      <PerformanceDashboard scope={{ kind: 'supervisor', supervisorId: user.id }} />
    </>
  );
}
