'use client';

import { useId, useState } from 'react';
import { SectionEditor } from './DigitalWorkbook';
import { workbookVisualAssignments } from '@/lib/lms/workbook-visuals';
import type { Workbook, WorkbookSection, WorkbookResponse } from '@/lib/lms/digital-workbooks';

export default function LessonWorkbook({
  workbook,
  section,
  response,
  additionalChapters = [],
  requestedSection,
  accountId,
  readOnly,
  pdfUrl,
  requiredForCompletion = true,
}: {
  workbook: Workbook;
  section: WorkbookSection;
  response?: WorkbookResponse;
  additionalChapters?: Array<{ section: WorkbookSection; response?: WorkbookResponse }>;
  requestedSection?: string;
  accountId: string;
  readOnly: boolean;
  pdfUrl?: string | null;
  requiredForCompletion?: boolean;
}) {
  const chooserId = useId();
  const [activeChapter, setActiveChapter] = useState(() =>
    additionalChapters.find(chapter => chapter.section.id === requestedSection)?.section.id ?? section.id,
  );
  const [reviewed, setReviewed] = useState(response?.reviewed === true);
  const chapters = [{ section, response }, ...additionalChapters];
  const visuals = workbookVisualAssignments(workbook.slug, chapters.map((chapter) => chapter.section));
  return (
    <section
      id="lesson-workbook"
      aria-label={requiredForCompletion ? 'Required lesson workbook' : 'Lesson workbook'}
      className="rounded-2xl border border-teal-300 bg-white p-4 sm:p-6"
    >
      <h2 className="text-2xl font-bold">Workbook · work alongside this lesson</h2>
      <p className="my-3 leading-relaxed">
        Study the lesson, complete the matching practice below, save your answers, and review your
        chapter before marking the lesson complete.
      </p>
      <p role="status" className="my-3 font-semibold">
        {readOnly
          ? 'Read-only workbook · saving is disabled'
          : reviewed && requiredForCompletion
            ? 'Chapter review saved. You can finish the lesson assessment below.'
            : requiredForCompletion
              ? 'This chapter’s saved activities and review are required for lesson completion.'
              : 'Write and save your practice here. Lesson assessments and course completion are recorded separately.'}
      </p>
      {additionalChapters.length > 0 && (
        <div className="mb-4">
          <label htmlFor={chooserId} className="mb-2 block font-semibold">Workbook chapter</label>
          <select
            id={chooserId}
            value={activeChapter}
            onChange={(event) => setActiveChapter(event.target.value)}
            className="w-full rounded-lg border border-slate-400 p-3"
          >
            {chapters.map(({ section: chapter }) => (
              <option key={chapter.id} value={chapter.id}>{chapter.section_number}. {chapter.title}</option>
            ))}
          </select>
        </div>
      )}
      {chapters.map(({ section: chapter, response: saved }) => (
        <SectionEditor
          embedded
          key={`${accountId}:${chapter.id}`}
          section={chapter}
          initial={saved}
          hidden={chapter.id !== activeChapter}
          readOnly={readOnly}
          accountId={accountId}
          workbookSlug={workbook.slug}
          pdfUrl={pdfUrl}
          sectionPicker={null}
          showTimeclock={false}
          visual={visuals[chapter.id]}
          onReviewSaved={chapter.id === section.id ? (_, value) => setReviewed(value) : undefined}
        />
      ))}
    </section>
  );
}
