import { beautyChecklist } from '@/lib/enrollment/beauty-checklist';
export const runtime = 'nodejs';
export function POST(request: Request) {
  return beautyChecklist(request, 'orientation');
}
