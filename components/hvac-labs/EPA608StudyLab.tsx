'use client';

import { useState, type ReactNode } from 'react';
import EPA608Overview from '@/components/hvac-diagrams/EPA608Overview';
import EPA608PTChart from '@/components/hvac-diagrams/EPA608PTChart';
import OzoneDepletion from '@/components/hvac-diagrams/OzoneDepletion';
import RefrigerantTypesDiagram from '@/components/hvac-diagrams/RefrigerantTypesDiagram';
import ThreeRsDiagram from '@/components/hvac-diagrams/ThreeRsDiagram';
import TypeIRecoveryDiagram from '@/components/hvac-diagrams/TypeIRecoveryDiagram';
import TypeIILeakRepairDiagram from '@/components/hvac-diagrams/TypeIILeakRepairDiagram';
import TypeIIIChillerDiagram from '@/components/hvac-diagrams/TypeIIIChillerDiagram';
import ComponentIDLab from '@/components/hvac-labs/ComponentIDLab';
import CondenserDiagram from '@/components/hvac-labs/CondenserDiagram';
import GaugeReadingLab from '@/components/hvac-labs/GaugeReadingLab';
import EPA608PracticeExam from '@/components/hvac-labs/EPA608PracticeExam';
import { EPA608_QUESTIONS, EPA608_SECTIONS } from '@/lib/courses/hvac-epa608-prep';

/**
 * EPA 608 study lab: the interactive diagrams, hands-on labs, and the
 * practice exam that were built for this course but never mounted anywhere.
 * The practice exam's question bank lives in lib/courses/hvac-epa608-prep;
 * the exam component takes it as props (its section defs use `label`, the
 * bank uses `title`, so both are supplied).
 */
const examSections = EPA608_SECTIONS.map((s) => ({
  id: s.id,
  label: s.title,
  title: s.title,
  description: s.description,
  passingScore: s.passingScore,
  questionCount: s.questionCount,
}));

type StudyTab = {
  id: string;
  label: string;
  group: 'Study diagrams' | 'Hands-on labs' | 'Practice exam';
  render: () => ReactNode;
};

const TABS: StudyTab[] = [
  { id: 'overview', label: 'EPA 608 Overview', group: 'Study diagrams', render: () => <EPA608Overview /> },
  { id: 'refrigerants', label: 'Refrigerant Types', group: 'Study diagrams', render: () => <RefrigerantTypesDiagram /> },
  { id: 'three-rs', label: 'The Three Rs', group: 'Study diagrams', render: () => <ThreeRsDiagram /> },
  { id: 'ozone', label: 'Ozone Depletion', group: 'Study diagrams', render: () => <OzoneDepletion /> },
  { id: 'type1', label: 'Type I Recovery', group: 'Study diagrams', render: () => <TypeIRecoveryDiagram /> },
  { id: 'type2', label: 'Type II Leak Repair', group: 'Study diagrams', render: () => <TypeIILeakRepairDiagram /> },
  { id: 'type3', label: 'Type III Chillers', group: 'Study diagrams', render: () => <TypeIIIChillerDiagram /> },
  { id: 'pt-chart', label: 'P/T Chart Drill', group: 'Hands-on labs', render: () => <EPA608PTChart /> },
  { id: 'component-id', label: 'Component ID Lab', group: 'Hands-on labs', render: () => <ComponentIDLab /> },
  { id: 'condenser', label: 'Condenser Lab', group: 'Hands-on labs', render: () => <CondenserDiagram /> },
  { id: 'gauges', label: 'Gauge Reading Lab', group: 'Hands-on labs', render: () => <GaugeReadingLab /> },
  {
    id: 'practice-exam',
    label: 'Practice Exam',
    group: 'Practice exam',
    render: () => <EPA608PracticeExam questions={EPA608_QUESTIONS} sections={examSections} />,
  },
];

const GROUPS: StudyTab['group'][] = ['Study diagrams', 'Hands-on labs', 'Practice exam'];

export default function EPA608StudyLab() {
  const [active, setActive] = useState<string>('overview');
  const activeTab = TABS.find((t) => t.id === active) ?? TABS[0];

  return (
    <div>
      <div className="space-y-4">
        {GROUPS.map((group) => (
          <div key={group}>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">{group}</p>
            <div className="flex flex-wrap gap-2" role="tablist" aria-label={group}>
              {TABS.filter((t) => t.group === group).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={active === tab.id}
                  onClick={() => setActive(tab.id)}
                  className={`min-h-11 rounded-xl px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                    active === tab.id
                      ? 'bg-blue-800 text-white'
                      : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6" role="tabpanel" aria-label={activeTab.label}>
        {activeTab.render()}
      </div>
    </div>
  );
}
