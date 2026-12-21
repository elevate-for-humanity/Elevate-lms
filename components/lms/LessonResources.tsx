import { FileText } from 'lucide-react';
import { learningHref } from '@/lib/lms/learning-links';
import LinkedLearningText from './LinkedLearningText';

export default function LessonResources({ resources }: { resources: unknown }) {
  if (!Array.isArray(resources)) return null;
  const seen = new Set<string>();
  const items = resources.filter((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || item.type === 'workbook_instruction') return false;
    const key = JSON.stringify([item.title, item.url ?? item.href, item.content, item.description]);
    if (seen.has(key)) return false;
    seen.add(key);
    return [item.title, item.url, item.href, item.content, item.description].some(value => typeof value === 'string' && value.trim());
  });
  if (!items.length) return null;
  return (
    <section aria-label="Lesson resources">
      <h2 className="mb-4 flex items-center gap-2 text-xl font-bold text-slate-900">
        <FileText className="h-5 w-5" aria-hidden="true" /> Lesson Resources
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        {items.map((item, index) => {
          const href = learningHref(item.url) ?? learningHref(item.href);
          const title = String(item.title ?? `Resource ${index + 1}`);
          const content = <>
            {item.description && <p className="mt-2 text-sm text-slate-600"><LinkedLearningText text={String(item.description)} /></p>}
            {item.content && <div className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700"><LinkedLearningText text={String(item.content)} /></div>}
          </>;
          return href ? (
            <article key={index} className="rounded-xl border border-slate-200 bg-white p-4">
              <a href={href} {...(/^https?:/i.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                className="inline-flex min-h-12 items-center font-semibold text-blue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                Open {title}
              </a>
              {content}
            </article>
          ) : (
            <details key={index} className="rounded-xl border border-slate-200 bg-white p-4">
              <summary className="min-h-12 cursor-pointer font-semibold text-slate-900">{title}</summary>
              {content}
              {(item.url || item.href) && <p role="status" className="mt-2 text-sm text-amber-900">This resource link is unavailable. Contact your instructor for the correct destination.</p>}
            </details>
          );
        })}
      </div>
    </section>
  );
}
