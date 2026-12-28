export const UNIVERSAL_TEACHING_REQUIREMENTS: string;
export function assertUniversalTeachingBlueprint(blueprint: unknown): void;
export function requireSourceTeachingTasks(evidence: { exampleEvidence: string; procedureEvidence: string; practiceTasks: Array<{prompt: string; feedback: string}>; questions: Array<{question: string; explanation: string}> }): {guided: {prompt: string; feedback: string}; independent: {prompt: string; feedback: string}};
