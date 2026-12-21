import type { HoursBreakdown } from '@/lib/programs/program-schema';

export default function DieselTrainingPlan({ hours }: { hours: HoursBreakdown }) {
  if ('modules' in hours) return null;

  const blocks = [
    { label: 'Online instruction', hours: hours.onlineInstruction },
    { label: 'Supervised hands-on training', hours: hours.handsOnLab },
    { label: 'Exam preparation', hours: hours.examPrep },
    { label: 'Career preparation and placement support', hours: hours.careerPlacement },
  ];
  const total = blocks.reduce((sum, block) => sum + block.hours, 0);

  return (
    <section
      id="diesel-training-hours"
      aria-labelledby="diesel-training-hours-heading"
      className="px-4 py-12"
    >
      <div className="mx-auto max-w-6xl">
        <h2 id="diesel-training-hours-heading" className="text-2xl font-black text-slate-950">
          Your {total}-hour training plan
        </h2>
        <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {blocks.map((block) => (
            <div key={block.label} className="rounded-xl border border-slate-200 bg-white p-5">
              <dt className="text-sm font-semibold leading-6 text-slate-700">{block.label}</dt>
              <dd className="mt-2 text-2xl font-black text-slate-950">{block.hours} hours</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 max-w-4xl text-base leading-7 text-slate-700">
          Each learner completes {hours.handsOnLab} hours of supervised, in-person diesel practice
          with documented attendance and skills assessments. Coursework and exam preparation do
          not replace these practical hours. The training location, qualified supervisor,
          equipment and schedule are confirmed before practical training begins.
        </p>
      </div>
    </section>
  );
}
