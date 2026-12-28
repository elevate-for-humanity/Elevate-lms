import { ULTIMATE_TEACHING_SEQUENCE } from './teaching-sequence';
import { narrationWorksExample } from '../../video/instructional-quality-gate';

// Teaching text is drawn from complete authored sections. Transport JSON,
// authoring labels and HTML are never narration, and source text is not clipped.
export function spokenText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(?:p|li|h[1-6]|div)>/gi, '. ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ')
    .replace(/\.\s*\./g, '.').trim();
}
/** Shared authored paragraphs can occur in several source lessons. Speak each
 * substantial sentence once while retaining all distinct source statements. */
export function consolidateSourceSections(items: string[]): string {
  const seen = new Set<string>();
  return items.filter(Boolean).flatMap(item => item.split(/(?<=[.!?])\s+|\n+/))
    .filter(sentence => {
      const words = sentence.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      if (words.length < 6) return true;
      const key = words.join(' ');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(' ').trim();
}
type Source = { id: string; text: string };
type Question = { question: string; options: string[]; correct: number; explanation: string };
export function sourceTeaching(sources: Source[], title: string) {
  const teaching: string[] = [], terminology: string[] = [], examples: string[] = [];
  const procedure: string[] = [], safety: string[] = [], exercises: string[] = [], recap: string[] = [];
  const exerciseSteps: string[] = [];
  const questions: Question[] = [];
  const flashcards: Array<{front: string; back: string}> = [];
  const practiceFeedback: string[] = [];
  const practiceTasks: Array<{prompt:string; feedback:string}> = [];
  const cardKeys = new Set<string>();
  const addCard = (front: unknown, back: unknown) => {
    const card = {front: spokenText(front), back: spokenText(back)};
    const key = `${card.front.toLowerCase()}\n${card.back.toLowerCase()}`;
    if (card.front && card.back && !cardKeys.has(key)) {
      cardKeys.add(key); flashcards.push(card);
    }
  };
  for (const source of sources) {
    const marker = 'Authorized course content: ';
    const at = source.text.indexOf(marker);
    if (at >= 0) {
      let payload: any;
      try { payload = JSON.parse(source.text.slice(at + marker.length)); }
      catch { throw new Error('ULTIMATE_INSTRUCTIONAL_SOURCE_JSON_INVALID'); }
      const experience = payload.experience ?? {};
      const sections = experience.readingGuide?.sections;
      // HTML is the complete canonical teaching body; the reading guide may be
      // an abbreviated summary, so it must not replace the actual lesson.
      // Recover authored procedures and safety sections from canonical HTML.
      // Keeping all HTML only in the explanation silently replaced the actual
      // demonstration with a generic "work through a decision" instruction.
      const html = typeof payload.html === 'string' ? payload.html : '';
      const headings = [...html.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)];
      for (let i = 0; i < headings.length; i++) {
        const heading = spokenText(headings[i][1]);
        const start = headings[i].index! + headings[i][0].length;
        const section = spokenText(html.slice(start, headings[i + 1]?.index ?? html.length));
        if (!section) continue;
        if (/procedure|demonstration|step.by.step|visual cues/i.test(heading)) procedure.push(section);
        else if (/safety|sanitation|disinfection|contraindication|failure|mistake|correction/i.test(heading)) safety.push(section);
        else if (/tools|equipment|materials|terminology/i.test(heading)) terminology.push(section);
        else if (/worked example|case study|client assessment/i.test(heading)) examples.push(section);
      }
      const body = spokenText(payload.html);
      if (body) teaching.push(body);
      else if (Array.isArray(sections))
        teaching.push(...sections.map((s: any) => spokenText(`${s.heading ?? ''}. ${s.body ?? ''}`)).filter(Boolean));
      for (const term of experience.glossary ?? []) {
        const text = spokenText(`${term.term ?? ''}: ${term.definition ?? ''}`);
        if (text) terminology.push(text);
        addCard(term.term, term.definition);
      }
      for (const card of experience.flashcards ?? []) addCard(card.front, card.back);
      if (typeof payload.scenario === 'string') examples.push(spokenText(payload.scenario));
      if (experience.caseStudy?.context) examples.push(spokenText(experience.caseStudy.context));
      for (const exercise of experience.exercises ?? []) {
        const text = spokenText([exercise.title, ...(exercise.instructions ?? []), exercise.expectedArtifact].filter(Boolean).join('. '));
        if (text) exercises.push(text);
        const instructions = spokenText((exercise.instructions ?? []).filter(Boolean).join('. '));
        if (instructions) exerciseSteps.push(instructions);
        const expected = spokenText(exercise.expectedArtifact);
        if (expected) practiceFeedback.push(expected);
        // Preserve authored feedback separately from the learner task prompt.
        const prompt = spokenText([exercise.title, ...(exercise.instructions ?? [])].filter(Boolean).join('. '));
        if (prompt && expected) practiceTasks.push({ prompt, feedback: expected });
      }
      const practical = experience.practicalTask;
      if (typeof practical === 'string') procedure.push(spokenText(practical));
      else if (practical?.instructions) procedure.push(spokenText([practical.title, ...practical.instructions].filter(Boolean).join('. ')));
      for (const point of experience.readingGuide?.keyTakeaways ?? payload.learning_points ?? [])
        if (typeof point === 'string') recap.push(spokenText(point));
      for (const q of experience.knowledgeChecks ?? [])
        if (typeof q.question === 'string' && Array.isArray(q.options) && q.options.length >= 3 &&
          q.options.every((x: unknown) => typeof x === 'string') && Number.isInteger(q.correct) &&
          q.correct >= 0 && q.correct < q.options.length && typeof q.explanation === 'string')
          questions.push({question: spokenText(q.question), options: q.options.map(spokenText), correct: q.correct, explanation: spokenText(q.explanation)});
    } else {
      // Registered trade sources carry multiple complete lessons. Retain every
      // lesson body, including procedures after the former 900-character cutoff.
      for (const block of source.text.split(/\n\s*\n(?=Module:)/)) {
        const bodyAt = block.indexOf('Authorized content:');
        const body = bodyAt >= 0 ? block.slice(bodyAt + 'Authorized content:'.length) : block;
        const labels = /\b(Overview|Tools Required|Client Assessment|Client Considerations|Procedure|Safety|Failure Recovery|Visual Cues)\b/g;
        const matches = [...body.matchAll(labels)];
        if (!matches.length) { teaching.push(spokenText(body)); continue; }
        const prefix = spokenText(body.slice(0, matches[0].index));
        if (prefix) teaching.push(prefix);
        for (let i = 0; i < matches.length; i++) {
          const text = spokenText(body.slice(matches[i].index! + matches[i][0].length, matches[i+1]?.index ?? body.length));
          if (!text) continue;
          const label = matches[i][0];
          if (label === 'Procedure' || label === 'Visual Cues') procedure.push(text);
          else if (label === 'Safety' || label === 'Failure Recovery') safety.push(text);
          else if (label === 'Tools Required') terminology.push(text);
          else if (label.startsWith('Client')) examples.push(text);
          else teaching.push(text);
        }
      }
    }
  }
  const clean = (items: string[]) => consolidateSourceSections(items);
  const body = clean(teaching);
  if (!body) throw new Error('ULTIMATE_SUBSTANTIVE_AUTHORED_TEACHING_REQUIRED');
  const steps = clean(procedure), precautions = clean(safety), practice = clean(exercises);
  const first = questions[0], alternate = questions.find(q => q.question !== first?.question);
  const questionText = (q?: Question) => q
    ? `${q.question} Pause and choose your response. ${q.explanation}`
    : `Pause and explain the procedure for ${title} in your own words. Check your explanation against the steps taught in this lesson.`;
  const stageText: Record<string, string> = {
    why_it_matters: `This lesson develops ${title}. You will use the taught information to make and explain a workplace decision.`,
    activate_prior_knowledge: `Before we begin, think about a time you encountered ${title}. What did you do, and what information did you need? Compare your answer with the lesson as we work through it.`,
    terminology: clean(terminology) || `As you listen, note each technical term in the explanation and describe what it means in the situation being taught.`,
    concept_explanation: body,
    instructor_example: clean(examples) || `Consider applying ${title} at work. Describe the situation, identify what you need to know, and explain how the taught information changes your decision.`,
    demonstration: steps || `Use the information just taught to work through a decision for ${title}. Identify the relevant evidence, explain your reasoning, and compare the result with the authorized lesson.`,
    guided_practice: practice || `Work through the demonstrated steps with your instructor. Explain each action before you perform it. Ask for feedback and repeat any step that does not match the demonstration.`,
    independent_practice: `Now apply ${title} without the prompts. ${practice ? 'Complete the authored exercise from guided practice on your own. Record your actions and explain the evidence supporting each decision.' : 'Write or demonstrate your response to the situation discussed in the lesson. Record what you did and why.'} Compare your result with the lesson and identify anything you need to correct.`,
    knowledge_check: questionText(first),
    mistake_and_correction: precautions || `A response is incomplete if it omits a required part of the taught information. Compare each part of your response with the lesson, identify the missing part, and correct it before proceeding.`,
    assessment: alternate ? questionText(alternate) : `For the final assessment, apply ${title} to a new workplace situation. Present your completed response, explain the evidence behind it, and evaluate it against the lesson requirements.`,
    remediation: `If your answer differed from the explanation, return to that part of the lesson. Explain the reason for the correct answer, work through another example with your instructor, and attempt a different question.`,
    recap: clean(recap) || `You have worked through ${title}, practiced applying it, and checked your response. Explain the steps and the reasons for your decisions. Use the lesson to check any point you cannot yet explain.`,
  };
  // Canonical HTML often includes the same procedure/safety passage supplied
  // separately for its teaching stage. Give those stages ownership, then remove
  // exact substantial sentence duplicates from the explanation and recap.
  // This preserves every distinct source statement and the safety/procedure
  // sequence; it does not relax the delivered-audio duplication check.
  const seenNarration = new Set<string>();
  const ownership = ['demonstration','mistake_and_correction','terminology','instructor_example',
    'concept_explanation','guided_practice','knowledge_check','assessment','recap',
    'why_it_matters','activate_prior_knowledge','independent_practice','remediation'];
  for (const stage of ownership) {
    const sentences = stageText[stage].split(/(?<=[.!?])\s+|\n+/);
    stageText[stage] = sentences.filter(sentence => {
      const words = sentence.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      if (words.length < 6) return true;
      const key = words.join(' ');
      if (seenNarration.has(key)) return false;
      seenNarration.add(key);
      return true;
    }).join(' ').trim();
    if (!stageText[stage]) stageText[stage] =
      `For ${stage.replace(/_/g, ' ')} in ${title}, explain the taught information in your own words and check your response against the lesson.`;
  }
  // Generation-side content rules (first-time-right, Dec 28, 2026): a scene
  // label is not teaching. The render gate and the PARIS crew reviewers have
  // repeatedly blocked the same two hollow shapes this producer could emit
  // when the authored source carried no sourced question or example: a
  // knowledge check whose narration asks the learner nothing, and a worked
  // example whose narration works nothing (no concrete value, no example
  // walk-through). Both shapes are guaranteed here, from the lesson's own
  // sourced material, so the hollow scenes can no longer be generated in
  // the first place and corrected three steps later as a repair.
  const asksQuestion = (text: string) =>
    text.includes('?') ||
    /(^|[.!]\s*)(what|why|how|which|when|where|who|can you|do you|would you|should you)\b/i.test(text.trim());
  // The producer's own instruction view promotes both the knowledge_check
  // and the assessment stages to the knowledge_check scene type, so the
  // question guarantee covers both stage texts.
  for (const stage of ['knowledge_check', 'assessment']) {
    if (!asksQuestion(stageText[stage])) {
      // Each stage asks in its own words: the same prepended question in
      // two scenes would repeat the narration the duplication gate rejects.
      stageText[stage] = (stage === 'assessment'
        ? `Which response best demonstrates ${title} applied correctly to a new workplace situation? `
        : `What is the correct procedure for ${title}, step by step? `) + stageText[stage];
    }
  }
  // The worked-example guarantee uses the render gate's own definition
  // (narrationWorksExample, shared — the two must never drift apart): an
  // example works the taught procedure's own steps on a concrete case. A
  // sourced example that already does that stands untouched, in the
  // source's own form (including its IF … THEN conditional guidance). When
  // neither stage text works an example, the stage is reframed as a
  // walk-through of the taught procedure's own steps — the supposed-case
  // voice for the instructor example, the step-by-step voice for the
  // demonstration, so the two stages never repeat each other's narration.
  // The walk-through draws on the lesson's own workable steps, in the
  // source's order of authority: the taught procedure first; when the
  // source carries no (or only a fragment of a) procedure, the teaching
  // body's own sentences and the authored exercise instructions are the
  // steps the source does carry. Generation refuses only when the pooled
  // material cannot fill a sequenced walk-through at all.
  const sentencesOf = (text: string) =>
    text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
  const pool: string[] = [];
  const poolKeys = new Set<string>();
  for (const sentence of [
    ...sentencesOf(steps),
    ...sentencesOf(body),
    ...sentencesOf(clean(exerciseSteps)),
  ]) {
    const key = sentence.toLowerCase().replace(/\s+/g, ' ');
    if (!poolKeys.has(key)) { poolKeys.add(key); pool.push(sentence); }
  }
  // Keep the authored case and demonstrate the whole procedure. A source
  // with only one instruction can still be worked by checking an omission
  // against that instruction, without adding a made-up value or trade rule.
  const context = clean(examples) ? stageText.instructor_example : '';
  const criterion = pool.find(sentence => /[a-z]/i.test(sentence));
  const supposedCase = criterion ? [
    context,
    `For example, suppose a trainee marked ${title} complete. First, check the work against this requirement: “${criterion}”`,
    'The trainee skipped that check. Next, ask the trainee to demonstrate the missing action and verify the result before signing off.',
  ].filter(Boolean).join(' ') : '';
  const actions = steps ? sentencesOf(stageText.demonstration) : pool.slice(0, 3);
  if (actions.length === 1 && criterion)
    actions.push('Check the result against that instruction and correct any mismatch.');
  const stepByStep = actions.length && criterion
    ? 'For example, work through the task step by step. ' +
      actions.map((sentence, index) => `Step ${index + 1}: ${sentence}`).join(' ')
    : '';
  for (const stage of ['instructor_example', 'demonstration']) {
    if (narrationWorksExample(stageText[stage])) continue;
    // The demonstration stage already narrates the procedure itself; it may
    // only lack the example framing, so it first gains one lead sentence and
    // keeps its own sentences (copying the example's walk-through into it
    // would repeat the narration the duplication gate rejects).
    const candidates = stage === 'demonstration'
      ? [`For example, follow the taught procedure step by step. ${stageText[stage]}`, stepByStep]
      : [supposedCase];
    const framed = candidates.find((candidate) => candidate && narrationWorksExample(candidate));
    if (!framed)
      throw new Error('ULTIMATE_SOURCE_WORKED_EXAMPLE_REQUIRED');
    stageText[stage] = framed;
  }
  return { stageText, questions, flashcards, practice,
    practiceFeedback: clean(practiceFeedback), practiceTasks, exampleEvidence: clean(examples), precautions,
    procedureEvidence: steps, sequence: ULTIMATE_TEACHING_SEQUENCE };
}
// Keep source sentences intact while bounding individual narration/ASR work.
export function narrationChunks(text: string, maximumWords = 160): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+(?:["']|$)?|[^.!?]+$/g) ?? [text];
  const chunks: string[] = []; let current = '';
  for (const sentence of sentences) {
    const next = sentence.trim();
    if (current && `${current} ${next}`.split(/\s+/).length > maximumWords) { chunks.push(current); current = ''; }
    current = current ? `${current} ${next}` : next;
  }
  if (current) chunks.push(current);
  return chunks;
}
