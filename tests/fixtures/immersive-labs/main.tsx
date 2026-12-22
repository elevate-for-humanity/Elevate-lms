import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ScenarioSimulator from '@/components/lms/ScenarioSimulator';
import BusinessRetailWorkbookLab from '@/components/lms/BusinessRetailWorkbookLab';
import BookkeepingPayrollWorkbookLab from '@/components/lms/BookkeepingPayrollWorkbookLab';
import BeautyPracticeActivity from '@/components/lms/BeautyPracticeActivity';
import BusinessWorkbookSimulator from '@/components/lms/BusinessWorkbookSimulator';
import { BUSINESS_OPERATIONS_SIMULATION } from '@/lib/lms/simulations/business-simulation';
import { BOOKKEEPING_MONTH_END_SIMULATION } from '@/lib/lms/simulations/bookkeeping-simulation';
import { SCENARIO_SIMULATIONS } from '@/lib/lms/simulations';
import { BEAUTY_PRACTICE_TARGETS, beautyWorkbookPractice } from '@/lib/lms/beauty-workbook-practice';
import { businessWorkbookPractice } from '@/lib/lms/business-workbook-practice';
import { scenarioEnvironment, environmentTitles } from '@/lib/lms/immersive-lab.mjs';
import 'fixture-styles';

const domainScenarios: Record<string, string> = {
  'scenario-cosmetology': 'cosmetology-salon-client-lab',
  'scenario-barber': 'barbering-client-lab',
  'scenario-esthetics': 'esthetician-treatment-room-lab',
  'scenario-nail': 'nail-station-lab',
  'scenario-financial': 'financial-household-money-lab',
  'scenario-hipaa': 'hipaa-privacy-scenario-lab',
  'scenario-osha': 'osha-hazard-inspection-lab',
  'scenario-welding': 'welding-weld-booth-lab',
  'scenario-ai': 'ai-engineering-workflow-lab',
};
const beautyCases: Record<string, { slug: string; section: number; targetPosition: number[] }> = {
  'beauty-barber': { slug: 'prestige-elevation-barbering', section: 3, targetPosition: [1.25, 0.2, 0.3] },
  'beauty-cosmetology': { slug: 'prestige-elevation-cosmetology', section: 12, targetPosition: [0, 1.05, 0.1] },
  'beauty-esthetics': { slug: 'prestige-elevation-esthetics', section: 1, targetPosition: [1.5, -0.3, 0.5] },
  'beauty-nail': { slug: 'prestige-elevation-nail-technology', section: 1, targetPosition: [1.15, 0.12, 0.2] },
};

// Only a loopback fixture. Real source components record workpapers into React
// state, never an account or DB. Metadata below belongs exclusively to this
// fixture: it lets browser checks follow the exact independently authored case.
function Fixture() {
  const [receipt, setReceipt] = useState('');
  const lab = new URLSearchParams(location.search).get('lab') ?? '';
  const onRecord = async (record: string) => { setReceipt(record); return true; };
  const config = domainScenarios[lab] ? SCENARIO_SIMULATIONS[domainScenarios[lab]]
    : lab === 'business' ? BUSINESS_OPERATIONS_SIMULATION : BOOKKEEPING_MONTH_END_SIMULATION;
  const beautyCase = beautyCases[lab];
  const beauty = beautyCase ? beautyWorkbookPractice(beautyCase.slug, beautyCase.section) : null;
  const transfer = lab === 'accounting-transfer'
    ? businessWorkbookPractice('intuit-bookkeeping-guided-practice', 3) : null;
  const environment = scenarioEnvironment(config.simId);
  const metadata = beauty && beautyCase
    ? { kind: 'beauty', lab: beauty, targetLabel: BEAUTY_PRACTICE_TARGETS[beauty.variant].find(target => target.id === beauty.targetId)!.label,
      wrongLabel: BEAUTY_PRACTICE_TARGETS[beauty.variant].find(target => target.id !== beauty.targetId)!.label,
      targetPosition: beautyCase.targetPosition }
    : transfer ? { kind: 'transfer', task: transfer, expected: transfer.expected(transfer.requiredUnits) }
      : { kind: 'scenario', config, environmentTitle: environment ? environmentTitles[environment] : null };
  return <main className="mx-auto min-w-0 max-w-5xl p-2 sm:p-6">
    {beauty ? <BeautyPracticeActivity lab={beauty} readOnly={false} onRecord={onRecord}/>
      : transfer ? <BusinessWorkbookSimulator workbookSlug="intuit-bookkeeping-guided-practice" sectionNumber={3} readOnly={false} onRecord={onRecord}/>
        : lab === 'retail' || lab === 'business-workbook'
          ? <BusinessRetailWorkbookLab sectionNumber={lab === 'retail' ? 13 : 15} readOnly={false} onRecord={onRecord}/>
          : lab === 'payroll'
            ? <BookkeepingPayrollWorkbookLab readOnly={false} onRecord={onRecord}/>
            : <ScenarioSimulator courseId="synthetic-course" lessonId="synthetic-lesson" interaction={{
              id:'synthetic-simulation',type:'simulation',title:config.title,position:'end',completed:false,attempts:0,data:config,
            }}/>}
    <pre data-testid="fixture-record" className="whitespace-pre-wrap break-words">{receipt}</pre>
    <script type="application/json" data-testid="fixture-metadata">{JSON.stringify(metadata)}</script>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
