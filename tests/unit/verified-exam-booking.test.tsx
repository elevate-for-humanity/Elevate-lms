import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest';
import { render,screen,fireEvent,waitFor,cleanup } from '@testing-library/react';
import VerifiedExamBooking from '@/components/testing/VerifiedExamBooking';
vi.mock('@/apps/marketing/app/testing/checkout/TestingCheckoutClient',()=>({default:(props:any)=><div data-testid="verified-payment" data-ids={JSON.stringify(props.verifiedSelectionIds)}>{props.initialExam}</div>}));
const target='00000000-0000-4000-8000-000000000001';const selection='00000000-0000-4000-8000-000000000002';
const option={targetId:target,enrollmentId:target,courseTitle:'ICBP preparation',examName:'Intuit Certified Bookkeeping Professional',examCode:'ICBP',provider:'certiport',version:'OD0123',language:'en-US',products:[{id:target,amountCents:7600,country:'US',channel:'CATC'}]};
const response=(body:unknown,status=200)=>Promise.resolve(new Response(JSON.stringify(body),{status}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
beforeEach(()=>{vi.clearAllMocks();});
describe('verified course/exam selection user flow',()=>{
 it('requires account sign-in before showing payment',async()=>{
  vi.stubGlobal('fetch',vi.fn(()=>response({error:'Sign in'},401)));render(<VerifiedExamBooking/>);
  expect(await screen.findByRole('link',{name:'Sign in to choose your exam'})).toHaveAttribute('href',expect.stringContaining('/login?next='));
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('recognizes the public signed-out envelope without enabling payment',async()=>{
  vi.stubGlobal('fetch',vi.fn(()=>response({authenticated:false,needsSignIn:true,options:[]})));render(<VerifiedExamBooking/>);
  expect(await screen.findByRole('link',{name:'Sign in to choose your exam'})).toBeVisible();
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('surfaces provider verification outages rather than hiding them behind sign-in',async()=>{
  vi.stubGlobal('fetch',vi.fn(()=>response({error:'Sign-in verification unavailable',authenticated:false,needsSignIn:true},503)));render(<VerifiedExamBooking/>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in verification unavailable');
  expect(screen.queryByRole('link',{name:'Sign in to choose your exam'})).not.toBeInTheDocument();
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('shows review-required state without inventing an exam for an unmapped course',async()=>{
  vi.stubGlobal('fetch',vi.fn(()=>response({options:[],email:'student@example.invalid'})));render(<VerifiedExamBooking/>);
  expect(await screen.findByRole('link',{name:'Request an exam review'})).toBeVisible();
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('offers ICBP for the enrolled course and does not invent QBOCU/ESB eligibility',async()=>{
  vi.stubGlobal('fetch',vi.fn(()=>response({options:[option],email:'student@example.invalid'})));render(<VerifiedExamBooking/>);
  await screen.findByLabelText('Your enrollment and eligible exam');
  expect(screen.getAllByRole('option').some(entry=>entry.textContent?.includes('ICBP preparation'))).toBe(true);
  expect(screen.queryByText(/Entrepreneurship/)).not.toBeInTheDocument();
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('a missing approved product cannot create a payment',async()=>{
  const fetch=vi.fn(()=>response({options:[{...option,products:[]}],email:'student@example.invalid'}));vi.stubGlobal('fetch',fetch);render(<VerifiedExamBooking/>);
  fireEvent.change(await screen.findByLabelText('Your enrollment and eligible exam'),{target:{value:'0'}});
  expect(screen.getByText(/testing team must verify the exam-only voucher/)).toBeVisible();expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('binds the exact target, enrollment and product before displaying checkout',async()=>{
  const fetch=vi.fn((url:string)=>url==='/api/testing/exam-selections'&&fetch.mock.calls.length===1
    ?response({options:[option],email:'student@example.invalid',name:'Fixture Student'})
    :url==='/api/testing/exam-selections'?response({selection:{id:selection,payment_path:'self_pay'}},201):response({ok:true},201));
  vi.stubGlobal('fetch',fetch);render(<VerifiedExamBooking/>);
  fireEvent.change(await screen.findByLabelText('Your enrollment and eligible exam'),{target:{value:'0'}});
  fireEvent.change(screen.getByLabelText('Exam voucher and delivery'),{target:{value:target}});
  fireEvent.click(screen.getByRole('button',{name:'Verify and request this exam'}));
  expect(await screen.findByTestId('verified-payment')).toHaveTextContent('Intuit Certified Bookkeeping Professional');
  const prepared=JSON.parse(String(fetch.mock.calls[1][1]?.body));expect(prepared).toMatchObject({targetId:target,enrollmentId:target,productId:target});
  const requested=JSON.parse(String(fetch.mock.calls[2][1]?.body));expect(requested).toMatchObject({examCode:'ICBP',selectionId:selection,enrollmentId:target});
 });
 it('request rejection preserves existing voucher and prevents another payment',async()=>{
  const fetch=vi.fn((url:string)=>url==='/api/testing/exam-selections'&&fetch.mock.calls.length===1
    ?response({options:[option],email:'student@example.invalid'})
    :url==='/api/testing/exam-selections'?response({selection:{id:selection,payment_path:'self_pay'}},201):response({error:'Existing valid voucher request'},409));
  vi.stubGlobal('fetch',fetch);render(<VerifiedExamBooking/>);
  fireEvent.change(await screen.findByLabelText('Your enrollment and eligible exam'),{target:{value:'0'}});
  fireEvent.change(screen.getByLabelText('Exam voucher and delivery'),{target:{value:target}});
  fireEvent.click(screen.getByRole('button',{name:'Verify and request this exam'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Existing valid voucher request');expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });
 it('keeps funded exam requests out of checkout',async()=>{
  const fetch=vi.fn((url:string)=>url==='/api/testing/exam-selections'&&fetch.mock.calls.length===1
    ?response({options:[option],email:'student@example.invalid'})
    :url==='/api/testing/exam-selections'?response({selection:{id:selection,payment_path:'funded_review'}},201):response({ok:true,path:'funded'},201));
  vi.stubGlobal('fetch',fetch);render(<VerifiedExamBooking/>);
  fireEvent.change(await screen.findByLabelText('Your enrollment and eligible exam'),{target:{value:'0'}});
  fireEvent.change(screen.getByLabelText('Exam voucher and delivery'),{target:{value:target}});
  fireEvent.click(screen.getByRole('button',{name:'Verify and request this exam'}));
  expect(await screen.findByText(/testing team will review your funding/)).toBeVisible();
  expect(screen.queryByTestId('verified-payment')).not.toBeInTheDocument();
 });

});
