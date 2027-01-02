import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/require-role';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { 
  CheckSquare,
  Clock,
  AlertCircle,
  Plus,
  Filter,
  Search,
  User,
  Calendar,
  TrendingUp,
  MoreVertical,
  CheckCircle,
  XCircle,
} from 'lucide-react';
import ShellActionButton from '@/components/admin/ShellActionButton';

export const metadata: Metadata = {
  title: 'Tasks | Staff Portal',
  description: 'Manage your staff tasks and to-do items.',
};

export const dynamic = 'force-dynamic';

interface Task {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  due_date: string | null;
  assigned_to: string | null;
  student_name?: string;
  created_at: string;
}

export default async function StaffTasksPage() {
  const { user, profile, effectiveRoles } = await requireRole(['staff', 'admin', 'super_admin']);
  const supabase = await createClient();

  const { data: onboardingTasks } = await supabase
    .from('staff_onboarding_tasks')
    .select('id,title,status,due_at,created_at')
    .eq('staff_user_id', user.id)
    .order('created_at');
  const { count: queueCount } = await supabase
    .from('applications')
    .select('id', { count: 'exact', head: true })
    .eq('advisor_assigned', user.id);

  const tasks: Task[] = (onboardingTasks || []).map((task: any) => ({
    id: task.id,
    title: task.title,
    description: task.title.includes('MOU')
      ? 'Required before commissions can become payable.'
      : 'Complete this onboarding gate in your staff workspace.',
    status: task.status === 'complete' ? 'completed' : task.status,
    priority: task.title.includes('MOU') || task.title.includes('payout') ? 'high' : 'medium',
    due_date: task.due_at,
    assigned_to: profile?.full_name || 'Staff',
    created_at: task.created_at,
  }));
  // tasks is server-only. Authorize above, then scope every service-role query
  // to this employee; only administrators may read the unassigned queue.
  const taskDb = await requireAdminClient();
  // Own tasks: every task assigned to this staff member, whatever it is
  // about. The previous related_type='application' filter also hid the
  // tasks this page's own New Task button creates (the staff-task-create
  // shell action writes related_type='staff'), so created tasks never
  // appeared in the list.
  const { data: applicationTasks, error: applicationTaskError } = await taskDb
    .from('tasks')
    .select('id,title,description,status,priority')
    .eq('assigned_to', user.id)
    .limit(100);
  if (applicationTaskError) throw new Error('Assigned application tasks could not load');
  tasks.push(...(applicationTasks || []).map((task) => ({
    id: task.id,
    title: task.title,
    description: task.description || 'Review the assigned applicant in your staff workspace.',
    status: (task.status === 'completed' ? 'completed' : task.status === 'in_progress' ? 'in_progress' : 'pending') as Task['status'],
    priority: (['low', 'medium', 'high', 'urgent'].includes(task.priority || '') ? task.priority : 'medium') as Task['priority'],
    due_date: null, // The canonical tasks table uses due_days, not an absolute due date.
    assigned_to: profile?.full_name || 'Staff',
    created_at: '',
  })));

  // Admins triage the unowned admissions queue; staff never see it.
  if (hasAnyRole(effectiveRoles, ['admin', 'super_admin'])) {
    const { data: unassignedTasks, error: unassignedError } = await taskDb
      .from('tasks')
      .select('id,title,description,status,priority')
      .is('assigned_to', null)
      .eq('related_type', 'application')
      .neq('status', 'completed')
      .limit(100);
    if (unassignedError) throw new Error('Unassigned application tasks could not load');
    tasks.push(...(unassignedTasks || []).map((task) => ({
      id: task.id,
      title: task.title,
      description: task.description || 'Assign an admissions owner for this applicant.',
      status: (task.status === 'in_progress' ? 'in_progress' : 'pending') as Task['status'],
      priority: (['low', 'medium', 'high', 'urgent'].includes(task.priority || '') ? task.priority : 'medium') as Task['priority'],
      due_date: null,
      assigned_to: 'Unassigned',
      created_at: '',
    })));
  }

  if ((queueCount || 0) > 0) tasks.unshift({
    id: 'assigned-applicant-queue',
    title: 'Work assigned applicant queue',
    description: `${queueCount} applicant${queueCount === 1 ? '' : 's'} currently assigned. Document contact and follow-up before enrollment.`,
    status: 'pending',
    priority: 'high',
    due_date: null,
    assigned_to: profile?.full_name || 'Staff',
    created_at: new Date().toISOString(),
  });

  const pendingCount = tasks.filter(t => t.status === 'pending').length;
  const inProgressCount = tasks.filter(t => t.status === 'in_progress').length;
  const completedCount = tasks.filter(t => t.status === 'completed').length;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Tasks</h1>
              <p className="text-slate-600 mt-1">Manage your staff tasks and to-do items</p>
            </div>
            <ShellActionButton action="staff-task-create" prompts={[{ key: 'title', label: 'Task title', required: true }, { key: 'description', label: 'Description (optional)' }, { key: 'priority', label: 'Priority: low, medium, high, urgent', initial: 'medium' }]} className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">
              <Plus className="w-4 h-4" />
              New Task
            </ShellActionButton>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* Stats */}
        <div className="grid grid-cols-1 gap-4 mb-6 sm:grid-cols-3">
          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
                <Clock className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{pendingCount}</p>
                <p className="text-sm text-slate-600">Pending</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{inProgressCount}</p>
                <p className="text-sm text-slate-600">In Progress</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center">
                <CheckCircle className="w-5 h-5 text-green-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{completedCount}</p>
                <p className="text-sm text-slate-600">Completed</p>
              </div>
            </div>
          </div>
        </div>

        {/* Task List */}
        <div className="bg-white rounded-xl border">
          <div className="p-4 border-b">
            <div className="flex items-center gap-4">
              <div className="flex-1 relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="Search tasks..." 
                  className="w-full pl-10 pr-4 py-2 border rounded-lg text-sm"
                />
              </div>
              <select className="border rounded-lg px-3 py-2 text-sm">
                <option>All Status</option>
                <option>Pending</option>
                <option>In Progress</option>
                <option>Completed</option>
              </select>
              <select className="border rounded-lg px-3 py-2 text-sm">
                <option>All Priority</option>
                <option>Urgent</option>
                <option>High</option>
                <option>Medium</option>
                <option>Low</option>
              </select>
            </div>
          </div>

          <div className="divide-y">
            {tasks.map((task) => (
              <div key={task.id} className="p-4 hover:bg-slate-50 transition">
                <div className="flex items-start gap-4">
                  <div className={`w-5 h-5 rounded border-2 mt-0.5 ${
                    task.status === 'completed' 
                      ? 'bg-green-500 border-green-500' 
                      : task.status === 'in_progress'
                      ? 'bg-blue-500 border-blue-500'
                      : 'border-slate-300'
                  }`} />
                  <div className="flex-1">
                    <div className="flex items-start justify-between">
                      <div>
                        <h3 className={`font-medium ${
                          task.status === 'completed' ? 'text-slate-400 line-through' : 'text-slate-900'
                        }`}>
                          {task.title}
                        </h3>
                        <p className="text-sm text-slate-600 mt-1">{task.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-1 rounded text-xs font-medium ${
                          task.priority === 'urgent' ? 'bg-red-100 text-red-700' :
                          task.priority === 'high' ? 'bg-amber-100 text-amber-700' :
                          task.priority === 'medium' ? 'bg-blue-100 text-blue-700' :
                          'bg-slate-100 text-slate-600'
                        }`}>
                          {task.priority}
                        </span>
                        {task.status !== 'completed' && task.id !== 'assigned-applicant-queue' ? (
                          <ShellActionButton action="staff-task-complete" payload={{ id: task.id }} confirmText="Mark this task complete?" className="text-xs text-blue-600 hover:underline">Complete</ShellActionButton>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-4 mt-2 text-sm text-slate-500">
                      {task.due_date && (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {new Date(task.due_date).toLocaleDateString()}
                        </span>
                      )}
                      {task.assigned_to && (
                        <span className="flex items-center gap-1">
                          <User className="w-3 h-3" />
                          {task.assigned_to}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
