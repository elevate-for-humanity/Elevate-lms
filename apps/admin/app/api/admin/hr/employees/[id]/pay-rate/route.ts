import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
type Context = {params:Promise<{id:string}>};
const issue = (error:string,status:number) => NextResponse.json({error},{status});
const type = z.enum(['hourly','salary','contractor']);
const date = z.string().date().refine(d=>d <= new Date().toISOString().slice(0,10));
const editor = z.object({
  rate:z.number().positive().max(99999999.99).multipleOf(0.01),
  payment_type:type, payout_method:z.enum(['direct_deposit','payroll_card','check','zelle']).optional(),
  payroll_provider:z.enum(['QuickBooks Payroll','Gusto','ADP','Paychex','Elevate In-House','Other']).optional(),
  effective_date:date, notes:z.string().max(2000).optional(),
}).strict();
const cents = z.object({
  pay_rate_cents:z.number().int().positive().max(9999999999),
  pay_type:type.default('hourly'), effective_date:date.optional(),
}).strict().transform(x=>({rate:x.pay_rate_cents/100,payment_type:x.pay_type,effective_date:x.effective_date ?? new Date().toISOString().slice(0,10)}));

async function payRate(request:NextRequest,{params}:Context) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  if (!['super_admin','admin'].includes(auth.role ?? '')) return issue('Forbidden',403);
  const {id} = await params;
  if (!z.string().uuid().safeParse(id).success) return issue('Invalid employee identifier',400);
  const db = await requireAdminClient();
  if (request.method === 'GET') {
    const [employee,actor] = await Promise.all([
      db.from('employees').select('id,tenant_id,pay_rate_cents,pay_type,effective_date').eq('id',id).maybeSingle(),
      db.from('profiles').select('tenant_id,role').eq('id',auth.id).maybeSingle(),
    ]);
    if (employee.error || actor.error) return issue('Lookup unavailable',503);
    if (!employee.data || !actor.data || !(actor.data.role === 'super_admin' ||
      (actor.data.role === 'admin' && actor.data.tenant_id === employee.data.tenant_id))) return issue('Employee not found',404);
    const history=await db.from('pay_rate_history').select('id,rate,payment_type,payout_method,effective_date,notes,created_at')
      .eq('employee_id',id).order('created_at',{ascending:false}).limit(10);
    if (history.error) return issue('History unavailable',503);
    const {pay_rate_cents,pay_type,effective_date}=employee.data;
    return NextResponse.json({id,pay_rate_cents,pay_type,effective_date,history:history.data});
  }
  const input = await request.json().catch(()=>null);
  const parsed = request.method === 'PATCH' ? editor.safeParse(input) : cents.safeParse(input);
  if (!parsed.success) return issue('Enter a valid positive rate and an effective date no later than today.',400);
  const value:z.infer<typeof editor> = parsed.data;
  const {data,error} = await db.rpc('save_employee_pay_rate',{
    p_actor:auth.id,p_employee:id,p_cents:Math.round(value.rate*100),p_type:value.payment_type,
    p_method:value.payout_method ?? null,p_provider:value.payroll_provider ?? null,
    p_effective:value.effective_date,p_notes:value.notes ?? null,
  });
  if (error?.code === '42501') return issue('Forbidden',403);
  if (error?.code === '22023') return issue('Verify the employee account, payment settings and effective date.',400);
  if (error || !data?.id || data.employee_id !== id || Number(data.rate)!==value.rate) return issue('Rate change could not be confirmed',503);
  return NextResponse.json({ok:true,receipt:data});
}
export const GET=payRate;
export const POST=payRate;
export const PATCH=payRate;
