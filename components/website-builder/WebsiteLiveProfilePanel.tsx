'use client';

import { Building2, Check, CircleDashed, PencilLine, Sparkles } from 'lucide-react';
import type { WebsiteInterviewAnswers } from '@/lib/website-builder/interview';
import { getWebsiteProfileFields, websiteAnswerLabel } from '@/lib/website-builder/chat-profile';

type Props = {
  answers: WebsiteInterviewAnswers;
  answeredCount: number;
  questionCount: number;
  onTaglineChange: (tagline: string) => void;
};

/**
 * The live site profile that fills in beside the PARIS chat interview.
 * Every value shown comes straight from the shared interview answers — the
 * same record the guided form collects and the generator consumes.
 */
export function WebsiteLiveProfilePanel({ answers, answeredCount, questionCount, onTaglineChange }: Props) {
  const fields = getWebsiteProfileFields(answers);
  const businessName = (answers.businessName || '').trim();
  const ownerType = websiteAnswerLabel('siteOwnerType', answers.siteOwnerType);
  const siteFormat = websiteAnswerLabel('siteFormat', answers.siteFormat);
  const progress = questionCount > 0 ? Math.round((answeredCount / questionCount) * 100) : 0;

  return (
    <aside className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_24px_70px_rgba(15,23,42,0.08)]" aria-label="Your site profile">
      <div className="bg-slate-950 px-6 py-5 text-white">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.22em] text-red-300">
            <Sparkles className="h-4 w-4" /> Site profile
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            Filling in live
          </span>
        </div>
        <div className="mt-4 flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white">
            <Building2 className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-black leading-tight">
              {businessName || 'Your business name lands here'}
            </h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ownerType ? <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-200">{ownerType}</span> : null}
              {siteFormat ? <span className="rounded-full bg-brand-red-600 px-2.5 py-1 text-[11px] font-bold text-white">{siteFormat}</span> : null}
              {!ownerType && !siteFormat ? <span className="text-xs text-slate-400">Your site type appears as you answer</span> : null}
            </div>
          </div>
        </div>
        <label className="mt-5 block">
          <span className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">
            <PencilLine className="h-3.5 w-3.5" /> Tagline — drafted by PARIS, yours to change
          </span>
          <input
            type="text"
            value={answers.tagline || ''}
            onChange={(event) => onTaglineChange(event.target.value)}
            placeholder="PARIS drafts this from your answers…"
            maxLength={140}
            className="mt-2 w-full rounded-xl border border-white/15 bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white outline-none placeholder:text-slate-500 focus:border-red-300 focus:bg-white/15"
          />
        </label>
      </div>

      <dl className="divide-y divide-slate-100 px-6">
        {fields.map((field) => (
          <div key={field.key} className="flex items-start gap-3 py-3">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${field.value ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}>
              {field.value ? <Check className="h-3 w-3" /> : <CircleDashed className="h-3 w-3" />}
            </span>
            <div className="min-w-0">
              <dt className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-400">{field.label}</dt>
              <dd className={`mt-0.5 text-sm leading-5 ${field.value ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>
                {field.value ? (field.value.length > 140 ? `${field.value.slice(0, 140)}…` : field.value) : 'Waiting on your answer'}
              </dd>
            </div>
          </div>
        ))}
      </dl>

      <div className="border-t border-slate-100 px-6 py-4">
        <div className="flex items-center justify-between text-xs font-bold text-slate-500">
          <span>{answeredCount} of {questionCount} details captured</span>
          <span>{progress}%</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-red-600 transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>
      </div>
    </aside>
  );
}
