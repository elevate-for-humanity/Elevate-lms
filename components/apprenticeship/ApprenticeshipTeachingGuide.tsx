import { getRegisteredProgramStandard } from '@/lib/apprenticeship/registered-program-contract';
import { buildTeachingBlocks, isApprenticeshipTeachingGuide, suggestedTeachingWeeks, supplementalTeachingBlocks } from '@/lib/apprenticeship/teaching-delivery-guide';

type Props = { programSlug: string; audience: 'instructor' | 'host-shop'; assignedApprenticeship?: boolean };

/** Assigned-course guidance only; never changes courses, assignments, pacing, grades or learner records. */
export default function ApprenticeshipTeachingGuide({programSlug,audience,assignedApprenticeship=false}: Props) {
 if (!assignedApprenticeship && !isApprenticeshipTeachingGuide(programSlug)) return null;
 const host=audience==='host-shop';
 const standard=getRegisteredProgramStandard(programSlug)?.standard ?? null;
 const blocks=buildTeachingBlocks(standard);
 const weeks=suggestedTeachingWeeks(blocks);
 const supplemental=supplementalTeachingBlocks(programSlug);
 return <section aria-label={host?'Host Shop teaching guide':'Instructor teaching guide'} className="mt-6 space-y-4 rounded-2xl border border-brand-blue-200 bg-white p-5">
  <div>
   <p className="text-xs font-bold uppercase tracking-wide text-brand-blue-800">Teaching resources</p>
   <h2 className="mt-1 text-2xl font-black text-slate-950">{host?'Host Shop: demonstrate, coach and document':'Instructor: plan, teach and assess'}</h2>
   <p className="mt-2 leading-6 text-slate-700">Suggested teaching support for the assigned occupation. Use the signed standard and approved individual training plan for actual dates, instruction hours, grading, supervision and completion. This guide does not change a learner’s assigned release weeks, grades, hours or requirements.</p>
  </div>
  <ol className="list-decimal space-y-2 pl-5 text-slate-800">
   {(host?[
    'Confirm the assigned apprentice, qualified mentor, approved placement, safe workstation and current theory topic before practice.',
    'Demonstrate the assigned technique and supervise practice within scope. Stop unsafe work and give specific corrective feedback.',
    'Record the actual date, service or training subject, observation and feedback. Verify only actual eligible OJL time.',
    'Review weekly progress, missing instruction, wage progression and next practice goals with Elevate. The sponsor controls formal competency approval.',
   ]:[
    'Open the assigned syllabus, lesson and matching workbook. Identify the measurable objective and prerequisite safety checks.',
    'Review prior work, teach and demonstrate the concept, coach guided practice, then assign independent workbook work or an existing assessment.',
    'Review the submitted work against the specific evidence criteria. Give feedback and a make-up opportunity; use the current approved assessment threshold.',
    'Record verified instruction time and assessment results separately from workplace practice. Do not award hours solely for a video or quiz.',
   ]).map(step=><li key={step}>{step}</li>)}
  </ol>
  {standard && blocks.length>0 ? <>
   <p className="rounded-xl bg-blue-50 p-3 text-sm text-slate-800">Registered {standard.occupationTitle} outline ({standard.rapidsCode}): {standard.relatedInstructionHours} RTI hours. The following subject allocations come from the signed-source registry; activities and the example pacing are supplementary instructor planning suggestions.</p>
   {blocks.map(block=><article key={block.subject} className="rounded-xl border border-slate-200 p-4">
    <h3 className="font-black">{block.subject} <span className="text-sm font-medium text-slate-600">· {block.hours} RTI hours in outline</span></h3>
    <p className="mt-2 text-sm"><strong>{host?'Mentor demonstration and practice':'Instructor preparation and teaching'}:</strong> {host?block.host:block.instructor}</p>
    <p className="mt-2 text-sm"><strong>{host?'Coordinate with assigned theory instructor':'Suggested assignment'}:</strong> {block.assignment}</p>
    <p className="mt-2 text-sm"><strong>{host?'Observation checklist':'Evidence and feedback criteria'}:</strong> {block.evidence}</p>
   </article>)}
   {!host && <details className="rounded-xl border p-4"><summary className="cursor-pointer font-bold">Example flexible 10-hour RTI study weeks (not an assigned schedule)</summary>
   <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">{weeks.map(week=><li key={week.week}>{week.subjects.map(part=>part.subject+' ('+part.hours+'h)').join('; ')}</li>)}</ol>
   <p className="mt-3 text-sm text-slate-600">Use actual authorized dates and satisfy any applicable annual instruction minimums; do not credit example hours or restrict existing course access.</p></details>}
  </> : <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">Use the actual published lesson list and assigned schedule below. The complete signed subject-hours outline for this occupation has not been verified in this guide. Ask the coordinator for the approved lesson-specific teaching plan before changing required hours or checkoffs.</p>}
  {!blocks.length && supplemental.map(block=><article key={block.subject} className="rounded-xl border border-slate-200 p-4">
    <h3 className="font-black">{block.subject} <span className="text-xs font-medium text-slate-600">· supplemental</span></h3>
    <p className="mt-2 text-sm"><strong>{host?'Supervised coaching':'Teaching'}:</strong> {host?block.host:block.instructor}</p>
    <p className="mt-2 text-sm"><strong>{host?'Coordinate theory task':'Suggested assignment'}:</strong> {block.assignment}</p>
    <p className="mt-2 text-sm"><strong>Evidence:</strong> {block.evidence}</p>
   </article>)}
  <p className="text-xs text-slate-600">Safety and actual supervised competency evidence are mandatory where required by the approved program. Suggested assignments are teaching aids, not new gradebook requirements. Never reset prior progress or infer licensure from practice.</p>
 </section>;
}
