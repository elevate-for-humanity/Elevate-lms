# Saved PARIS chat and documents

The public Ask PARIS launcher and the signed-in AI Team console link to the LMS account page at `/account/ai-team?view=workspace`. Sign-in returns the user to that workspace. The existing team console continues to handle business-team requests. The personal workspace uses the current user's PARIS portal conversation.

The [chatbot migration source](https://github.com/elevateforhumanity/nextjs-ai-chatbot/tree/72772f37ef34f4b81b3e08cae7b32c06084fd936) provided the patterns for reconnecting to a reply and editing versioned documents. The implementation lives in this monorepo. Changes to the source repository require an explicit port and review.

- `components/paris/ParisChat.tsx` sends each signed-in turn through the owned-model gateway. After interrupted delivery, the browser reads the saved exchange by ID. The original request must finish and persist its answer for recovery to succeed. Transcript history follows the existing expiration policy.
- `components/paris/ParisDocuments.tsx` opens documents for a verified conversation. A user can copy a PARIS answer into a draft, save it, revise it, or restore an older version. Restoration appends a revision. Concurrent conflicting edits preserve the stored version and the user's unsaved draft.
- `lib/paris/document-route.ts` verifies the current actor and workspace before the server accesses the private `documents` bucket. Documents are scoped by actor, workspace, and conversation. They remain separate from official course workbooks and records.
