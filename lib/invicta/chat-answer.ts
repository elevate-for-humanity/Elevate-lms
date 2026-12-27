import 'server-only';
import { aiChat } from '@/lib/ai/ai-service';

/**
 * Plain-chat answers for the Invicta Studio (Elizabeth's ruling,
 * Dec 26, 2026): the Studio is fully usable with NO GitHub or Supabase
 * account connected. Connecting accounts is an optional plug-in that
 * unlocks jobs which run inside the customer's own repository and
 * project — it is never a precondition for talking to the crew, asking
 * questions, or browsing plugins.
 *
 * A plain message (not a job directive) therefore always gets a real
 * answer from the studio. The answer is composed by the platform's own
 * model runtime, grounded in the facts below; if the model runtime is
 * unavailable, a deterministic grounded answer is returned for the
 * questions it can cover and an honest studio reply otherwise. A plain
 * message is never answered with a demand to connect accounts, and it
 * is never charged credits — only job directives are metered.
 */

const STUDIO_FACTS = [
  'Elevate for Humanity is a workforce training and apprenticeship platform based in Indianapolis, Indiana (elevateforhumanity.org), founded and directed by Elizabeth Greene. It runs registered apprenticeship and career-training programs — including barbering, cosmetology, esthetics, manicuring, HVAC, CDL, CNA, bookkeeping, culinary arts and more — with program holders, host shops, and workforce partners such as WorkOne.',
  'Invicta is Elevate for Humanity\u2019s autonomous coding studio: a crew of AI specialists — PARIS (engineering and repair), ELLIE (curriculum), LIZZY (logistics) and ZORA (compliance) — that takes jobs and works on them with a full step-and-event ledger the customer can inspect.',
  'Inside Invicta, customers chat with the crew, ask questions, browse plug-ins, and direct jobs. Connecting their own GitHub and Supabase accounts is an OPTIONAL plug-in: it provisions a workspace in the customer\u2019s own accounts so code jobs can run against their own repository and project. Nothing about chatting, asking questions, or browsing plug-ins requires a connection.',
  'A job that genuinely needs the workspace asks for the connection at the point of need, waits without charge, and picks up where it left off once the accounts are connected.',
].join('\n');

const SYSTEM_PROMPT = [
  'You are the Invicta Studio assistant, speaking for the Invicta crew inside the customer\u2019s Studio chat.',
  'Answer the customer\u2019s message directly, helpfully and briefly, in plain language.',
  'Ground every factual claim about Elevate for Humanity or Invicta in these facts:',
  STUDIO_FACTS,
  'Never tell the customer they must connect GitHub or Supabase before you can talk with them or answer questions — connections are optional plug-ins that only unlock jobs running in their own repository and project.',
  'If the customer describes work they want done, explain what the crew could do with it and that they can direct it as a job from this chat; if that job needs their workspace, say it will ask for the connection when it reaches that point and wait free of charge until then.',
  'Do not invent prices, dates, program details or capabilities beyond the facts above. If you do not know something, say so plainly and offer what you can do instead.',
].join('\n\n');

function fallbackAnswer(message: string): string {
  const text = message.toLowerCase();
  if (/elevate for humanity|elevateforhumanity/.test(text)) {
    return 'Elevate for Humanity is a workforce training and apprenticeship platform based in Indianapolis, Indiana, founded and directed by Elizabeth Greene. It runs registered apprenticeship and career-training programs — barbering, cosmetology, esthetics, manicuring, HVAC, CDL, CNA, bookkeeping, culinary arts and more — with program holders, host shops, and workforce partners such as WorkOne. Invicta, the studio you are chatting in, is Elevate\u2019s own autonomous coding studio.';
  }
  if (/invicta/.test(text)) {
    return 'Invicta is Elevate for Humanity\u2019s autonomous coding studio: a crew of AI specialists — PARIS (engineering and repair), ELLIE (curriculum), LIZZY (logistics) and ZORA (compliance) — that takes jobs and works on them with a full step-and-event ledger you can inspect. You can chat, ask questions and browse plug-ins right away; connecting your own GitHub and Supabase accounts is an optional plug-in that unlocks jobs running in your own repository and project.';
  }
  if (/connect|github|supabase|repository|repo\b/.test(text)) {
    return 'Connecting your GitHub and Supabase accounts is an optional plug-in — it is never required to chat, ask questions, or browse plug-ins. It unlocks jobs that run inside your own repository and project: when a job reaches the point where it needs your workspace, it will ask for the connection right here, wait without charging you, and pick up where it left off once you connect.';
  }
  if (/price|pricing|cost|plan|credit/.test(text)) {
    return 'Invicta runs on plans and credits: chatting and asking questions are free, and only job directives are metered in credits. You can see the current plans and credit packs on the Invicta plan page in the store — and a job that is waiting for a workspace connection is never charged while it waits.';
  }
  if (/^(hi|hello|hey)\b/.test(text)) {
    return 'Hello — you are talking with the Invicta studio crew. Ask me anything about Elevate for Humanity or Invicta, browse the plug-ins, or describe a job and tick \u201cDirect a job from this message\u201d and the crew will take it from there.';
  }
  return 'I can answer questions about Elevate for Humanity and Invicta, explain the plug-ins and connectors, and help you shape a job for the crew. Ask me anything — no account connection is needed to talk here. If you describe the work you want done, I will tell you exactly what the crew can do with it and what it would need from you, and only at the point a job truly needs your own repository or project will it ask you to connect them.';
}

export async function answerInvictaChatMessage(message: string): Promise<string> {
  try {
    const result = await aiChat({
      providerPolicy: 'owned-only',
      // A customer is waiting on this answer: route it to the GPU tier.
      // The owned provider falls back to CPU (and marks the result) when
      // the GPU endpoint is unavailable, so this can only get faster,
      // never fail toward outage.
      inferenceTier: 'gpu',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: message },
      ],
      temperature: 0.4,
      maxTokens: 600,
      signal: AbortSignal.timeout(45000),
    });
    const content = result.content?.trim();
    if (content) return content;
  } catch {
    // The owned model runtime is unavailable: fall through to the
    // grounded deterministic answer rather than leaving the customer
    // with silence or a connect demand.
  }
  return fallbackAnswer(message);
}
