// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({session:vi.fn(),preview:vi.fn(),role:vi.fn(),actorDb:{name:'actor'},adminDb:{name:'admin'}}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>state.actorDb}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>state.adminDb}));
vi.mock('@/lib/auth/resolve-session',()=>({getVerifiedUser:state.session}));
vi.mock('@/lib/auth/require-role',()=>({requireRole:state.role}));
vi.mock('@/lib/admin/portal-preview',()=>({resolvePortalPreviewSubject:state.preview}));
import { careerReadContext } from '@/lib/career/read-context';
beforeEach(()=>{vi.clearAllMocks();state.session.mockResolvedValue({status:'authenticated',user:{id:'actor'}});state.preview.mockResolvedValue({userId:'actor',previewing:false});state.role.mockResolvedValue({user:{id:'learner'}});});
it('reads the authenticated learner with their scoped client',async()=>{
 const context=await careerReadContext();expect(context.userId).toBe('learner');expect(context.db).toBe(state.actorDb);expect(context.previewing).toBe(false);expect(state.role).toHaveBeenCalledOnce();
});
it('uses only the verified preview subject and marks it read-only',async()=>{
 state.preview.mockResolvedValue({userId:'selected-learner',previewing:true});
 const context=await careerReadContext();expect(context.userId).toBe('selected-learner');expect(context.db).toBe(state.adminDb);expect(context.previewing).toBe(true);expect(state.role).not.toHaveBeenCalled();
});
it('does not turn a temporary auth outage into login or an empty learner record',async()=>{
 state.session.mockResolvedValue({status:'verification_unavailable'});await expect(careerReadContext()).rejects.toThrow('AUTH_VERIFICATION_UNAVAILABLE');expect(state.preview).not.toHaveBeenCalled();
});
it('does not grant a student scope when the normal role guard rejects',async()=>{
 state.role.mockRejectedValue(new Error('unauthorized'));await expect(careerReadContext()).rejects.toThrow('unauthorized');
});
