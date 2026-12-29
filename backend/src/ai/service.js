import { z } from 'zod';
import { createOpenAIClient } from './openai.js';
import { describePlan } from '../scheduling/engine.js';

const taskInsightSchema = z.object({
  suggestedCategory: z.string().trim().max(80).optional().nullable(),
  suggestedSteps: z.array(z.string().trim().min(1).max(180)).min(2).max(6),
  summary: z.string().trim().min(1).max(320),
});

const CATEGORY_HINTS = [
  ['mathematics', ['math', 'algebra', 'geometry', 'calculus', 'equation', 'statistics', 'probability']],
  ['programming', ['code', 'coding', 'program', 'javascript', 'python', 'java', 'react', 'algorithm', 'bug', 'api']],
  ['science', ['biology', 'chemistry', 'physics', 'science', 'lab', 'experiment']],
  ['revision', ['revise', 'revision', 'review', 'exam', 'test', 'prepare', 'practice']],
  ['reading', ['read', 'chapter', 'article', 'essay', 'notes']],
  ['writing', ['write', 'writing', 'essay', 'report', 'assignment', 'draft']],
];

function stripJsonFence(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  }
  return trimmed;
}

function guessCategory(title, notes) {
  const text = `${title} ${notes ?? ''}`.toLowerCase();
  for (const [category, keywords] of CATEGORY_HINTS) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      return category.charAt(0).toUpperCase() + category.slice(1);
    }
  }
  return null;
}

export function buildRuleBasedTaskInsights({ title, notes, category, estimatedMinutes }) {
  const suggestedCategory = category?.trim() || guessCategory(title, notes);
  const minutes = Number(estimatedMinutes) || 45;
  const multiSession = minutes > 45;
  const suggestedSteps = [
    `Look over your notes and materials for "${title.trim()}" and note the first small step.`,
    multiSession
      ? 'Break the work into a few focused sessions and keep a short break between them.'
      : 'Work through the main part in one focused session, pausing if you need to clarify something.',
    'At the end, note what is finished and what still needs a little time.',
  ];
  return {
    source: 'rules',
    suggestedCategory: suggestedCategory ?? null,
    suggestedSteps,
    summary: suggestedCategory
      ? `This looks like ${suggestedCategory.toLowerCase()} work. A small first step usually makes it easier to begin.`
      : 'A calm first step and a short check at the end will make this easier to follow through.',
  };
}

export async function getTaskUnderstanding(input) {
  const fallback = buildRuleBasedTaskInsights(input);
  if (!process.env.OPENAI_API_KEY) return fallback;

  try {
    const client = createOpenAIClient();
    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You help a student understand a study task. Reply with JSON only using keys suggestedCategory (string or null), suggestedSteps (array of 2-5 short strings), summary (one short supportive sentence). Do not suggest or change the planned duration. Do not shame the student.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            title: input.title,
            notes: input.notes ?? null,
            category: input.category ?? null,
            plannedDurationMinutes: input.estimatedMinutes,
          }),
        },
      ],
    });
    const content = completion.choices?.[0]?.message?.content;
    if (!content) return fallback;
    const parsed = taskInsightSchema.safeParse(JSON.parse(stripJsonFence(content)));
    if (!parsed.success) return fallback;
    return {
      source: 'ai',
      suggestedCategory: parsed.data.suggestedCategory ?? fallback.suggestedCategory,
      suggestedSteps: parsed.data.suggestedSteps,
      summary: parsed.data.summary,
    };
  } catch {
    return fallback;
  }
}

export async function getScheduleExplanation({ plan, tasks = [] }) {
  const fallback = `Your study plan is ready for today. ${describePlan(plan)}`;
  if (!process.env.OPENAI_API_KEY) {
    return { source: 'rules', explanation: fallback };
  }

  try {
    const client = createOpenAIClient();
    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: 'Explain a student study schedule in two or three calm, practical sentences. Do not invent durations or tasks. Do not use forceful or guilt-inducing language. Mention unfinished tasks gently if any are unscheduled.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            date: plan.date,
            totalStudyMinutes: plan.totalStudyMinutes,
            totalBreakMinutes: plan.totalBreakMinutes,
            blocks: (plan.blocks ?? []).map((block) => ({
              type: block.type,
              title: block.title,
              durationMinutes: block.durationMinutes,
            })),
            unscheduledTasks: (plan.unscheduledTasks ?? []).map((task) => ({
              title: task.title,
              reason: task.message,
            })),
            tasks: tasks.map((task) => ({ title: task.title, priority: task.priority })),
          }),
        },
      ],
    });
    const content = completion.choices?.[0]?.message?.content?.trim();
    if (!content) return { source: 'rules', explanation: fallback };
    return { source: 'ai', explanation: content.slice(0, 600) };
  } catch {
    return { source: 'rules', explanation: fallback };
  }
}

export function progressMessage({ totalTasks, completedTasks, pendingTasks, movedToFuture }) {
  if (!totalTasks) return 'There is no plan for this day yet. We can make one when you are ready.';
  if (completedTasks === totalTasks) return "You've made good progress today.";
  if (movedToFuture > 0 && completedTasks === 0) {
    return 'We can adjust the remaining plan and carry unfinished work into a suitable future slot.';
  }
  if (completedTasks > 0) return "That's one more task taken care of. Keep going at a pace that works for you.";
  if (pendingTasks > 0) return 'Your plan is ready when you are. Start with the task that feels easiest to begin.';
  return "You've made good progress today.";
}
