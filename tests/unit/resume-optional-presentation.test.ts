import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Elizabeth's rule (2026-12-09): the Resume Builder is an optional career
// tool for students, never a requirement. These pins keep it from being
// presented as a required action, a checklist requirement, a gating item,
// or a "must complete" prompt, while keeping the tool itself available.
// (The credential-upload prompt, by contrast, IS directed for students who
// passed a credential, and stays in the required steps.)
const grantChecklist = readFileSync('components/learner/GrantFundedChecklist.tsx', 'utf8');
const completionTasks = readFileSync('components/learner/StudentCompletionTasks.tsx', 'utf8');
const workspace = readFileSync('lib/learner/workspace.ts', 'utf8');
const resumeBuilderPage = readFileSync('apps/lms/app/lms/(app)/resume-builder/page.tsx', 'utf8');
const careerReadContext = readFileSync('lib/career/read-context.ts', 'utf8');

describe('resume builder stays optional, never a requirement', () => {
  it('keeps the résumé out of the grant-funded required steps', () => {
    const requiredList = grantChecklist.slice(
      grantChecklist.indexOf('<ol'),
      grantChecklist.indexOf('</ol>'),
    );
    expect(requiredList).not.toContain('résumé');
    expect(requiredList).not.toContain('/lms/resume-builder');
    // The genuinely directed items stay in the required steps.
    expect(requiredList).toContain('Complete Job Ready Indy');
    expect(requiredList).toContain('Upload your exam result or earned credential');
    expect(requiredList).toContain('/lms/certification/upload');
  });

  it('keeps the résumé card outside the required checklist section', () => {
    const section = grantChecklist.slice(
      grantChecklist.indexOf('<section'),
      grantChecklist.indexOf('</section>'),
    );
    expect(section).not.toContain('/lms/resume-builder');
    expect(section).not.toContain('Save your résumé');
    expect(grantChecklist.indexOf('Optional career tool: Save your résumé')).toBeGreaterThan(
      grantChecklist.indexOf('</section>'),
    );
  });

  it('presents the résumé in the grant checklist only as an optional tool', () => {
    expect(grantChecklist).toContain('Optional career tool: Save your résumé');
    // The original pin also named funding; Elizabeth's 2026-12-14 rule
    // (funding is never displayed on student surfaces) removed that wording
    // from the checklist copy, so the pin now covers the training half.
    expect(grantChecklist).toContain('not required for your training');
    expect(grantChecklist).toContain('Open Resume Builder');
  });

  it('labels the dashboard next-steps résumé link optional, not missing', () => {
    expect(completionTasks).not.toContain('Resume missing');
    expect(completionTasks).toContain(
      'Optional career tool — build or upload your resume when you are ready to apply for jobs',
    );
  });

  it('keeps the résumé out of the workspace next-required-action derivation', () => {
    expect(workspace.toLowerCase()).not.toContain('resume');
  });

  it('keeps the builder itself available to students', () => {
    // The page loads through careerReadContext (#3455 completed-learner
    // career access), whose role gate is where student availability lives.
    expect(resumeBuilderPage).toContain('careerReadContext');
    expect(careerReadContext).toContain("'student'");
    expect(resumeBuilderPage).toContain("from('resumes')");
    expect(resumeBuilderPage).toContain('ResumeBuilderPage');
  });
});
