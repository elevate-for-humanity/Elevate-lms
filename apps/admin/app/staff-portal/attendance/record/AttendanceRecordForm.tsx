'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Search, XCircle, Clock, Users, Save } from 'lucide-react';

interface Student {
  id: string;
  enrollmentId: string;
  name: string;
  email: string;
  program: string;
  programId: string;
  attended: boolean;
  status: string | null;
  checkIn: string | null;
}

interface Props {
  students: Student[];
  date: string;
  staffId: string;
}

type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused' | null;

export default function AttendanceRecordForm({ students, date, staffId }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'marked' | 'unmarked'>('all');
  const [attendance, setAttendance] = useState<Record<string, AttendanceStatus>>(
    Object.fromEntries(students.map((s) => [s.id, s.status as AttendanceStatus])),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const filteredStudents = students.filter((student) => {
    const matchesSearch =
      student.name.toLowerCase().includes(search.toLowerCase()) ||
      student.email.toLowerCase().includes(search.toLowerCase());

    if (filter === 'marked') return matchesSearch && attendance[student.id] !== null;
    if (filter === 'unmarked') return matchesSearch && attendance[student.id] === null;
    return matchesSearch;
  });

  const markedCount = Object.values(attendance).filter((v) => v !== null).length;
  const presentCount = Object.values(attendance).filter((v) => v === 'present').length;
  const absentCount = Object.values(attendance).filter((v) => v === 'absent').length;

  const setStatus = (studentId: string, status: AttendanceStatus) => {
    setAttendance((prev) => ({ ...prev, [studentId]: status }));
  };

  const markAllPresent = () => {
    const newAttendance: Record<string, AttendanceStatus> = {};
    students.forEach((s) => {
      newAttendance[s.id] = 'present';
    });
    setAttendance(newAttendance);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setMessage(null);

    try {
      const supabase = createClient();
      const now = new Date();
      const records = students
        .filter((s) => attendance[s.id] !== null)
        .map((s) => ({
          user_id: s.id,
          enrollment_id: s.enrollmentId,
          program_id: s.programId,
          date: date,
          session_date: date,
          status: attendance[s.id],
          check_in_time:
            attendance[s.id] === 'present' || attendance[s.id] === 'late'
              ? now.toTimeString().slice(0, 8)
              : null,
          checked_in_at:
            attendance[s.id] === 'present' || attendance[s.id] === 'late'
              ? now.toISOString()
              : null,
          recorded_by: staffId,
        }));

      if (records.length === 0) {
        setMessage({ type: 'error', text: 'No attendance records to save' });
        return;
      }

      // Write to the canonical attendance store, public.attendance_records.
      // The previous target, public.attendance, has no enrollment_id, date,
      // or recorded_by columns and no (student_id, date) unique constraint,
      // so every save failed. attendance_records has no (user_id, date)
      // unique constraint either, so replace today's rows for these
      // students before inserting the fresh set.
      const { error: clearError } = await supabase
        .from('attendance_records')
        .delete()
        .eq('date', date)
        .in('user_id', records.map((r) => r.user_id));
      if (clearError) throw clearError;

      const { error } = await supabase.from('attendance_records').insert(records);

      if (error) throw error;

      setMessage({ type: 'success', text: `Saved attendance for ${records.length} students` });
      router.refresh();
    } catch (err: any) {
      setMessage({ type: 'error', text: 'An error occurred' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div>
      {/* Stats */}
      <div className="grid grid-cols-1 gap-4 mb-6 sm:grid-cols-2 xl:grid-cols-4">
        <div className="bg-white rounded-lg p-4 border">
          <Users className="w-6 h-6 text-brand-blue-500 mb-1" />
          <p className="text-2xl font-bold">{students.length}</p>
          <p className="text-sm text-slate-700">Total Students</p>
        </div>
        <div className="bg-white rounded-lg p-4 border">
          <span className="text-slate-500 flex-shrink-0">•</span>
          <p className="text-2xl font-bold">{presentCount}</p>
          <p className="text-sm text-slate-700">Present</p>
        </div>
        <div className="bg-white rounded-lg p-4 border">
          <XCircle className="w-6 h-6 text-brand-red-500 mb-1" />
          <p className="text-2xl font-bold">{absentCount}</p>
          <p className="text-sm text-slate-700">Absent</p>
        </div>
        <div className="bg-white rounded-lg p-4 border">
          <Clock className="w-6 h-6 text-brand-orange-500 mb-1" />
          <p className="text-2xl font-bold">
            {markedCount}/{students.length}
          </p>
          <p className="text-sm text-slate-700">Marked</p>
        </div>
      </div>

      {message && (
        <div
          className={`mb-4 p-4 rounded-lg ${
            message.type === 'success'
              ? 'bg-brand-green-50 text-brand-green-700 border border-brand-green-200'
              : 'bg-brand-red-50 text-brand-red-700 border border-brand-red-200'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Controls */}
      <div className="bg-white rounded-xl border p-4 mb-4">
        <div className="flex flex-col md:flex-row gap-4 justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-700" />
            <input
              type="text"
              placeholder="Search students..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border rounded-lg"
            />
          </div>
          <div className="flex gap-2">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as any)}
              className="px-3 py-2 border rounded-lg"
            >
              <option value="all">All Students</option>
              <option value="marked">Marked</option>
              <option value="unmarked">Unmarked</option>
            </select>
            <button onClick={markAllPresent} className="px-4 py-2 border rounded-lg hover:bg-white">
              Mark All Present
            </button>
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="flex items-center gap-2 px-4 py-2 bg-brand-orange-500 text-white rounded-lg hover:bg-brand-orange-600 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {isSaving ? 'Saving...' : 'Save Attendance'}
            </button>
          </div>
        </div>
      </div>

      {/* Student List */}
      <div className="bg-white rounded-xl border overflow-hidden">
        <table className="w-full">
          <thead className="bg-white">
            <tr>
              <th className="px-4 py-3 text-left text-sm font-medium text-slate-700">Student</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-slate-700">Program</th>
              <th className="px-4 py-3 text-center text-sm font-medium text-slate-700">
                Attendance
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filteredStudents.length > 0 ? (
              filteredStudents.map((student) => (
                <tr key={student.id} className="hover:bg-white">
                  <td className="px-4 py-3">
                    <p className="font-medium">{student.name}</p>
                    <p className="text-sm text-slate-700">{student.email}</p>
                  </td>
                  <td className="px-4 py-3 text-sm">{student.program}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-center gap-2">
                      <button
                        onClick={() => setStatus(student.id, 'present')}
                        className={`px-3 py-1.5 rounded text-sm ${
                          attendance[student.id] === 'present'
                            ? 'bg-brand-green-500 text-white'
                            : 'bg-white hover:bg-brand-green-100'
                        }`}
                      >
                        Present
                      </button>
                      <button
                        onClick={() => setStatus(student.id, 'late')}
                        className={`px-3 py-1.5 rounded text-sm ${
                          attendance[student.id] === 'late'
                            ? 'bg-yellow-500 text-white'
                            : 'bg-white hover:bg-yellow-100'
                        }`}
                      >
                        Late
                      </button>
                      <button
                        onClick={() => setStatus(student.id, 'absent')}
                        className={`px-3 py-1.5 rounded text-sm ${
                          attendance[student.id] === 'absent'
                            ? 'bg-brand-red-500 text-white'
                            : 'bg-white hover:bg-brand-red-100'
                        }`}
                      >
                        Absent
                      </button>
                      <button
                        onClick={() => setStatus(student.id, 'excused')}
                        className={`px-3 py-1.5 rounded text-sm ${
                          attendance[student.id] === 'excused'
                            ? 'bg-brand-blue-500 text-white'
                            : 'bg-white hover:bg-brand-blue-100'
                        }`}
                      >
                        Excused
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-slate-700">
                  {students.length === 0
                    ? 'No active students found'
                    : 'No students match your search'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
