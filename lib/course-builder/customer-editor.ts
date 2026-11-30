import 'server-only';
import { z } from 'zod';
import { CustomerCourseAccessError, type customerCourseAccess } from './customer-access';

type Access = Awaited<ReturnType<typeof customerCourseAccess>>;
const title = z.string().trim().min(1).max(160);
const base = { courseId: z.string().uuid(), version: z.number().int().positive() };
export const customerCourseCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create-course'), id: z.string().uuid(), title, description: z.string().max(10000) }).strict(),
  z.object({ action: z.literal('save-course'), ...base, title, description: z.string().max(10000) }).strict(),
  z.object({ action: z.literal('save-module'), ...base, id: z.string().uuid(), title, orderIndex: z.number().int().min(0).max(200) }).strict(),
  z.object({ action: z.literal('save-lesson'), ...base, id: z.string().uuid(), moduleId: z.string().uuid(), title,
    orderIndex: z.number().int().min(0).max(500), text: z.string().max(100000),
    objectives: z.array(z.string().trim().min(1).max(500)).max(30),
    durationMinutes: z.number().int().min(1).max(1440),
  }).strict(),
  z.object({ action: z.literal('submit-review'), ...base }).strict(),
]);
const courseFields = 'id,title,description,version,status,review_status,updated_at';

export async function loadCustomerCourses(access: Access, courseId?: string) {
  const query = access.db.from('courses').select(courseFields).eq('created_by', access.userId)
    .eq('org_id', access.organizationId).contains('metadata', { customerCourseBuilder: true, tenantId: access.tenantId });
  if (!courseId) {
    const result = await query.order('updated_at', { ascending: false }).limit(100);
    if (result.error) throw new Error('Courses could not be loaded.');
    return { courses: result.data || [] };
  }
  const result = await query.eq('id', z.string().uuid().parse(courseId)).maybeSingle();
  if (result.error) throw new Error('Course could not be loaded.');
  if (!result.data) throw new CustomerCourseAccessError(404, 'Course not found.');
  const [modules, lessons] = await Promise.all([
    access.db.from('course_modules').select('id,title,order_index').eq('course_id', courseId).eq('org_id', access.organizationId).order('order_index'),
    access.db.from('course_lessons').select('id,module_id,title,order_index,content,learning_objectives,duration_minutes').eq('course_id', courseId).eq('org_id', access.organizationId).order('order_index'),
  ]);
  if (modules.error || lessons.error) throw new Error('Course content could not be loaded.');
  return { course: result.data, modules: modules.data || [], lessons: lessons.data || [] };
}

export async function saveCustomerCourse(access: Access, input: unknown) {
  const command = customerCourseCommand.parse(input);
  const result = await access.db.rpc('save_customer_course_draft', {
    p_actor_id: access.userId, p_tenant_id: access.tenantId, p_organization_id: access.organizationId,
    p_command: command,
  });
  if (result.error) {
    if (result.error.code === '40001') throw new CustomerCourseAccessError(409, 'This course changed in another session. Reload before saving; your text is still here.');
    if (result.error.code === '42501') throw new CustomerCourseAccessError(403, 'This course is not available for editing.');
    if (result.error.code === '22023') throw new CustomerCourseAccessError(409, 'Complete every lesson and learning objective before submitting. Only unsubmitted drafts can be edited.');
    throw new Error('Your changes could not be saved.');
  }
  return result.data;
}
