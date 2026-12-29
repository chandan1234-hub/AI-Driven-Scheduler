import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { addDays, weekdayKey } from '../src/lib/time.js';
import { createMemoryDatabase } from './helpers/memoryDatabase.js';

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

async function createTestApp(context) {
  const { database, state } = createMemoryDatabase();
  const app = await buildApp({ logger: false, prisma: database });
  context.after(() => app.close());
  return { app, state };
}

async function api(app, method, url, payload) {
  const response = await app.inject({
    method,
    url: `/api/v1${url}`,
    ...(payload === undefined ? {} : { payload }),
  });
  return { response, body: response.json() };
}

test('preferences, weekly availability, timezone deadlines, and task editing work together', async (context) => {
  const { app } = await createTestApp(context);
  const targetDate = addDays(todayUtc(), 32);

  const prefSave = await api(app, 'POST', '/preferences', {
    timezone: 'Asia/Kolkata',
    focusMinutes: 45,
    breakMinutes: 10,
    allowSplitTasks: true,
    planningHorizonDays: 7,
    weeklyAvailability: [{
      weekday: weekdayKey(targetDate),
      startTime: '09:00',
      endTime: '12:00',
    }],
  });
  assert.equal(prefSave.response.statusCode, 200);
  assert.equal(prefSave.body.data.timezone, 'Asia/Kolkata');

  const availability = await api(app, 'GET', `/availability?date=${targetDate}`);
  assert.equal(availability.response.statusCode, 200);
  assert.equal(availability.body.data.source, 'weekly');
  assert.equal(availability.body.data.availableMinutes, 180);

  const created = await api(app, 'POST', '/tasks', {
    tasks: [{
      title: 'Write history essay',
      estimatedMinutes: 30,
      priority: 'MEDIUM',
      category: 'Writing',
      deadline: '2099-01-05',
      deadlineTime: '17:00',
    }],
  });
  assert.equal(created.response.statusCode, 201);
  const task = created.body.data.tasks[0];
  assert.equal(task.deadline, '2099-01-05T11:30:00.000Z');
  assert.equal(task.deadlineDate, '2099-01-05');
  assert.equal(task.deadlineTime, '17:00');
  assert.equal(task.isOverdue, false);

  const partialEdit = await api(app, 'PATCH', `/tasks/${task.id}`, {
    priority: 'HIGH',
    remainingMinutes: 25,
  });
  assert.equal(partialEdit.response.statusCode, 200);
  assert.equal(partialEdit.body.data.title, 'Write history essay');
  assert.equal(partialEdit.body.data.priority, 'HIGH');
  assert.equal(partialEdit.body.data.remainingMinutes, 25);

  const generated = await api(app, 'POST', '/schedules/generate', {
    date: targetDate,
    taskIds: [task.id],
  });
  assert.equal(generated.response.statusCode, 201);
  assert.equal(generated.body.data.totalAvailableMinutes, 180);
  assert.equal(generated.body.data.sessions.length, 1);
  assert.equal(generated.body.data.sessions[0].startTime, '09:00');
  assert.equal(generated.body.data.sessions[0].endTime, '09:25');

  const fetched = await api(app, 'GET', `/schedules/${targetDate}`);
  assert.equal(fetched.response.statusCode, 200);
  assert.equal(fetched.body.data.totalAvailableMinutes, 180);
  assert.equal(fetched.body.data.timezone, 'Asia/Kolkata');
});

