import Link from 'next/link';

export default function LmsNotFound() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <div className="text-center px-4 max-w-lg">
        <div className="text-6xl font-black text-slate-700 mb-4">404</div>
        <h1 className="text-xl font-bold text-slate-900 mb-2">This page isn&apos;t available</h1>
        <p className="text-slate-700 mb-6">
          This page doesn&apos;t exist or has been moved. Try one of these instead.
        </p>
        <div className="flex flex-col gap-3">
          <Link
            href="/lms/dashboard"
            className="inline-flex items-center justify-center px-5 py-2.5 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 transition font-medium text-sm"
          >
            LMS Dashboard
          </Link>
          <Link
            href="/lms/courses"
            className="inline-flex items-center justify-center px-5 py-2.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-white transition font-medium text-sm"
          >
            My Courses
          </Link>
          <Link
            href="https://www.elevateforhumanity.org/programs"
            className="inline-flex items-center justify-center px-5 py-2.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-white transition font-medium text-sm"
          >
            Browse Programs
          </Link>
          <Link
            href="https://www.elevateforhumanity.org/apply"
            className="inline-flex items-center justify-center px-5 py-2.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-white transition font-medium text-sm"
          >
            Apply
          </Link>
          <a
            href="mailto:support@elevateforhumanity.org"
            className="inline-flex items-center justify-center px-5 py-2.5 font-medium text-sm text-brand-blue-700 underline"
          >
            Contact Support — support@elevateforhumanity.org
          </a>
        </div>
      </div>
    </div>
  );
}
