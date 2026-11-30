import CourseBuilderSample from '@/apps/marketing/app/apps/course-builder/CourseBuilderSample';
export const metadata = { title: 'Try Course Builder — Interactive Sample' };
// The sample also exists under /store/course-builder/sample, but the
// marketing middleware hands every /store/* path to the separately
// deployed store host, which does not serve it. This marketing-hosted
// route is the one the storefront demo link points at, so the demo
// resolves on the host that publishes the link.
export default function CourseBuilderSamplePage() { return <CourseBuilderSample />; }
