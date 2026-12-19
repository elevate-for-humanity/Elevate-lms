export interface HelpArticle {
  slug: string;
  title: string;
  summary: string;
  steps: string[];
  related: { label: string; href: string }[];
}

// Versioned help content. Every article answers its title with the actual
// route or action in the learner portal; keep hrefs in sync with real pages.
export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: 'getting-started',
    title: 'Platform Overview',
    summary: 'Elevate for Humanity is your training portal: your program, lessons, workbook, assignments, certificates, and messages all live here.',
    steps: [
      'Start on your dashboard to see your program, next lesson, and anything that needs attention.',
      'Open My Programs to enter a course. Each lesson opens in one place with its video, workbook chapter, and activities.',
      'Use Messages to reach your instructor and program staff, and Support when something is broken or unclear.',
    ],
    related: [
      { label: 'Go to Dashboard', href: '/lms/dashboard' },
      { label: 'My Programs', href: '/lms/courses' },
    ],
  },
  {
    slug: 'enrollment',
    title: 'How to Enroll in Courses',
    summary: 'Enrollment starts with an application. Once approved and funded or paid, your program appears under My Programs.',
    steps: [
      'Browse programs and choose Enroll Now on the program you want.',
      'Complete the application and upload the documents it asks for. Uploaded documents are reviewed automatically.',
      'If your training is funded through WorkOne/WIOA or another agency, you will not be asked for a deposit.',
      'When enrollment is approved, your course unlocks under My Programs and on your dashboard.',
    ],
    related: [
      { label: 'Browse Programs', href: '/lms/programs' },
      { label: 'My Programs', href: '/lms/courses' },
    ],
  },
  {
    slug: 'dashboard',
    title: 'Navigating Your Dashboard',
    summary: 'Your dashboard shows only what belongs to your program: next steps, progress, payments (when they apply), and messages.',
    steps: [
      'The top of the dashboard shows your current program and the next thing to do.',
      'Use the menu to reach assignments, grades, certificates, documents, and your calendar.',
      'If something on your dashboard does not belong to your program, tell Support so it can be corrected.',
    ],
    related: [{ label: 'Go to Dashboard', href: '/lms/dashboard' }],
  },
  {
    slug: 'profile',
    title: 'Setting Up Your Profile',
    summary: 'Your profile holds your name, photo, and contact details used for certificates and staff communication.',
    steps: [
      'Open Settings, then Profile.',
      'Update your name exactly as it should appear on certificates, and add a profile photo.',
      'Save, then check Notifications so email and text alerts reach you.',
    ],
    related: [
      { label: 'Edit Profile', href: '/lms/settings/profile' },
      { label: 'Notification Settings', href: '/lms/settings/notifications' },
    ],
  },
  {
    slug: 'course-access',
    title: 'Accessing Course Materials',
    summary: 'Course materials open from the lesson itself — video, workbook, and activities are in one place.',
    steps: [
      'Open My Programs and select your course.',
      'Lessons unlock in order. Open the current lesson to watch, read, and complete its activities.',
      'Downloads and extra files for your courses are also collected in the Library.',
    ],
    related: [
      { label: 'My Programs', href: '/lms/courses' },
      { label: 'Library', href: '/lms/library' },
    ],
  },
  {
    slug: 'assignments',
    title: 'Completing Assignments',
    summary: 'Assignments list everything due across your courses, with deadlines and submission status.',
    steps: [
      'Open Assignments and filter by Pending, Submitted, Graded, or Overdue.',
      'Open an assignment to read instructions, upload your file or write your response, and submit.',
      'After grading, your score and feedback appear on the assignment and in Grades.',
    ],
    related: [
      { label: 'Assignments', href: '/lms/assignments' },
      { label: 'Grades', href: '/lms/grades' },
    ],
  },
  {
    slug: 'quizzes',
    title: 'Taking Quizzes & Exams',
    summary: 'Quizzes check what you learned in each lesson. Some certification exams are proctored separately.',
    steps: [
      'Open the quiz from its lesson or from Quizzes. Answer every question before submitting.',
      'Most lesson quizzes allow another attempt after reviewing the material; your best score counts.',
      'For certification exams (for example EPA 608), use the practice exams first, then follow the scheduling instructions from your instructor.',
    ],
    related: [{ label: 'Quizzes', href: '/lms/quizzes' }],
  },
  {
    slug: 'progress',
    title: 'Tracking Your Progress',
    summary: 'Progress, grades, and analytics are calculated from your actual lesson, quiz, and assignment records.',
    steps: [
      'Open Progress for course completion, or Analytics for scores and activity over time.',
      'Apprentices: your approved shop hours are on the apprentice Hours page and count toward program requirements.',
      'If a completed lesson does not show as complete, reopen it and finish its activity, then contact Support if it still does not record.',
    ],
    related: [
      { label: 'Progress', href: '/lms/progress' },
      { label: 'Analytics', href: '/lms/analytics' },
    ],
  },
  {
    slug: 'video-issues',
    title: 'Video Playback Issues',
    summary: 'Most playback problems are connection or browser issues and clear with a few checks.',
    steps: [
      'Refresh the lesson page and press play again. On slow connections, lower the video quality if the player offers it.',
      'Try a current version of Chrome, Edge, Safari, or Firefox, and disable VPNs or blockers for this site.',
      'If one specific lesson never plays, submit a Support ticket with the course and lesson name.',
    ],
    related: [{ label: 'Contact Support', href: '/lms/support' }],
  },
  {
    slug: 'login-issues',
    title: 'Login Problems',
    summary: 'Use the email address you enrolled with. Password resets arrive by email.',
    steps: [
      'Choose Forgot Password on the login page and follow the email link. Check spam/junk if it does not arrive in a few minutes.',
      'Make sure you are signing in with the same email used on your application.',
      'Still locked out? Contact Support with your full name and program so staff can verify your account.',
    ],
    related: [{ label: 'Contact Support', href: '/lms/support' }],
  },
  {
    slug: 'browsers',
    title: 'Browser Compatibility',
    summary: 'The portal works in current Chrome, Edge, Safari, and Firefox on desktop and mobile.',
    steps: [
      'Keep your browser updated; very old versions may not run lesson activities or video.',
      'Allow cookies and JavaScript for this site — sign-in and progress saving need both.',
      'If a page looks broken, try a private/incognito window to rule out a cached old version.',
    ],
    related: [{ label: 'Contact Support', href: '/lms/support' }],
  },
  {
    slug: 'mobile',
    title: 'Mobile App Help',
    summary: 'You can learn from your phone browser, and install the portal to your home screen like an app.',
    steps: [
      'Open the portal in your phone browser and sign in.',
      'Use the browser menu (Add to Home Screen / Install) to pin Elevate to your home screen.',
      'Lessons, messages, and documents all work on mobile; for long assignments a larger screen is easier.',
    ],
    related: [{ label: 'Go to Dashboard', href: '/lms/dashboard' }],
  },
  {
    slug: 'certificates',
    title: 'Earning Certificates',
    summary: 'Certificates are issued when you complete all requirements for a course or program.',
    steps: [
      'Finish every required lesson, activity, assignment, and exam in the course.',
      'When completion is recorded, your certificate appears under Certificates and in your Portfolio.',
      'Some credentials also require a separate certification exam; your instructor will tell you if yours does.',
    ],
    related: [
      { label: 'Certificates', href: '/lms/certificates' },
      { label: 'Portfolio', href: '/lms/portfolio' },
    ],
  },
  {
    slug: 'download-cert',
    title: 'Downloading Your Certificate',
    summary: 'Download or print your certificate any time from the Certificates page.',
    steps: [
      'Open Certificates and find the credential you need.',
      'Choose Download to save the certificate file, or print it from the same page.',
      'If your name is spelled wrong, update your profile first, then ask Support to reissue.',
    ],
    related: [{ label: 'Certificates', href: '/lms/certificates' }],
  },
  {
    slug: 'verification',
    title: 'Verification & Sharing',
    summary: 'Employers can verify your credential, and you can share a portfolio link you control.',
    steps: [
      'Each certificate carries a certificate number an employer can use to verify it with Elevate.',
      'In your Portfolio, choose Share Portfolio to create a link showing your certificates, completed courses, and projects.',
      'You can revoke a share link at any time; revoked links stop working immediately.',
    ],
    related: [{ label: 'Portfolio', href: '/lms/portfolio' }],
  },
  {
    slug: 'ce-credits',
    title: 'Continuing Education Credits',
    summary: 'Whether a course counts for continuing education depends on your license and the approving body.',
    steps: [
      'Check the course description for its credential and any continuing-education approval.',
      'Keep your certificate and completion record; licensing bodies usually ask for both.',
      'Ask your instructor or Support before relying on a course for license renewal credit.',
    ],
    related: [{ label: 'Contact Support', href: '/lms/support' }],
  },
];

export function getHelpArticle(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((article) => article.slug === slug);
}
