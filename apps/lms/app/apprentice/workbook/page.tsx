import { redirect } from 'next/navigation';

// Keep old apprentice bookmarks on the same entitlement-aware library.
export default function Page() {
  redirect('/workbooks');
}
