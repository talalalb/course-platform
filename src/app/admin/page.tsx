import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/current-user';
import { PerformanceDashboard } from '@/components/PerformanceDashboard';
import { PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'لوحة المتابعة' };

export default async function AdminDashboard() {
  // Each page checks access itself: a layout's redirect does not stop the page from rendering.
  await requireRole('admin');
  return (
    <>
      <PageHeader title="لوحة متابعة الإدارة" subtitle="أداء جميع الطلاب والمجموعات والمشرفين" />
      <PerformanceDashboard scope={{ kind: 'all' }} />
    </>
  );
}
