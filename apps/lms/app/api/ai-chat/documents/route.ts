import { handleParisDocumentRequest } from '@/lib/paris/document-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handleParisDocumentRequest;
export const POST = handleParisDocumentRequest;
