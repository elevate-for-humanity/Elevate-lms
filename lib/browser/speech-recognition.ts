export type BrowserSpeechRecognitionResultList = {
  length: number;
  [index: number]: {
    isFinal?: boolean;
    [index: number]: { transcript: string };
  };
};

export type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: { resultIndex?: number; results: BrowserSpeechRecognitionResultList }) => void)
    | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type SpeechRecognitionWindow = {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
};

export function createBrowserSpeechRecognition(): BrowserSpeechRecognition | null {
  if (typeof window === 'undefined') return null;

  const speechWindow = window as unknown as SpeechRecognitionWindow;
  const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  return Recognition ? new Recognition() : null;
}

/** Recognition results are cumulative; interim words replace earlier hypotheses. */
export function speechSessionText(prefix: string, results: BrowserSpeechRecognitionResultList): string {
  const transcript = Array.from({ length: results.length }, (_, index) =>
    results[index][0]?.transcript ?? '',
  ).join(' ').trim();
  const before = prefix.trimEnd();
  return `${before}${before && transcript ? ' ' : ''}${transcript}`;
}

/** Append final email dictation, treating a standalone result as a body command. */
export function appendEmailDictation(value: string, phrases: string[], field: 'subject' | 'body'): string {
  for (const spoken of phrases) {
    const phrase = spoken.trim();
    if (!phrase) continue;

    const command = field === 'body'
      ? /^command\s+new\s+(paragraph|line)[.,!?;:]?$/i.exec(phrase)
      : null;
    if (command) {
      value += command[1].toLowerCase() === 'paragraph' ? '\n\n' : '\n';
    } else {
      value += (value && !/\s$/.test(value) ? ' ' : '') + phrase;
    }
  }
  return value;
}

/** Email uses final results only; avoid repeating cumulative results from one session. */
export function finalEmailSpeechPhrases(
  event: { resultIndex?: number; results: BrowserSpeechRecognitionResultList },
  acceptedFinals: Set<number>,
): string[] {
  const finalPhrases: string[] = [];
  for (let i = Math.max(0, event.resultIndex ?? 0); i < event.results.length; i++) {
    const result = event.results[i];
    if (!result || result.isFinal === false || acceptedFinals.has(i)) continue;
    const phrase = result[0]?.transcript?.trim();
    if (!phrase) continue;
    acceptedFinals.add(i);
    finalPhrases.push(phrase);
  }
  return finalPhrases;
}

export function emailDictationError(error?: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone or speech access is blocked. Allow microphone access for this site, or use the microphone on your device keyboard.';
    case 'audio-capture':
      return 'No microphone was detected. Connect a microphone or use the microphone on your device keyboard.';
    case 'no-speech':
      return 'No speech was detected. Tap Start dictation, then speak a short phrase.';
    case 'network':
      return 'The browser speech service is unavailable. Use the microphone on your device keyboard or type your message.';
    case 'unsupported':
      return 'This browser does not support the app’s dictation button. Use the microphone on your device keyboard or type your message.';
    default:
      return 'Dictation could not start. Check your browser microphone settings, or use the microphone on your device keyboard.';
  }
}
