import { NextResponse } from 'next/server';
import { z } from 'zod';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';

const intake = z.object({
  name:z.string().trim().min(1).max(120), phone:z.string().trim().min(7).max(50),
  email:z.union([z.string().email().max(200),z.literal('')]).nullish(),
  programInterest:z.string().max(160).nullish(), contactMethod:z.array(z.string().max(50)).max(4),
  questions:z.string().max(3500).nullish(),
});

export async function POST(req: Request) {
  const limited = await applyRateLimit(req, 'contact');
  if (limited) return limited;
  const body = intake.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({error:'Check your contact information.'},{status:400});
  const db = await requireAdminClient();
  const { name, phone, email, programInterest, contactMethod, questions } = body.data;
  const {data, error} = await db.from('contact_submissions').insert({
    name, phone, email:email || null, subject:'Advising request', status:'new',
    message:['Program: ' + (programInterest || 'Undecided'), 'Preferred contact: ' + contactMethod.join(', '), questions].join('\n')
  }).select('id').single();
  if (error || !data?.id) return NextResponse.json({error:'Could not record request.'},{status:503});
  return NextResponse.json({ok:true,id:data.id},{status:201});
}
