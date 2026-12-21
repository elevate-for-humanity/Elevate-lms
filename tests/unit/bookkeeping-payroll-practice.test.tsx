import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BookkeepingPayrollWorkbookLab from '@/components/lms/BookkeepingPayrollWorkbookLab';
import { SectionEditor } from '@/components/lms/DigitalWorkbook';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG, isBookkeepingPayrollSection } from '@/lib/lms/bookkeeping-workbook-contract';
import { PAYROLL_CASES, PAYROLL_STATIONS, payrollChecks, payrollWorkpaper, type PayrollAnswers } from '@/lib/lms/bookkeeping-payroll-practice';

vi.mock('@/components/lms/ImmersiveLabScene', () => ({
  default: ({stations, onSelect}: {
    stations: Array<{id:string; evidence?: Array<{id:string; title:string}>}>;
    onSelect: (id:string, evidenceId?:string)=>void;
  }) => <div>{stations.flatMap(station=>station.evidence?.map(field=>
    <button key={field.id} onClick={()=>onSelect(station.id,field.id)}>Scene evidence: {field.title}</button>))}</div>,
}));
vi.mock('@/components/lms/WorkbookNarration',()=>({default:()=>null}));
// The payroll chapter has no PDF/HVAC/beauty simulation configured. Keep
// this test concerned with the real payroll editor and owner-checked writer.
vi.mock('@/components/lms/WorkbookPdfPage',()=>({default:()=>null}));
vi.mock('@/components/lms/WorkbookLessonSimulation',()=>({default:()=>null}));
vi.mock('@/components/lms/HvacSystemLab',()=>({default:()=>null}));
vi.mock('@/components/lms/BarberWorkbookSimulator',()=>({default:()=>null}));
vi.mock('@/components/lms/BeautyWorkbookSimulator',()=>({default:()=>null}));

afterEach(()=>{cleanup();vi.unstubAllGlobals();sessionStorage.clear();});
const correct: PayrollAnswers = {
  net:'2880', totalCost:'3888', wagesDebit:'3600', deductionsCredit:'720', netCredit:'2880',
  taxDebit:'288', taxCredit:'288', payDebit:'2880', payCash:'2880',
  remitEmployee:'720', remitEmployer:'288', remitCash:'1008',
};
function fillWorkpaper(values:PayrollAnswers=correct) {
  for (const station of PAYROLL_STATIONS) for (const field of station.fields) {
    fireEvent.change(screen.getByLabelText(field.label+' ($)'), {target:{value:values[field.id]}});
  }
}

