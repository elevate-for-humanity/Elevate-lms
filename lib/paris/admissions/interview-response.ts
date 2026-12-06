import { z } from 'zod';

export const noResumableInterview = 'No resumable application interview found';

// Validate the fields the workspace renders or submits before storing a
// response in React state. The server may include additional journal data.
export const interviewSession = z.object({
  ok: z.literal(true),
  projectId: z.string().min(1),
  state: z.object({
    locale: z.enum(['en', 'es']),
    answers: z.record(z.string(), z.string()),
    pendingConfirmation: z.object({ field: z.string(), value: z.string() }).nullish(),
  }),
  progress: z.object({
    percent: z.number(),
    required: z.array(z.string()),
    complete: z.array(z.string()),
  }),
  nextQuestion: z.object({
    field: z.string(),
    prompt: z.string(),
    help: z.string().optional(),
    options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
    critical: z.boolean(),
    required: z.boolean(),
  }).nullable(),
  messages: z.array(z.object({
    id: z.string(), role: z.string(), content: z.string(), input_mode: z.string().nullish(),
  })),
  readyForSubmission: z.boolean(),
  applicationPayload: z.record(z.string(), z.unknown()).nullable(),
});

export type InterviewResponse = z.infer<typeof interviewSession>;