test('schedule generation clearly reports overdue tasks and partial fits', async (context) => {
  const { app } = await createTestApp(context);
  const date = addDays(todayUtc(), 31);

  await api(app, 'POST', '/availability', {
    availableDate: date,
    startTime: '09:00',
    endTime: '11:00',
    preferredBreakMinutes: 10,
  });
  const created = await api(app, 'POST', '/tasks', {
    tasks: [
      { title: 'Old overdue task', estimatedMinutes: 30, priority: 'URGENT', deadline: '2020-01-01' },
      { title: 'Fits today', estimatedMinutes: 30, priority: 'HIGH' },
    ],
  });
  const [overdueTask, fitTask] = created.body.data.tasks;

  const generated = await api(app, 'POST', '/schedules/generate', {
    date,
    taskIds: [overdueTask.id, fitTask.id],
  });
  assert.equal(generated.response.statusCode, 201);
  const plan = generated.body.data;
  assert.equal(plan.sessions.length, 1);
  assert.equal(plan.sessions[0].title, 'Fits today');
  assert.equal(plan.unscheduledTasks.length, 1);
  assert.equal(plan.unscheduledTasks[0].reason, 'OVERDUE_DEADLINE');
  assert.match(plan.unscheduledTasks[0].message, /deadline/i);
  assert.ok(plan.warnings.some((warning) => /deadline/i.test(warning)));
});

test('manual schedule edits validate conflicts and locks, and regenerating preserves locked blocks', async (context) => {
  const { app } = await createTestApp(context);
  const date = addDays(todayUtc(), 33);

  const availability = await api(app, 'POST', '/availability', {
    availableDate: date,
    startTime: '09:00',
    endTime: '11:00',
    preferredBreakMinutes: 10,
  });
  const created = await api(app, 'POST', '/tasks', {
    tasks: [
      { title: 'Maths practice', estimatedMinutes: 45, priority: 'HIGH' },
      { title: 'Vocabulary review', estimatedMinutes: 30, priority: 'MEDIUM' },
    ],
  });
  const [maths, vocabulary] = created.body.data.tasks;

  const generated = await api(app, 'POST', '/schedules/generate', {
    availabilityId: availability.body.data.availabilityId,
    taskIds: [maths.id, vocabulary.id],
  });
  assert.equal(generated.response.statusCode, 201);
  const initial = generated.body.data;
  const studyBlocks = initial.sessions.filter((session) => session.type === 'STUDY');
  assert.equal(studyBlocks.length, 2);

  const conflict = await api(app, 'PATCH', `/schedule-blocks/${studyBlocks[1].id}`, {
    startTime: studyBlocks[0].startTime,
  });
  assert.equal(conflict.response.statusCode, 409);
  assert.equal(conflict.body.error.code, 'SCHEDULE_CONFLICT');

  const locked = await api(app, 'PATCH', `/schedule-blocks/${studyBlocks[0].id}`, { locked: true });
  assert.equal(locked.response.statusCode, 200);
  assert.equal(locked.body.data.locked, true);

  const lockedEdit = await api(app, 'PATCH', `/schedule-blocks/${studyBlocks[0].id}`, {
    startTime: '09:05',
  });
  assert.equal(lockedEdit.response.statusCode, 409);
  assert.equal(lockedEdit.body.error.code, 'BLOCK_LOCKED');

  const moved = await api(app, 'PATCH', `/schedule-blocks/${studyBlocks[1].id}`, {
    startTime: '10:30',
    durationMinutes: 25,
  });
  assert.equal(moved.response.statusCode, 200);
  assert.equal(moved.body.data.startTime, '10:30');
  assert.equal(moved.body.data.endTime, '10:55');

  const regenerated = await api(app, 'POST', '/schedules/generate', {
    availabilityId: availability.body.data.availabilityId,
    taskIds: [maths.id, vocabulary.id],
  });
  assert.equal(regenerated.response.statusCode, 201);
  const sessions = regenerated.body.data.sessions;
  const lockedBlock = sessions.find((session) => session.id === studyBlocks[0].id);
  assert.ok(lockedBlock);
  assert.equal(lockedBlock.locked, true);
  assert.equal(sessions.filter((session) => session.taskId === maths.id && session.type === 'STUDY').length, 1);

  const removed = await api(app, 'PATCH', `/schedule-blocks/${lockedBlock.id}`, {
    locked: false,
  });
  assert.equal(removed.response.statusCode, 200);
});

