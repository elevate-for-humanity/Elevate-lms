const UNKNOWN_RESULT =
  'The build connection ended. Check your saved websites before starting another build.';

/** Do not display gateway HTML/plaintext or a JSON parser exception to customers. */
export async function readGenerationResponse(response: Response): Promise<any> {
  let data: any;
  let status = response.status;
  if (response.headers?.get('content-type')?.includes('application/x-ndjson')) {
    if (!response.body) throw new Error(UNKNOWN_RESULT);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result: any;
    try {
      while (true) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        if (buffer.length > 2_000_000) throw new Error(UNKNOWN_RESULT);
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (!line.trim()) continue;
          const frame = JSON.parse(line);
          if (frame.type === 'result') {
            if (
              result ||
              !Number.isInteger(frame.status) ||
              frame.status < 200 ||
              frame.status > 599 ||
              !frame.body ||
              typeof frame.body !== 'object'
            )
              throw new Error(UNKNOWN_RESULT);
            result = frame;
          } else if (frame.type !== 'progress') throw new Error(UNKNOWN_RESULT);
        }
        if (chunk.done) break;
      }
      if (!result || buffer.trim()) throw new Error(UNKNOWN_RESULT);
      data = result.body;
      status = result.status;
    } catch {
      throw new Error(UNKNOWN_RESULT);
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } else {
    try {
      data = await response.json();
    } catch {
      throw new Error(UNKNOWN_RESULT);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(UNKNOWN_RESULT);
  if (!response.ok || status >= 400)
    throw new Error(typeof data.error === 'string' ? data.error : UNKNOWN_RESULT);
  return data;
}
