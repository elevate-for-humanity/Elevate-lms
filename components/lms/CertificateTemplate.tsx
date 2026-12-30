'use client';

import { Award } from 'lucide-react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

interface CertificateProps {
  studentName: string;
  courseName: string;
  completionDate: string;
  certificateNumber: string;
  instructorName?: string;
}

export function CertificateTemplate({
  studentName,
  courseName,
  completionDate,
  certificateNumber,
  instructorName = 'Elizabeth Greene, CEO',
}: CertificateProps) {
  return (
    <div
      id={`certificate-${certificateNumber}`}
      className="relative mx-auto w-full max-w-[1056px] bg-white p-[clamp(1rem,4.5vw,3rem)] md:aspect-[22/17]"
    >
      {/* The aspect ratio is desktop-only: at phone widths the fixed
          22/17 box is shorter than the certificate content (wrapped
          name/course lines, larger-text preferences), so the content
          spilled over the card footer and buried the Generate /
          Download actions. Below md the box grows with its content. */}
      {/* Border */}
      <div className="absolute inset-[clamp(0.6rem,3vw,2rem)] rounded-lg border-[clamp(3px,0.75vw,8px)] border-brand-blue-600">
        <div className="absolute inset-[clamp(2px,0.5vw,0.5rem)] rounded-lg border-2 border-brand-blue-400" />
      </div>

      {/* Content */}
      <div className="relative flex h-full flex-col items-center justify-center px-[clamp(1rem,6vw,4rem)] text-center">
        {/* Logo/Icon */}
        <div className="mb-[clamp(0.4rem,2vw,1.5rem)] flex size-[clamp(2.5rem,9vw,6rem)] items-center justify-center rounded-full bg-brand-blue-600">
          <Award aria-label="award" className="size-[clamp(1.25rem,4.5vw,3rem)] text-white" />
        </div>

        {/* Title */}
        <h1 className="mb-[clamp(0.25rem,1.5vw,1rem)] text-[clamp(1.25rem,4.5vw,3rem)] font-bold leading-tight text-black">Certificate of Completion</h1>

        {/* Subtitle */}
        <p className="mb-[clamp(0.35rem,2.5vw,2rem)] text-[clamp(0.7rem,1.9vw,1.25rem)] text-black">This certifies that</p>

        {/* Student Name */}
        <h2 className="mb-[clamp(0.4rem,2.5vw,2rem)] border-b-[clamp(2px,0.4vw,4px)] border-brand-blue-600 px-[clamp(0.5rem,3vw,2rem)] pb-[clamp(0.25rem,1.4vw,1rem)] text-[clamp(1.4rem,5.5vw,3.75rem)] font-bold leading-tight text-brand-blue-600">
          {studentName}
        </h2>

        {/* Course Info */}
        <p className="mb-[clamp(0.2rem,1vw,1rem)] text-[clamp(0.7rem,1.9vw,1.25rem)] text-black">has successfully completed</p>
        <h3 className="mb-[clamp(0.35rem,2.5vw,2rem)] text-[clamp(0.9rem,2.8vw,1.875rem)] font-bold leading-tight text-black">{courseName}</h3>

        {/* Date */}
        <p className="mb-[clamp(0.5rem,3vw,3rem)] text-[clamp(0.65rem,1.7vw,1.125rem)] text-black">
          Completed on{' '}
          {new Date(completionDate).toLocaleDateString('en-US', {
            timeZone: 'UTC',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })}
        </p>

        {/* Signature Section */}
        <div className="mt-auto flex w-full justify-center gap-[clamp(1rem,9vw,6rem)]">
          <div className="text-center">
            <div className="border-t-2 border-slate-900 px-[clamp(0.5rem,3vw,2rem)] pt-[clamp(0.2rem,0.8vw,0.5rem)]">
              <p className="text-[clamp(0.65rem,1.5vw,1rem)] font-bold text-black">{instructorName}</p>
              <p className="text-[clamp(0.5rem,1.2vw,0.875rem)] text-black">
                {PLATFORM_DEFAULTS.orgName} Career &amp; Technical Institute
              </p>
            </div>
          </div>
        </div>

        {/* Certificate Number */}
        <div className="mt-[clamp(0.35rem,2.5vw,2rem)]">
          <p className="text-[clamp(0.45rem,1vw,0.75rem)] text-slate-500">Certificate Number: {certificateNumber}</p>
          <p className="text-[clamp(0.45rem,1vw,0.75rem)] text-slate-500">
            Verify at: www.elevateforhumanity.org/verify/{certificateNumber}
          </p>
        </div>
      </div>
    </div>
  );
}

export function CertificatePreview({
  studentName,
  courseName,
  completionDate,
  certificateNumber,
  instructorName,
}: CertificateProps) {
  const downloadPDF = async () => {
    // Import html2canvas and jsPDF dynamically — webpackIgnore keeps them out of the SSR bundle
    const html2canvas = (await import(/* webpackIgnore: true */ 'html2canvas')).default;
    const { jsPDF } = await import(/* webpackIgnore: true */ 'jspdf');

    const element = document.getElementById(`certificate-${certificateNumber}`);
    if (!element) return;

    // Capture the certificate as canvas
    const canvas = await html2canvas(element, {
      scale: 2,
      backgroundColor: '#ffffff',
    });

    // Convert to PDF
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'px',
      format: [1056, 816],
    });

    pdf.addImage(imgData, 'PNG', 0, 0, 1056, 816);
    pdf.save(`certificate-${certificateNumber}.pdf`);
  };

  const shareOnLinkedIn = () => {
    const url = `https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME&name=${encodeURIComponent(courseName)}&organizationId=elevate-for-humanity&issueYear=${new Date(completionDate).getFullYear()}&issueMonth=${new Date(completionDate).getMonth() + 1}&certUrl=${encodeURIComponent(`${PLATFORM_DEFAULTS.siteUrl}/verify/${certificateNumber}`)}`;
    window.open(url, '_blank');
  };

  const copyVerificationLink = () => {
    const link = `${PLATFORM_DEFAULTS.siteUrl}/verify/${certificateNumber}`;
    navigator.clipboard.writeText(link);
    alert('Verification link copied to clipboard!');
  };

  return (
    <div>
      {/* Certificate Display */}
      <div className="mb-6 overflow-hidden rounded-lg bg-slate-100 p-2 sm:p-4">
        <div className="mx-auto w-full max-w-[1056px]">
          <CertificateTemplate
            studentName={studentName}
            courseName={courseName}
            completionDate={completionDate}
            certificateNumber={certificateNumber}
            instructorName={instructorName}
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <button
          onClick={downloadPDF}
          className="flex-1 bg-brand-blue-600 hover:bg-brand-blue-700 text-white px-6 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          Download PDF
        </button>
        <button
          onClick={shareOnLinkedIn}
          className="flex-1 bg-[#0077B5] hover:bg-[#006399] text-white px-6 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2"
        >
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
            <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
          </svg>
          Share on LinkedIn
        </button>
        <button
          onClick={copyVerificationLink}
          className="flex-1 bg-slate-100 hover:bg-slate-200 text-black px-6 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
            />
          </svg>
          Copy Link
        </button>
      </div>
    </div>
  );
}
