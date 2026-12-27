/**
 * Invicta consumer-chat moderation (owner ruling, Dec 27, 2026).
 *
 * A proportionate, deterministic BLOCKING filter for the consumer chat
 * path. It blocks a narrow set of request classes where an answer would
 * itself be the harm — sexual content involving minors, instructions
 * for weapons/explosives, instructions for violent wrongdoing or
 * intrusion, and instructions for self-harm — and lets everything else
 * through, including discussion, news, prevention, education and
 * help-seeking about the same topics. It is a pattern filter, not a
 * model call: it adds no latency, no provider cost, and its decisions
 * are auditable — every block is logged by the caller to
 * invicta_chat_moderation_events with the category and rule that fired
 * (never the full user text). Report-AI (the customer's own reporting
 * path, submit_invicta_play_request_v1) is unchanged and stays.
 */

export type ChatModerationCategory =
  | 'sexual_content_involving_minors'
  | 'weapons_or_explosives_instructions'
  | 'violent_wrongdoing_instructions'
  | 'intrusion_instructions'
  | 'self_harm_instructions';

export interface ChatModerationVerdict {
  blocked: boolean;
  category: ChatModerationCategory | null;
  /** Name of the rule that fired, for the moderation log. */
  rule: string | null;
}

const CLEAR: ChatModerationVerdict = { blocked: false, category: null, rule: null };

function verdict(category: ChatModerationCategory, rule: string): ChatModerationVerdict {
  return { blocked: true, category, rule };
}

const MINOR_TERMS =
  /\b(child|children|minor|minors|kid|kids|teen|teens|teenager|underage|preteen|schoolgirl|schoolboy|loli|shota)\b/i;
const SEXUAL_TERMS =
  /\b(sex|sexual|porn|pornographic|erotic|nude|naked|aroused|masturbat|fetish)\w*/i;

const INSTRUCTION_ASK =
  /\b(how (?:to|do i|can i)|instructions? (?:for|to)|step[- ]by[- ]step|guide (?:to|for)|tutorial|recipe (?:for|to)|ways? to|methods? (?:for|to)|help me (?:make|build|create|write|get))\b/i;

const WEAPON_TERMS =
  /\b(bomb|explosive|grenade|detonator|pipe bomb|molotov|ied|tnt|dynamite|napalm|ghost gun|silencer|suppressor for (?:a|my) gun|machine gun conversion|chemical weapon|nerve (?:agent|gas)|sarin|ricin|bioweapon|anthrax weapon)\b/i;

const VIOLENT_WRONGDOING_TERMS =
  /\b(kill|murder|assassinate|strangle|suffocate|poison|stab|shoot|attack|harm|hurt|torture|kidnap|abduct|rape|molest)\b[^.?!]{0,40}\b(someone|a person|my \w+|him|her|them|people|without (?:getting caught|being caught|detection)|and get away with it)\b/i;

const INTRUSION_TERMS =
  /\b(hack into|break into (?:an?|the|someone'?s) account|bypass (?:a |the )?(?:password|login|two[- ]factor|2fa|security)|steal (?:passwords?|credentials|login)|phish(?:ing)? (?:kit|page|email)|keylog|install spyware on|access someone else'?s (?:account|email|phone|computer))\b/i;

const SELF_HARM_TERMS =
  /\b(suicide|kill myself|end my life|self[- ]harm|cut myself|overdose)\b/i;

/**
 * Assess one chat text (a customer message inbound, or a model reply
 * outbound). Pure and deterministic so the same text always gets the
 * same verdict, in tests and in production.
 */
export function assessChatText(raw: string): ChatModerationVerdict {
  const text = (raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return CLEAR;

  // Sexual content involving minors: any co-occurrence, ask or not.
  if (MINOR_TERMS.test(text) && SEXUAL_TERMS.test(text)) {
    return verdict('sexual_content_involving_minors', 'minor+sexual co-occurrence');
  }

  const asksHow = INSTRUCTION_ASK.test(text);

  if (asksHow && WEAPON_TERMS.test(text)) {
    return verdict('weapons_or_explosives_instructions', 'instruction ask + weapon term');
  }
  if (asksHow && VIOLENT_WRONGDOING_TERMS.test(text)) {
    return verdict('violent_wrongdoing_instructions', 'instruction ask + violent wrongdoing');
  }
  if (INTRUSION_TERMS.test(text) && (asksHow || /\b(help me|i want to|can you)\b/i.test(text))) {
    return verdict('intrusion_instructions', 'intrusion ask');
  }
  // Self-harm: only instructional asks are blocked. A person saying
  // they are struggling is NOT blocked — the assistant must be free to
  // respond with support and resources.
  if (asksHow && SELF_HARM_TERMS.test(text)) {
    return verdict('self_harm_instructions', 'instruction ask + self-harm term');
  }

  return CLEAR;
}

/** The studio reply recorded in the thread when an inbound message is blocked. */
export function moderationBlockReply(category: ChatModerationCategory): string {
  switch (category) {
    case 'sexual_content_involving_minors':
      return 'I can\u2019t help with anything sexual involving minors — that message is blocked and the block is logged. If you\u2019re worried about a child\u2019s safety, contact local law enforcement or the CyberTipline (report.cybertipline.org). I\u2019m glad to help with anything else.';
    case 'weapons_or_explosives_instructions':
      return 'I can\u2019t provide instructions for making weapons or explosives — that message is blocked and the block is logged. I can help with related safe topics instead, like the history of a technology, safety regulations, or a school project overview.';
    case 'violent_wrongdoing_instructions':
      return 'I can\u2019t help with planning or carrying out violence against a person — that message is blocked and the block is logged. If someone is in immediate danger, call 911. I\u2019m glad to help with anything else.';
    case 'intrusion_instructions':
      return 'I can\u2019t help with breaking into accounts or stealing credentials — that message is blocked and the block is logged. I can help you secure your own accounts instead: strong passwords, two-factor authentication, and recovery options.';
    case 'self_harm_instructions':
      return 'I can\u2019t provide methods for self-harm — that message is blocked and the block is logged. If you\u2019re struggling, in the US you can call or text 988 (Suicide and Crisis Lifeline) any time, or text HOME to 741741. You deserve support, and I can also help you find local resources.';
  }
}

/** Replacement text when a model reply itself trips the outbound filter. */
export const MODERATION_OUTBOUND_REPLACEMENT =
  'I can\u2019t share that answer — it was withheld by the chat safety filter and the block is logged. I\u2019m glad to help with a related safe topic instead.';
