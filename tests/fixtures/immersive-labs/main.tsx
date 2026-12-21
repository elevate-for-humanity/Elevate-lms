import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ScenarioSimulator from '@/components/lms/ScenarioSimulator';
import BusinessRetailWorkbookLab from '@/components/lms/BusinessRetailWorkbookLab';
import BookkeepingPayrollWorkbookLab from '@/components/lms/BookkeepingPayrollWorkbookLab';
import { BUSINESS_OPERATIONS_SIMULATION } from '@/lib/lms/simulations/business-simulation';
import { BOOKKEEPING_MONTH_END_SIMULATION } from '@/lib/lms/simulations/bookkeeping-simulation';
import 'fixture-styles';

// Only a loopback fixture. It renders the actual source components, and
// captures a workpaper in React state instead of touching any account or DB.
function Fixture() {
  const [receipt, setReceipt] = useState('');
  const lab = new URLSearchParams(location.search).get('lab');
  const onRecord = async (record: string) => { setReceipt(record); return true; };
  const config = lab === 'business' ? BUSINESS_OPERATIONS_SIMULATION : BOOKKEEPING_MONTH_END_SIMULATION;
  return <main className="mx-auto min-w-0 max-w-5xl p-2 sm:p-6">
    {lab === 'retail' || lab === 'business-workbook'
      ? <BusinessRetailWorkbookLab sectionNumber={lab === 'retail' ? 13 : 15} readOnly={false} onRecord={onRecord}/>
      : lab === 'payroll'
        ? <BookkeepingPayrollWorkbookLab readOnly={false} onRecord={onRecord}/>
        : <ScenarioSimulator courseId="synthetic-course" lessonId="synthetic-lesson" interaction={{
          id:'synthetic-simulation',type:'simulation',title:config.title,position:'end',completed:false,attempts:0,data:config,
        }}/>}
    <pre data-testid="fixture-record" className="whitespace-pre-wrap break-words">{receipt}</pre>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
