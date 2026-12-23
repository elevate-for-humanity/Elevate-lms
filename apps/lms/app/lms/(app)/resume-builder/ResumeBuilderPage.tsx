'use client';

import { useState, type ComponentProps } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ResumeUploads } from '@/components/career/ResumeUploads';
import { ResumeBuilder } from '@/components/career/ResumeBuilder';
import { ParisCareerGuide } from '@/components/career/ParisCareerGuide';
import { createClient } from '@/lib/supabase/client';

export function ResumeBuilderPage({
  initialData,
  readOnly = false,
}: {
  readOnly?: boolean;
  initialData?: ComponentProps<typeof ResumeBuilder>['initialData'];
}) {
  const [message, setMessage] = useState('');
  const router = useRouter();
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-black uppercase tracking-widest text-blue-700">
          Career services
        </p>
        <h1 className="mt-2 text-3xl font-black text-slate-950">Build your professional resume</h1>
        <p className="mt-2 text-slate-700">
          Your resume is saved to your authenticated learner account.
        </p>
      </div>
      {message ? (
        <p role="status" className="rounded-xl bg-emerald-50 p-3 font-bold text-emerald-900">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-4">
        <Link href="/lms/career" className="font-bold underline">
          See jobs matching my skills
        </Link>
        <Link href="/lms/dashboard" className="font-bold underline">
          Back to dashboard
        </Link>
      </div>
      <ParisCareerGuide current="resume" />
      {!readOnly && <ResumeUploads />}
      {readOnly ? <p role="status">Read-only learner support preview. This saved resume belongs to the selected learner. Uploading and saving are disabled.</p> : null}
      <fieldset disabled={readOnly}>
      <ResumeBuilder
        initialData={initialData}
        onSave={async (resumeData) => {
          if (readOnly) throw new Error('Saving is disabled in support preview.');
          setMessage('');
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) {
            throw new Error('Sign in again to save your resume.');
          }
          const { data: existing, error: readError } = await supabase
            .from('resumes')
            .select('id')
            .eq('user_id', user.id)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (readError) {
            throw readError;
          }
          const payload = {
            user_id: user.id,
            resume_data: resumeData,
            updated_at: new Date().toISOString(),
          };
          const write = existing
            ? supabase
                .from('resumes')
                .update(payload)
                .eq('id', existing.id)
                .eq('user_id', user.id)
            : supabase.from('resumes').insert(payload);
          const { data: saved, error } = await write.select('id,user_id').maybeSingle();
          if (error) throw error;
          if (!saved?.id || saved.user_id !== user.id || (existing && saved.id !== existing.id)) {
            throw new Error('Your resume save could not be confirmed. Your draft is still here; please retry.');
          }
          setMessage('Resume saved. Your skills and credentials will inform your career feed.');
          router.refresh();
        }}
      />
      </fieldset>
    </div>
  );
}