test('timer supports start, duplicate start, pause, resume, stop, recovery, and completion workflows', async (context) => {
  const { app, state } = await createTestApp(context);

  const created = await api(app, 'POST', '/tasks', {
    tasks: [
      { title: 'Timer task', estimatedMinutes: 45, priority: 'MEDIUM' },
      { title: 'Second timer task', estimatedMinutes: 30, priority: 'HIGH' },
      { title: 'Completion task', estimatedMinutes: 45, priority: 'HIGH' },
    ],
  });
  const [timerTask, interferenceTask, completionTask] = created.body.data.tasks;

  const start = await api(app, 'POST', `/tasks/${timerTask.id}/sessions/start`, {});
  assert.equal(start.response.statusCode, 201);
  assert.equal(start.body.data.status, 'RUNNING');
  const sessionId = start.body.data.id;

  const duplicateStart = await api(app, 'POST', `/tasks/${timerTask.id}/sessions/start`, {});
  assert.equal(duplicateStart.response.statusCode, 200);
  assert.equal(duplicateStart.body.data.id, sessionId);

  const otherStart = await api(app, 'POST', `/tasks/${interferenceTask.id}/sessions/start`, {});
  assert.equal(otherStart.response.statusCode, 409);
  assert.equal(otherStart.body.error.code, 'TIMER_ACTIVE');

  const active = await api(app, 'GET', '/timer/active');
  assert.equal(active.response.statusCode, 200);
  assert.equal(active.body.data.id, sessionId);
  assert.equal(active.body.data.taskTitle, 'Timer task');
  assert.equal(active.body.data.plannedMinutes, 45);

  const storedSession = state.sessions.find((session) => session.id === sessionId);
  storedSession.timerStartedAt = new Date(Date.now() - 305_000);
  const pause = await api(app, 'POST', `/sessions/${sessionId}/pause`, {});
  assert.equal(pause.response.statusCode, 200);
  assert.equal(pause.body.data.status, 'PAUSED');
  const pausedSeconds = pause.body.data.accumulatedSeconds;
  assert.ok(pausedSeconds >= 300);

  const pauseAgain = await api(app, 'POST', `/sessions/${sessionId}/pause`, {});
  assert.equal(pauseAgain.response.statusCode, 200);
  assert.equal(pauseAgain.body.data.accumulatedSeconds, pausedSeconds);

  const resume = await api(app, 'POST', `/sessions/${sessionId}/resume`, {});
  assert.equal(resume.response.statusCode, 200);
  assert.equal(resume.body.data.status, 'RUNNING');

  const stop = await api(app, 'POST', `/sessions/${sessionId}/stop`, { remainingMinutes: 20 });
  assert.equal(stop.response.statusCode, 200);
  assert.equal(stop.body.data.status, 'ENDED');
  assert.equal(stop.body.data.remainingMinutes, 20);
  assert.ok(stop.body.data.elapsedSeconds >= 300);
  assert.ok(stop.body.data.actualMinutes >= 5);

  const stopAgain = await api(app, 'POST', `/sessions/${sessionId}/stop`, { remainingMinutes: 20 });
  assert.equal(stopAgain.response.statusCode, 200);
  assert.equal(stopAgain.body.data.status, 'ENDED');

  const resumeEnded = await api(app, 'POST', `/sessions/${sessionId}/resume`, {});
  assert.equal(resumeEnded.response.statusCode, 409);
  assert.equal(resumeEnded.body.error.code, 'SESSION_ENDED');

  const history = await api(app, 'GET', `/tasks/${timerTask.id}/sessions`);
  assert.equal(history.response.statusCode, 200);
  assert.equal(history.body.data.sessions.length, 1);
  assert.ok(history.body.data.sessions[0].accumulatedSeconds >= 300);

  const taskAfterStop = await api(app, 'GET', '/tasks');
  const pendingTask = taskAfterStop.body.data.tasks.find((task) => task.id === timerTask.id);
  assert.equal(pendingTask.status, 'PENDING');
  assert.equal(pendingTask.remainingMinutes, 20);
  assert.ok(pendingTask.actualMinutes >= 5);

  const completedWithoutTimer = await api(app, 'POST', `/tasks/${timerTask.id}/complete`, {});
  assert.equal(completedWithoutTimer.response.statusCode, 200);
  assert.equal(completedWithoutTimer.body.data.status, 'COMPLETED');
  assert.equal(completedWithoutTimer.body.data.remainingMinutes, 0);
  const repeatedComplete = await api(app, 'POST', `/tasks/${timerTask.id}/complete`, {});
  assert.equal(repeatedComplete.response.statusCode, 200);
  assert.equal(repeatedComplete.body.data.status, 'COMPLETED');
  const completionHistory = state.histories.filter(
    (historyItem) => historyItem.taskId === timerTask.id && historyItem.newStatus === 'COMPLETED',
  );
  assert.equal(completionHistory.length, 1);

  const startCompleted = await api(app, 'POST', `/tasks/${timerTask.id}/sessions/start`, {});
  assert.equal(startCompleted.response.statusCode, 409);
  assert.equal(startCompleted.body.error.code, 'TASK_COMPLETED');

  const completionStart = await api(app, 'POST', `/tasks/${completionTask.id}/sessions/start`, {});
  assert.equal(completionStart.response.statusCode, 201);
  const completionSessionId = completionStart.body.data.id;
  state.sessions.find((session) => session.id === completionSessionId).timerStartedAt = new Date(
    Date.now() - 125_000,
  );
  const completedWithTimer = await api(app, 'POST', `/tasks/${completionTask.id}/complete`, {});
  assert.equal(completedWithTimer.response.statusCode, 200);
  assert.equal(completedWithTimer.body.data.status, 'COMPLETED');
  assert.equal(completedWithTimer.body.data.remainingMinutes, 0);
  assert.ok(completedWithTimer.body.data.actualMinutes >= 2);
  const endedSession = state.sessions.find((session) => session.id === completionSessionId);
  assert.equal(endedSession.status, 'ENDED');
  assert.ok(endedSession.accumulatedSeconds >= 120);

  const noActive = await api(app, 'GET', '/timer/active');
  assert.equal(noActive.response.statusCode, 200);
  assert.equal(noActive.body.data, null);
});

