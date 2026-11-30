'use client';

import { createClient } from '@/lib/supabase/client';

import React from 'react';

import { useState } from 'react';
import { FileText, Download, Eye, Plus, Trash2 } from 'lucide-react';

interface ResumeData {
  personal_info: {
    full_name: string;
    email: string;
    phone: string;
    location: string;
  };
  summary: string;
  work_experience: Array<{
    title: string;
    company: string;
    location: string;
    start_date: string;
    end_date: string;
    current: boolean;
    description: string;
  }>;
  education: Array<{
    degree: string;
    school: string;
    graduation_date: string;
  }>;
  skills: string[];
  certifications: Array<{
    name: string;
    issuer: string;
    date: string;
  }>;
}

interface ResumeBuilderProps {
  initialData?: Partial<ResumeData>;
  onSave: (data: ResumeData) => Promise<void>;
}

type WorkExperience = ResumeData['work_experience'][number];

export function ResumeBuilder({ initialData, onSave }: ResumeBuilderProps) {
  const [resumeData, setResumeData] = useState<ResumeData>({
    personal_info: initialData?.personal_info || {
      full_name: '',
      email: '',
      phone: '',
      location: '',
    },
    summary: initialData?.summary || '',
    work_experience: initialData?.work_experience || [],
    education: initialData?.education || [],
    skills: initialData?.skills || [],
    certifications: initialData?.certifications || [],
  });

  const [isReady, setIsReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [skillDraft, setSkillDraft] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const downloadPdf = async () => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const left = 44;
    const pageWidth = doc.internal.pageSize.getWidth() - 88;
    let y = 54;
    const write = (text: string, heading = false) => {
      if (!text.trim()) return;
      doc.setFont('helvetica', heading ? 'bold' : 'normal');
      doc.setFontSize(heading ? 12 : 10);
      for (const line of doc.splitTextToSize(text, pageWidth) as string[]) {
        if (y > 738) {
          doc.addPage();
          y = 54;
        }
        doc.text(line, left, y);
        y += heading ? 18 : 15;
      }
      y += 5;
    };
    write(resumeData.personal_info.full_name || 'Resume', true);
    write(
      [
        resumeData.personal_info.email,
        resumeData.personal_info.phone,
        resumeData.personal_info.location,
      ]
        .filter(Boolean)
        .join(' | '),
    );
    write('PROFESSIONAL SUMMARY', true);
    write(resumeData.summary);
    write('WORK EXPERIENCE', true);
    resumeData.work_experience.forEach((exp) => {
      write([exp.title, exp.company, exp.location].filter(Boolean).join(' | '), true);
      write(`${exp.start_date} - ${exp.current ? 'Present' : exp.end_date}`);
      write(exp.description);
    });
    write('EDUCATION', true);
    resumeData.education.forEach((e) =>
      write([e.degree, e.school, e.graduation_date].filter(Boolean).join(' | ')),
    );
    write('SKILLS', true);
    write(resumeData.skills.join(', '));
    write('CERTIFICATIONS', true);
    resumeData.certifications.forEach((cert) =>
      write([cert.name, cert.issuer, cert.date].filter(Boolean).join(' | ')),
    );
    const filename = (resumeData.personal_info.full_name || 'resume').replace(
      /[^a-z0-9_-]+/gi,
      '-',
    );
    doc.save(`${filename}-resume.pdf`);
  };

  // SSR controls stay disabled until React owns the fields and the initial
  // draft read has settled. Otherwise an early edit can miss hydration or be
  // replaced by a slower saved-draft response before the learner saves.
  React.useEffect(() => {
    let cancelled = false;
    setIsReady(false);
    setLoadError('');
    const loadResume = async () => {
      try {
        if (!initialData) {
          const supabase = createClient();
          const { data: { user }, error: authError } = await supabase.auth.getUser();
          if (authError) throw authError;
          if (!user) throw new Error('Sign in again to load your saved resume.');
          const { data, error } = await supabase
            .from('resumes')
            .select('resume_data')
            .eq('user_id', user.id)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw error;
          if (cancelled) return;
          if (data?.resume_data) setResumeData(data.resume_data);
        }
        if (!cancelled) setIsReady(true);
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Your saved resume could not be loaded. Please retry.');
      }
    };
    void loadResume();
    return () => { cancelled = true; };
  }, [initialData, loadAttempt]);

  const handleSave = async () => {
    if (!isReady || isSaving) return;
    setIsSaving(true);
    setSaveError('');
    try {
      await onSave(resumeData);
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : 'Your résumé could not be saved. Please try again.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const addWorkExperience = () => {
    setResumeData({
      ...resumeData,
      work_experience: [
        ...resumeData.work_experience,
        {
          title: '',
          company: '',
          location: '',
          start_date: '',
          end_date: '',
          current: false,
          description: '',
        },
      ],
    });
  };

  const removeWorkExperience = (index: number) => {
    setResumeData((current) => ({
      ...current,
      work_experience: current.work_experience.filter((_, i) => i !== index),
    }));
  };

  const updateWorkExperience = (index: number, changes: Partial<WorkExperience>) => {
    setResumeData((current) => ({
      ...current,
      work_experience: current.work_experience.map((experience, currentIndex) =>
        currentIndex === index ? { ...experience, ...changes } : experience,
      ),
    }));
  };

  return (
    <div className="space-y-6">
      {!isReady && !loadError ? <p role="status">Loading your saved resume…</p> : null}
      {loadError ? (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">
          <p>{loadError}</p>
          <button type="button" className="font-semibold underline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry loading resume</button>
        </div>
      ) : null}
      <fieldset aria-label="Resume editor" aria-busy={!isReady} disabled={!isReady} className="min-w-0 space-y-6">
      {/* Header */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <FileText className="w-6 h-6 text-brand-orange-400" />
          Resume Builder
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setIsPreviewOpen((value) => !value)}
            className="px-4 py-2 bg-slate-700 text-white rounded-lg font-medium hover:bg-slate-600 transition-colors flex items-center gap-2"
          >
            <Eye className="w-4 h-4" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => void downloadPdf()}
            className="px-4 py-2 bg-brand-blue-600 text-white rounded-lg font-medium hover:bg-brand-blue-700 transition-colors flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Download PDF
          </button>
        </div>
      </div>

      {isPreviewOpen && (
        <section
          aria-label="Resume preview"
          className="rounded-lg border bg-white p-6 text-slate-900 space-y-3"
        >
          <h3 className="text-2xl font-bold">
            {resumeData.personal_info.full_name || 'Your Name'}
          </h3>
          <p>
            {[
              resumeData.personal_info.email,
              resumeData.personal_info.phone,
              resumeData.personal_info.location,
            ]
              .filter(Boolean)
              .join(' | ')}
          </p>
          <h4 className="font-bold">Professional Summary</h4>
          <p className="whitespace-pre-wrap">{resumeData.summary}</p>
          <h4 className="font-bold">Experience</h4>
          {resumeData.work_experience.map((exp, i) => (
            <div key={i}>
              <strong>
                {exp.title} — {exp.company}
              </strong>
              <p>
                {exp.start_date}–{exp.current ? 'Present' : exp.end_date}
              </p>
              <p className="whitespace-pre-wrap">{exp.description}</p>
            </div>
          ))}
          <h4 className="font-bold">Education</h4>
          {resumeData.education.map((ed, i) => (
            <p key={i}>
              {ed.degree} — {ed.school} ({ed.graduation_date})
            </p>
          ))}
          <h4 className="font-bold">Skills</h4>
          <p>{resumeData.skills.join(', ')}</p>
          <h4 className="font-bold">Certifications</h4>
          {resumeData.certifications.map((cert, i) => (
            <p key={i}>
              {cert.name} — {cert.issuer} ({cert.date})
            </p>
          ))}
        </section>
      )}

      {/* Personal Information */}
      <div className="bg-white rounded-lg p-6">
        <h3 className="text-lg font-semibold text-slate-900 mb-4">Personal Information</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input
            type="text"
            placeholder="Full Name"
            value={resumeData.personal_info.full_name}
            onChange={(e) =>
              setResumeData({
                ...resumeData,
                personal_info: { ...resumeData.personal_info, full_name: e.target.value },
              })
            }
            className="bg-slate-900 text-white rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
          />
          <input
            type="email"
            placeholder="Email"
            value={resumeData.personal_info.email}
            onChange={(e) =>
              setResumeData({
                ...resumeData,
                personal_info: { ...resumeData.personal_info, email: e.target.value },
              })
            }
            className="bg-slate-900 text-white rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
          />
          <input
            type="tel"
            placeholder="Phone"
            value={resumeData.personal_info.phone}
            onChange={(e) =>
              setResumeData({
                ...resumeData,
                personal_info: { ...resumeData.personal_info, phone: e.target.value },
              })
            }
            className="bg-slate-900 text-white rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
          />
          <input
            type="text"
            placeholder="Location"
            value={resumeData.personal_info.location}
            onChange={(e) =>
              setResumeData({
                ...resumeData,
                personal_info: { ...resumeData.personal_info, location: e.target.value },
              })
            }
            className="bg-slate-900 text-white rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
          />
        </div>
      </div>

      {/* Professional Summary */}
      <div className="bg-white rounded-lg p-6">
        <h3 className="text-lg font-semibold text-slate-900 mb-4">Professional Summary</h3>
        <textarea
          placeholder="Write a brief summary of your professional background and career goals..."
          value={resumeData.summary}
          onChange={(
            e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
          ) => setResumeData({ ...resumeData, summary: e.target.value })}
          className="w-full bg-slate-900 text-white rounded-lg p-3 min-h-[120px] focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
        />
      </div>

      {/* Work Experience */}
      <div className="bg-white rounded-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-900">Work Experience</h3>
          <button
            onClick={addWorkExperience}
            className="px-4 py-2 bg-brand-orange-500 text-white rounded-lg font-medium hover:bg-brand-orange-600 transition-colors flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add Experience
          </button>
        </div>

        <div className="space-y-4">
          {resumeData.work_experience.map((exp, index) => (
            <div key={index} className="bg-white rounded-lg p-4">
              <div className="flex items-start justify-between mb-4">
                <h4 className="text-slate-900 font-semibold">Experience {index + 1}</h4>
                <button
                  onClick={() => removeWorkExperience(index)}
                  className="text-brand-red-400 hover:text-brand-red-300"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Job Title"
                  value={exp.title}
                  onChange={(
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >,
                  ) => updateWorkExperience(index, { title: e.target.value })}
                  className="bg-slate-800 text-white rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
                />
                <input
                  type="text"
                  placeholder="Company"
                  value={exp.company}
                  onChange={(
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >,
                  ) => updateWorkExperience(index, { company: e.target.value })}
                  className="bg-slate-800 text-white rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
                />
                <input
                  type="text"
                  placeholder="Location"
                  value={exp.location}
                  onChange={(
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >,
                  ) => updateWorkExperience(index, { location: e.target.value })}
                  className="bg-slate-800 text-white rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
                />
                <div className="flex gap-2">
                  <input
                    type="month"
                    placeholder="Start Date"
                    value={exp.start_date}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      updateWorkExperience(index, { start_date: e.target.value })
                    }
                    className="flex-1 bg-slate-800 text-white rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
                  />
                  <input
                    type="month"
                    placeholder="End Date"
                    value={exp.end_date}
                    disabled={exp.current}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      updateWorkExperience(index, { end_date: e.target.value })
                    }
                    className="flex-1 bg-slate-800 text-white rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-brand-orange-500 disabled:opacity-50"
                  />
                </div>
                <label className="flex items-center gap-2 text-white col-span-2">
                  <input
                    type="checkbox"
                    checked={exp.current}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      updateWorkExperience(index, {
                        current: e.target.checked,
                        ...(e.target.checked ? { end_date: '' } : {}),
                      })
                    }
                    className="rounded"
                  />
                  I currently work here
                </label>
                <textarea
                  placeholder="Describe your responsibilities and achievements..."
                  value={exp.description}
                  onChange={(
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >,
                  ) => updateWorkExperience(index, { description: e.target.value })}
                  className="col-span-2 bg-slate-800 text-white rounded-lg p-2 min-h-[80px] focus:outline-none focus:ring-2 focus:ring-brand-orange-500"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <section
        className="space-y-4 rounded-lg bg-white p-6"
        aria-labelledby="resume-training-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="resume-training-heading" className="text-lg font-semibold text-slate-900">
            Education and training
          </h3>
          <button
            type="button"
            className="min-h-12 rounded-lg border border-slate-300 px-4 py-2 font-semibold"
            onClick={() =>
              setResumeData((current) => ({
                ...current,
                education: [...current.education, { degree: '', school: '', graduation_date: '' }],
              }))
            }
          >
            Add training
          </button>
        </div>
        {resumeData.education.map((entry, index) => (
          <fieldset key={index} className="space-y-3 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-semibold">Training {index + 1}</legend>
            <label className="block space-y-1">
              <span>Program or qualification</span>
              <input
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.degree}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    education: current.education.map((item, i) =>
                      i === index ? { ...item, degree: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span>School or training provider</span>
              <input
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.school}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    education: current.education.map((item, i) =>
                      i === index ? { ...item, school: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span>Training completion date</span>
              <input
                type="month"
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.graduation_date}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    education: current.education.map((item, i) =>
                      i === index ? { ...item, graduation_date: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <button
              type="button"
              className="min-h-12 font-semibold text-red-800 underline"
              onClick={() =>
                setResumeData((current) => ({
                  ...current,
                  education: current.education.filter((_, i) => i !== index),
                }))
              }
            >
              Remove training {index + 1}
            </button>
          </fieldset>
        ))}
      </section>

      <section
        className="space-y-4 rounded-lg bg-white p-6"
        aria-labelledby="resume-skills-heading"
      >
        <h3 id="resume-skills-heading" className="text-lg font-semibold text-slate-900">
          Skills
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 space-y-1">
            <span>Skill to add</span>
            <input
              className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
              value={skillDraft}
              onChange={(event) => setSkillDraft(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={!skillDraft.trim()}
            className="min-h-12 rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-50"
            onClick={() => {
              const skill = skillDraft.trim();
              if (skill)
                setResumeData((current) => ({
                  ...current,
                  skills: current.skills.includes(skill)
                    ? current.skills
                    : [...current.skills, skill],
                }));
              setSkillDraft('');
            }}
          >
            Add skill
          </button>
        </div>
        <ul className="flex flex-wrap gap-3">
          {resumeData.skills.map((skill, index) => (
            <li key={index} className="flex items-center gap-3 rounded-lg bg-slate-100 px-3 py-1">
              <span>{skill}</span>
              <button
                type="button"
                aria-label={`Remove skill ${skill}`}
                className="min-h-12 px-2 font-semibold text-red-800"
                onClick={() =>
                  setResumeData((current) => ({
                    ...current,
                    skills: current.skills.filter((_, i) => i !== index),
                  }))
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="space-y-4 rounded-lg bg-white p-6"
        aria-labelledby="resume-credentials-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="resume-credentials-heading" className="text-lg font-semibold text-slate-900">
            Licenses and credentials
          </h3>
          <button
            type="button"
            className="min-h-12 rounded-lg border border-slate-300 px-4 py-2 font-semibold"
            onClick={() =>
              setResumeData((current) => ({
                ...current,
                certifications: [...current.certifications, { name: '', issuer: '', date: '' }],
              }))
            }
          >
            Add credential
          </button>
        </div>
        <p className="leading-7 text-slate-700">
          Include credentials you have earned. Your official credential verification records remain
          separate from your résumé.
        </p>
        {resumeData.certifications.map((entry, index) => (
          <fieldset key={index} className="space-y-3 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 font-semibold">Credential {index + 1}</legend>
            <label className="block space-y-1">
              <span>Credential name</span>
              <input
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.name}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    certifications: current.certifications.map((item, i) =>
                      i === index ? { ...item, name: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span>Issued by</span>
              <input
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.issuer}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    certifications: current.certifications.map((item, i) =>
                      i === index ? { ...item, issuer: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span>Date earned</span>
              <input
                type="date"
                className="min-h-12 w-full rounded-lg border border-slate-300 p-3"
                value={entry.date}
                onChange={(event) =>
                  setResumeData((current) => ({
                    ...current,
                    certifications: current.certifications.map((item, i) =>
                      i === index ? { ...item, date: event.target.value } : item,
                    ),
                  }))
                }
              />
            </label>
            <button
              type="button"
              className="min-h-12 font-semibold text-red-800 underline"
              onClick={() =>
                setResumeData((current) => ({
                  ...current,
                  certifications: current.certifications.filter((_, i) => i !== index),
                }))
              }
            >
              Remove credential {index + 1}
            </button>
          </fieldset>
        ))}
      </section>

      {saveError ? (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">
          {saveError}
        </p>
      ) : null}
      {/* Save Button */}
      <div className="flex justify-start pb-40">
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="px-6 py-3 bg-brand-orange-500 text-white rounded-lg font-semibold hover:bg-brand-orange-600 disabled:opacity-50 transition-colors"
        >
          {isSaving ? 'Saving...' : 'Save Resume'}
        </button>
      </div>
      </fieldset>
    </div>
  );
}