describe('authored payroll workpaper',()=>{
  it('uses the original payroll chapter and its copy, and checks the independent figures without giving a grade',()=>{
    expect([11,111].every(isBookkeepingPayrollSection)).toBe(true);
    expect([1,10,12,17,110,112,117,211].some(isBookkeepingPayrollSection)).toBe(false);
    expect(payrollChecks(PAYROLL_CASES[0],correct).every(check=>check.matches)).toBe(true);
    expect(payrollWorkpaper(PAYROLL_CASES[0],{...correct,net:'-1'})).toBeNull();
    expect(payrollWorkpaper(PAYROLL_CASES[0],{...correct,net:'0.001'})).toBeNull();
    const wrong={...correct,remitCash:'288'};
    expect(payrollChecks(PAYROLL_CASES[0],wrong).filter(check=>!check.matches).map(check=>check.id)).toEqual(['remitCash']);
    expect(payrollWorkpaper(PAYROLL_CASES[0],wrong)).toContain('Remittance: credit Cash: $288.00');
  });

  it('opens a journal line from the scene, retains entries across the 2D fallback and separate case, checks and saves actual work',async()=>{
    const record=vi.fn().mockResolvedValue(true);
    render(<BookkeepingPayrollWorkbookLab readOnly={false} onRecord={record}/>);
    expect(screen.getByRole('button',{name:'Add workpaper to Practice 1'})).toBeDisabled();
    fillWorkpaper({...correct,remitCash:'288'});
    fireEvent.click(screen.getByRole('button',{name:'Explore in 3D'}));
    fireEvent.click(await screen.findByRole('button',{name:'Scene evidence: Remittance: credit Cash'}));
    const cash=screen.getByLabelText('Remittance: credit Cash ($)');
    await waitFor(()=>expect(cash).toHaveFocus());
    expect(cash).toHaveValue(288);
    fireEvent.click(screen.getByRole('button',{name:'Check payroll workpaper'}));
    expect(screen.getByText('Remittance: credit Cash: Check this amount')).toBeVisible();
    fireEvent.change(cash,{target:{value:'1008'}});
    fireEvent.click(screen.getByRole('button',{name:'Close 3D workspace'}));
    fireEvent.change(screen.getByLabelText('Payroll case'),{target:{value:'1'}});
    expect(cash).toHaveValue(null);
    fireEvent.change(screen.getByLabelText('Payroll case'),{target:{value:'0'}});
    expect(cash).toHaveValue(1008);
    fireEvent.click(screen.getByRole('button',{name:'Check payroll workpaper'}));
    expect(screen.getByText('The figures reconcile to the source register.')).toBeVisible();
    expect(record).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Add workpaper to Practice 1'}));
    expect(await screen.findByText('Workpaper saved in Practice 1.')).toBeVisible();
    expect(record).toHaveBeenCalledWith(payrollWorkpaper(PAYROLL_CASES[0],correct));
  });

  it('does not allow an administrator preview to save',()=>{
    const record=vi.fn();
    render(<BookkeepingPayrollWorkbookLab readOnly onRecord={record}/>);
    fillWorkpaper();
    expect(screen.getByRole('button',{name:'Add workpaper to Practice 1'})).toBeDisabled();
    expect(record).not.toHaveBeenCalled();
  });

  it('appends to the actual Practice 1 response with the existing owner/version contract and preserves original work',async()=>{
    const session='synthetic-payroll-learner';
    const section={id:'payroll-fixture',workbook_id:'book',section_number:111,title:'Payroll, Deductions, Employer Costs and Payroll Forms',unit:'Liabilities',pdf_page:11,prompts:['Prepare the payroll register.','Explain each entry.','Correct a mistake.'],course_id:BOOKKEEPING_COURSE_ID,lesson_id:'fake-lesson'};
    const original={notes:'Original notes.',practice1:'Original written explanation.',practice2:'Original practice 2.',practice3:'Original practice 3.',nextGoal:'Original goal.'};
    const save=vi.fn().mockImplementation(async ()=>Response.json({section_id:section.id,version:2}));
    vi.stubGlobal('fetch',save);
    render(<SectionEditor section={section} initial={{section_id:section.id,answers:original,reviewed:true,version:1,updated_at:'now'}} hidden={false}
      readOnly={false} accountId={session} workbookSlug={BOOKKEEPING_WORKBOOK_SLUG} sectionPicker={null} showTimeclock={false}/>);
    expect(screen.queryByRole('region',{name:'Payroll practice workpaper'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));
    const lab=await screen.findByRole('region',{name:'Payroll practice workpaper'});
    fillWorkpaper();
    fireEvent.click(within(lab).getByRole('button',{name:'Add workpaper to Practice 1'}));
    expect(await within(lab).findByText('Workpaper saved in Practice 1.')).toBeVisible();
    const requests=save.mock.calls.filter(call=>call[0]===`/api/workbooks/sections/${section.id}`);
    expect(requests).toHaveLength(1);
    expect(requests[0][1].headers['x-workbook-owner']).toBe(session);
    expect(JSON.parse(requests[0][1].body)).toEqual({answers:{...original,practice1:original.practice1+'\n\n'+payrollWorkpaper(PAYROLL_CASES[0],correct)},reviewed:false,expectedVersion:1});
    fireEvent.click(within(lab).getByRole('button',{name:'Add workpaper to Practice 1'}));
    await waitFor(()=>expect(within(lab).getByText('Workpaper saved in Practice 1.')).toBeVisible());
    expect(save.mock.calls.filter(call=>call[0]===`/api/workbooks/sections/${section.id}`)).toHaveLength(1);
  });
});
