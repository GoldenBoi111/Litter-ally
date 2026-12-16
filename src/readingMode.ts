import type { TeachingPlan } from './lessonAgent'

/** A reading session needs source context, without a generated course or diagnostic. */
export function readingPlan(title: string): TeachingPlan {
  return {
    title, thesis: 'Read at your own pace and ask about the parts you want explained.',
    audience: 'Reader', totalMinutes: 0, learningObjectives: [], prerequisites: [], misconceptions: [], finalChallenge: '',
    sessions: [{ title: 'Reading and questions', minutes: 0, goal: 'Explain only what the reader asks about.', concepts: [], activities: [], narration: '', sourcePages: [1], pageFocus: 'The passage or concept in the reader’s question.', diagrams: [], checkForUnderstanding: '' }],
  }
}

export function isReadingPlan(plan: TeachingPlan | null): boolean {
  return Boolean(plan && plan.audience === 'Reader' && plan.totalMinutes === 0 && !plan.conceptMap?.length)
}