test('rescheduling proposes future slots, applies once, avoids duplicates, and respects locks', async (context) => {
  const { app } = await createTestApp(context);
  const baseDate = addDays(todayUtc(), 40);
  const tomorrow = addDays(baseDate, 1);
  const twoDaysLater = addDays(baseDate, 2);

  await api(app, 'POST', '/preferences', {
    timezone: 'UTC',
    planningHorizonDays: 7,
    weeklyAvailability: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((weekday) => ({
      weekday,
      startTime: '09:00',
      endTime: '12:00',
    })),
  });
  const availability = await api(app, 'POST', '/availability', {
    availableDate: baseDate,
    startTime: '09:00',
    endTime: '10:00',
    preferredBreakMinutes: 0,
  });
  const created = await api(app, 'POST', '/tasks', {
    tasks: [
      { title: 'Urgent lab report', estimatedMinutes: 60, priority: 'URGENT' },
      { title: 'Flexible reading', estimatedMinutes: 45, priority: 'LOW' },
    ],
  });
  const [urgent, flexible] = created.body.data.tasks;

  const generated = await api(app, 'POST', '/schedules/generate', {
    availabilityId: availability.body.data.availabilityId,
    date: baseDate,
    taskIds: [urgent.id, flexible.id],
  });
  assert.equal(generated.response.statusCode, 201);
  assert.equal(generated.body.data.sessions.length, 2);
  assert.ok(generated.body.data.sessions.every((session) => session.taskId === urgent.id));

  const proposal = await api(app, 'POST', `/schedules/${baseDate}/reschedule`, {
    taskIds: [urgent.id, flexible.id],
    apply: false,
  });
  assert.equal(proposal.response.statusCode, 200);
  assert.equal(proposal.body.data.proposals.length, 2);
  const urgentProposal = proposal.body.data.proposals.find((item) => item.taskId === urgent.id);
  const flexibleProposal = proposal.body.data.proposals.find((item) => item.taskId === flexible.id);
  assert.equal(urgentProposal.proposedDate, tomorrow);
  assert.equal(flexibleProposal.proposedDate, twoDaysLater);

  const applied = await api(app, 'POST', `/schedules/${baseDate}/reschedule`, {
    taskIds: [urgent.id, flexible.id],
    apply: true,
  });
  assert.equal(applied.response.statusCode, 200);
  assert.equal(applied.body.data.applied, true);
  assert.equal(applied.body.data.appliedCount, 2);

  const appliedAgain = await api(app, 'POST', `/schedules/${baseDate}/reschedule`, {
    taskIds: [urgent.id, flexible.id],
    apply: true,
  });
  assert.equal(appliedAgain.response.statusCode, 200);
  assert.equal(appliedAgain.body.data.appliedCount, 0);

  const tomorrowSchedule = await api(app, 'GET', `/schedules?date=${tomorrow}`);
  assert.equal(tomorrowSchedule.response.statusCode, 200);
  assert.equal(
    tomorrowSchedule.body.data.sessions.filter((session) => session.taskId === urgent.id && session.type === 'STUDY').length,
    1,
  );
  const laterSchedule = await api(app, 'GET', `/schedules?date=${twoDaysLater}`);
  assert.equal(
    laterSchedule.body.data.sessions.filter((session) => session.taskId === flexible.id && session.type === 'STUDY').length,
    1,
  );
  const sourceSchedule = await api(app, 'GET', `/schedules?date=${baseDate}`);
  assert.equal(sourceSchedule.body.data.sessions.length, 0);

  const progress = await api(app, 'GET', `/progress/daily?date=${baseDate}`);
  assert.equal(progress.body.data.tasksMovedToFuture, 1);
  assert.equal(progress.body.data.pendingTasks, 1);

  const lockDate = addDays(baseDate, 5);
  const lockAvailability = await api(app, 'POST', '/availability', {
    availableDate: lockDate,
    startTime: '09:00',
    endTime: '10:00',
    preferredBreakMinutes: 0,
  });
  const lockedTaskCreated = await api(app, 'POST', '/tasks', {
    tasks: [{ title: 'Locked task', estimatedMinutes: 30, priority: 'HIGH' }],
  });
  const lockedTask = lockedTaskCreated.body.data.tasks[0];
  const lockedSchedule = await api(app, 'POST', '/schedules/generate', {
    availabilityId: lockAvailability.body.data.availabilityId,
    date: lockDate,
    taskIds: [lockedTask.id],
  });
  const lockedBlockId = lockedSchedule.body.data.sessions[0].id;
  const lock = await api(app, 'PATCH', `/schedule-blocks/${lockedBlockId}`, { locked: true });
  assert.equal(lock.response.statusCode, 200);

  const lockedReschedule = await api(app, 'POST', `/schedules/${lockDate}/reschedule`, {
    taskIds: [lockedTask.id],
    apply: true,
  });
  assert.equal(lockedReschedule.response.statusCode, 200);
  assert.equal(lockedReschedule.body.data.appliedCount, 0);
  assert.ok(lockedReschedule.body.data.conflicts.some((conflict) => conflict.reason === 'TASK_LOCKED'));
  const lockedScheduleAfter = await api(app, 'GET', `/schedules?date=${lockDate}`);
  assert.equal(lockedScheduleAfter.body.data.sessions.length, 1);
  assert.equal(lockedScheduleAfter.body.data.sessions[0].status, 'PENDING');
});

test('AI task understanding validates output and falls back safely', async (context) => {
  const { app } = await createTestApp(context);
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = '';
  try {
    const result = await api(app, 'POST', '/ai/task-understanding', {
      title: 'Revise algebra equations',
      notes: 'Practice questions from chapter 4',
      estimatedMinutes: 60,
    });
    assert.equal(result.response.statusCode, 200);
    assert.equal(result.body.data.source, 'rules');
    assert.ok(result.body.data.suggestedSteps.length >= 2);
    assert.equal(result.body.data.suggestedCategory, 'Mathematics');
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  }
});
