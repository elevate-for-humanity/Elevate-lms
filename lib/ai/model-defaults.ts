/**
 * Model-defaults registry — the single home for fallback model names.
 *
 * Until Dec 24, 2026, fallback model names were pinned as literals at each
 * call site ('gpt-4.1-mini' in three places in the OpenAI provider, TTS
 * model names in the video stack, an authoring model in the course
 * builder). Preview models are retired by providers on their own schedule,
 * and each pinned site would fail independently when one disappears. Call
 * sites now read from here; each default can be overridden by env
 * (platform config) in one place, and a provider-model self-test has one
 * list to exercise.
 */
export const MODEL_DEFAULTS = {
  openaiChat: process.env.AI_MODEL_OPENAI_CHAT?.trim() || 'gpt-4.1-mini',
  openaiTts: process.env.AI_MODEL_OPENAI_TTS?.trim() || 'gpt-4o-mini-tts',
  geminiTts: process.env.AI_MODEL_GEMINI_TTS?.trim() || 'gemini-2.5-flash-preview-tts',
  teachingAuthoring:
    process.env.AI_MODEL_TEACHING_AUTHORING?.trim() || 'gemini-3.8-flash',
} as const;
