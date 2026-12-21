import { it, vi, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Invoices from '@/apps/admin/app/billing/invoices/page';
const state = vi.hoisted(() => ({rows: [] as any[], fail:false, overlap:false}));
vi.mock('@/lib/auth/require-role', () => ({requireRole:async()=>{}}));
vi.mock('@/apps/admin/app/billing/invoices/CreateQuickBooksInvoice',()=>({CreateQuickBooksInvoice:()=>null}));
vi.mock('@/lib/supabase/admin', () => ({requireAdminClient:async()=>({from:()=>{
  const query:any={
    select:()=>query,order:()=>query,limit:(n:number)=>query.range(0,n-1),
    range:async(start:number,end:number)=>({
      data:state.fail?null:state.rows.slice(state.overlap?0:start,state.overlap?end-start+1:end+1),
      error:state.fail?{message:'Unavailable'}:null,count:state.rows.length,
    }),
  };
  return query;
}})}));
afterEach(()=>{cleanup();state.fail=false;state.overlap=false;state.rows=[];});
it('counts the entire ledger beyond the first 500 and uses remaining provider balance in cents',async()=>{
  state.rows=Array.from({length:501},(_,id)=>({id:String(id),provider:'quickbooks',status:'paid',total_cents:200}));
  state.rows[500]={id:'last',provider:'quickbooks',status:'open',total_cents:60000,provider_balance:125.25};
  render(await Invoices());
  expect(screen.getByText('$125.25')).toBeInTheDocument();
  expect(screen.getByText('last')).toBeInTheDocument();
});
it.each(['fail','overlap'] as const)('never reports zero or partial totals on %s',async failure=>{
  state.rows=Array.from({length:501},(_,id)=>({id:String(id),provider:'quickbooks',status:'paid',total_cents:200}));
  state[failure]=true;
  render(await Invoices());
  expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/i);
  expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
});
it('does not present face value as the remaining balance when QuickBooks has no balance data', async () => {
  state.rows = [{id:'missing', provider:'quickbooks', status:'open', total_cents:45000}];
  render(await Invoices());
  expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/i);
  expect(screen.getByText('missing')).toBeInTheDocument();
  expect(screen.getAllByText('$450.00')).toHaveLength(1);
});
