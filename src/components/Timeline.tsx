import { Badge, FileName } from '@/components/ui';
import { formatBytes, formatDateTime } from '@/lib/format';
import type { AttemptView, EventView } from '@/lib/submissions';

type Item = { at: Date; attempt?: AttemptView; event?: EventView };

// Gender-neutral wording ("تم ...") so it reads correctly for every staff member.
const EVENT_TEXT: Record<EventView['kind'], string> = {
  feedback: 'ملاحظة للطالب',
  internal: 'ملاحظة داخلية',
  passed: 'تم وضع الاجتياز ✓',
  unpassed: 'تم إلغاء الاجتياز',
  closed: 'تم إغلاق المشاركة 🔒',
  opened: 'تم فتح المشاركة 🔓',
};

function AttemptCard({ attempt, isLatest, showImagesInline }: { attempt: AttemptView; isLatest: boolean; showImagesInline: boolean }) {
  const images = attempt.files.filter((f) => f.mimeType.startsWith('image/'));
  const others = attempt.files.filter((f) => !f.mimeType.startsWith('image/'));
  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm ${isLatest ? 'border-brand-600 ring-1 ring-brand-100' : 'border-gray-200'}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-gray-900">المحاولة {attempt.number}</span>
          {isLatest ? <Badge tone="blue">الأحدث</Badge> : null}
          {attempt.isLate ? <Badge tone="amber">بعد الموعد</Badge> : null}
        </div>
        <span className="text-xs text-gray-500">{formatDateTime(attempt.submittedAt)}</span>
      </div>
      {attempt.note ? <p className="mb-3 whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{attempt.note}</p> : null}
      {others.length > 0 ? (
        <ul className="mb-3 space-y-2">
          {others.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm">
              <span className="truncate">
                <FileName name={f.originalName} mimeType={f.mimeType} />
              </span>
              <span className="flex items-center gap-2">
                <span className="ltr text-xs text-gray-400">{formatBytes(f.sizeBytes)}</span>
                <a className="btn btn-secondary btn-sm" href={`/files/s/${f.id}`} target="_blank" rel="noopener">
                  فتح
                </a>
                <a className="btn btn-secondary btn-sm" href={`/files/s/${f.id}?download=1`}>
                  تنزيل
                </a>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {images.length > 0 ? (
        showImagesInline ? (
          <div className="space-y-3">
            {images.map((f) => (
              <figure key={f.id} className="overflow-hidden rounded-lg border border-gray-200">
                <a href={`/files/s/${f.id}`} target="_blank" rel="noopener" title="فتح بالحجم الكامل">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/files/s/${f.id}`} alt={f.originalName} className="block h-auto w-full bg-gray-50" loading="lazy" />
                </a>
                <figcaption className="flex items-center justify-between gap-2 bg-gray-50 px-3 py-1.5 text-xs text-gray-500">
                  <span className="truncate">
                    <FileName name={f.originalName} />
                  </span>
                  <a className="link" href={`/files/s/${f.id}?download=1`}>
                    تنزيل
                  </a>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {images.map((f) => (
              <a key={f.id} href={`/files/s/${f.id}`} target="_blank" rel="noopener" className="block overflow-hidden rounded-lg border border-gray-200">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/files/s/${f.id}`} alt={f.originalName} className="block h-28 w-full bg-gray-50 object-cover" loading="lazy" />
              </a>
            ))}
          </div>
        )
      ) : null}
    </div>
  );
}

function EventCard({ event, audience, attemptNumber }: { event: EventView; audience: 'staff' | 'student'; attemptNumber?: number }) {
  const author = event.authorName ?? (audience === 'student' ? 'المشرف' : '—');
  if (event.kind === 'feedback' || event.kind === 'internal') {
    const internal = event.kind === 'internal';
    return (
      <div className={`me-6 rounded-xl border p-4 text-sm ${internal ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-gray-800">
            {author}{' '}
            {audience === 'staff' ? (
              internal ? <Badge tone="amber">داخلية — لا يراها الطالب</Badge> : <Badge tone="green">يراها الطالب</Badge>
            ) : (
              <span className="font-normal text-gray-500">— ملاحظات المشرف</span>
            )}
          </span>
          <span className="text-xs text-gray-500">
            {attemptNumber ? `على المحاولة ${attemptNumber} · ` : ''}
            {formatDateTime(event.createdAt)}
          </span>
        </div>
        <p className="whitespace-pre-wrap leading-7 text-gray-800">{event.body}</p>
      </div>
    );
  }
  const tone = event.kind === 'passed' ? 'text-emerald-700' : event.kind === 'closed' ? 'text-red-700' : 'text-gray-600';
  return (
    <div className={`flex flex-wrap items-center justify-center gap-2 text-xs ${tone}`}>
      <span className="font-semibold">
        {EVENT_TEXT[event.kind]} — {author}
      </span>
      <span className="text-gray-400">{formatDateTime(event.createdAt)}</span>
    </div>
  );
}

/** Attempts and staff notes in the order they happened, so the progress of the work is visible. */
export function Timeline({
  attempts,
  events,
  audience,
}: {
  attempts: AttemptView[];
  events: EventView[];
  audience: 'staff' | 'student';
}) {
  const items: Item[] = [
    ...attempts.map((a) => ({ at: a.submittedAt, attempt: a })),
    ...events.map((e) => ({ at: e.createdAt, event: e })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime());
  const latestId = attempts.at(-1)?.id;
  const numberOf = new Map(attempts.map((a) => [a.id, a.number]));
  if (items.length === 0) return <p className="text-sm text-gray-500">لا توجد محاولات بعد.</p>;
  return (
    <ol className="space-y-4">
      {items.map((item) => (
        <li key={item.attempt?.id ?? item.event?.id}>
          {item.attempt ? (
            // Older attempts show thumbnails (click to enlarge) so the latest one stays close to the review actions.
            <AttemptCard attempt={item.attempt} isLatest={item.attempt.id === latestId} showImagesInline={item.attempt.id === latestId} />
          ) : item.event ? (
            <EventCard event={item.event} audience={audience} attemptNumber={item.event.attemptId ? numberOf.get(item.event.attemptId) : undefined} />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
