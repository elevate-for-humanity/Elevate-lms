import 'server-only';
import { logger } from '@/lib/logger';

export type CouncilFailureStage = 'configuration' | 'context' | 'budget' | 'admin-client' | 'reservation' | 'dispatch' | 'artifact-save' | 'receipt-lookup' | 'settlement' | 'synthesis';

export function recordCouncilFailure(stage: CouncilFailureStage, correlationId: string, provider: string, cause: unknown) {
  const name = cause instanceof Error && ['TypeError', 'RangeError', 'AbortError', 'TimeoutError', 'SyntaxError'].includes(cause.name)
    ? cause.name : 'Error';
  // Build the traceback at the handling site. Upstream exceptions may embed prompts or credentials.
  const diagnostic = new Error('Council operation failed');
  diagnostic.name = name;
  logger.error('[devstudio/council] operation failed', diagnostic, { stage, correlationId, provider });
}
