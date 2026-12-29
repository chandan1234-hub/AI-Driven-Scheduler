import { z } from 'zod';
import { errorResponse, successResponse } from '../lib/responses.js';
import { parseRequest } from '../lib/validation.js';
import {
  TIME_PATTERN,
  WEEKDAYS,
  addDays,
  dateAtMidnightUTC,
  formatDateInTimeZone,
  formatTimeInTimeZone,
  isOverdue,
  isValidDateString,
  isValidTimeZone,
  minutesToTime,
  normalizeDeadline,
  timeToMinutes,
  weekdayKey,
  zonedDateTimeToUtc,
} from '../lib/time.js';
import {
  buildDayPlan,
  buildReschedulePlan,
  describePlan,
} from '../scheduling/engine.js';
import {
  getScheduleExplanation,
  getTaskUnderstanding,
  progressMessage,
} from '../ai/service.js';

const dateSchema = z.string().refine(isValidDateString, 'Enter a valid calendar date');
const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const difficultySchema = z.enum(['EASY', 'MEDIUM', 'HARD']);
const timeSchema = z.string().regex(TIME_PATTERN, 'Use HH:MM time format');
const timezoneSchema = z.string().trim().min(1).max(100).refine(isValidTimeZone, 'Enter a valid timezone');
const deadlineField = z.preprocess(
  (value) => (value === '' ? null : value),
  z.union([dateSchema, z.string().datetime({ offset: true })]).optional().nullable(),
);
const deadlineTimeField = z.preprocess(
  (value) => (value === '' || value === null ? undefined : value),
  timeSchema.optional(),
);
const nullableOptionalTime = z.preprocess(
  (value) => (value === '' ? null : value),
  timeSchema.nullable().optional(),
);

const taskFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  estimatedMinutes: z.number().int().min(5).max(1440).optional(),
  remainingMinutes: z.number().int().min(0).max(1440).optional(),
  category: z.string().trim().max(100).optional().nullable(),
  priority: prioritySchema.optional(),
  difficulty: difficultySchema.optional(),
  deadline: deadlineField,
  deadlineTime: deadlineTimeField,
};
const taskInputSchema = z.object({
  ...taskFields,
  estimatedMinutes: taskFields.estimatedMinutes.default(45),
  priority: taskFields.priority.default('MEDIUM'),
  difficulty: taskFields.difficulty.default('MEDIUM'),
});
const taskUpdateSchema = z.object({
  ...taskFields,
  title: taskFields.title.optional(),
});

const weeklySlotSchema = z.object({
  weekday: z.enum(WEEKDAYS),
  startTime: timeSchema,
  endTime: timeSchema,
}).refine(
  (slot) => timeToMinutes(slot.endTime) > timeToMinutes(slot.startTime),
  'End time must be after start time',
);

const preferencesUpdateSchema = z.object({
  timezone: timezoneSchema.optional(),
  focusMinutes: z.number().int().min(5).max(180).optional(),
  breakMinutes: z.number().int().min(0).max(60).optional(),
  allowSplitTasks: z.boolean().optional(),
  preferredStartTime: nullableOptionalTime,
  preferredEndTime: nullableOptionalTime,
  planningHorizonDays: z.number().int().min(1).max(30).optional(),
  weeklyAvailability: z.array(weeklySlotSchema).max(50).optional(),
});

const availabilitySchema = z.object({
  availableDate: dateSchema,
  availableMinutes: z.number().int().min(1).max(1440).optional(),
  startTime: timeSchema,
  endTime: timeSchema.optional(),
  preferredBreakMinutes: z.number().int().min(0).max(60).optional(),
  unavailableRanges: z.array(z.object({
    startTime: timeSchema,
    endTime: timeSchema,
  })).optional().default([]),
  timezone: timezoneSchema.optional(),
  weekdayKey: z.string().trim().max(20).optional().nullable(),
}).refine(
  (value) => value.availableMinutes !== undefined || value.endTime !== undefined,
  'Provide availableMinutes or endTime',
).refine((value) => {
  const start = timeToMinutes(value.startTime);
  const end = value.endTime
    ? timeToMinutes(value.endTime)
    : start + (value.availableMinutes ?? 0);
  return end > start && end <= 24 * 60 - 1;
}, 'Study time must end before midnight');

function databaseOrThrow(database) {
  if (!database) {
    const error = new Error('Database is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  return database;
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  throw error;
}

function conflict(reply, code, message, details = []) {
  return reply.code(409).send(errorResponse(code, message, details));
}

function safeArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeUnavailableRanges(value) {
  return safeArray(value).filter((range) => (
    range && TIME_PATTERN.test(range.startTime) && TIME_PATTERN.test(range.endTime)
  ));
}

function defaultPreferences() {
  return {
    id: null,
    timezone: 'UTC',
    focusMinutes: 45,
    breakMinutes: 10,
    allowSplitTasks: true,
    preferredStartTime: null,
    preferredEndTime: null,
    planningHorizonDays: 7,
    weeklyAvailability: [],
  };
}

function normalizePreferences(preference) {
  if (!preference) return defaultPreferences();
  return {
    id: preference.id ?? null,
    timezone: preference.timezone || 'UTC',
    focusMinutes: preference.focusMinutes ?? 45,
    breakMinutes: preference.breakMinutes ?? 10,
    allowSplitTasks: preference.allowSplitTasks !== false,
    preferredStartTime: preference.preferredStartTime ?? null,
    preferredEndTime: preference.preferredEndTime ?? null,
    planningHorizonDays: preference.planningHorizonDays ?? 7,
    weeklyAvailability: safeArray(preference.weeklyAvailability),
  };
}

async function loadPreferences(db) {
  if (db.userPreference?.findFirst) {
    try {
      const existing = await db.userPreference.findFirst({ orderBy: { createdAt: 'desc' } });
      return normalizePreferences(existing);
    } catch {
      return defaultPreferences();
    }
  }
  return defaultPreferences();
}

function dateFromRow(row) {
  const value = row?.availableDate ?? row?.scheduleDate;
  if (!value) return null;
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : new Date(value).toISOString().slice(0, 10);
}

function availabilityFromRow(row, preferences) {
  const date = dateFromRow(row);
  const timezone = row.timezone || preferences.timezone || 'UTC';
  const startMinutes = timeToMinutes(row.startTime);
  const endTime = row.endTime
    ?? minutesToTime(Math.min(24 * 60 - 1, startMinutes + (row.availableMinutes ?? 60)));
  return {
    id: row.id ?? null,
    date,
    source: 'override',
    startTime: row.startTime,
    endTime,
    availableMinutes: row.availableMinutes,
    preferredBreakMinutes: row.preferredBreakMinutes ?? preferences.breakMinutes,
    unavailableRanges: normalizeUnavailableRanges(row.unavailableRanges),
    timezone,
    weekdayKey: row.weekdayKey ?? weekdayKey(date),
    periods: [{ startTime: row.startTime, endTime }],
  };
}

async function resolveAvailabilityForDate(db, date, preferences) {
  let row = null;
  if (db.availability?.findUnique) {
    row = await db.availability.findUnique({ where: { availableDate: dateAtMidnightUTC(date) } });
  }
  if (row) return availabilityFromRow(row, preferences);

  const day = weekdayKey(date);
  const periods = normalizePreferences(preferences).weeklyAvailability
    .filter((slot) => slot.weekday === day)
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))
    .map((slot) => ({ startTime: slot.startTime, endTime: slot.endTime }));
  if (periods.length > 0) {
    const availableMinutes = periods.reduce(
      (total, period) => total + timeToMinutes(period.endTime) - timeToMinutes(period.startTime),
      0,
    );
    return {
      id: null,
      date,
      source: 'weekly',
      startTime: periods[0].startTime,
      endTime: periods[periods.length - 1].endTime,
      availableMinutes,
      preferredBreakMinutes: preferences.breakMinutes ?? 10,
      unavailableRanges: [],
      timezone: preferences.timezone || 'UTC',
      weekdayKey: day,
      periods,
    };
  }

  return {
    id: null,
    date,
    source: 'none',
    startTime: null,
    endTime: null,
    availableMinutes: 0,
    preferredBreakMinutes: preferences.breakMinutes ?? 10,
    unavailableRanges: [],
    timezone: preferences.timezone || 'UTC',
    weekdayKey: day,
    periods: [],
  };
}

function taskResponse(task, preferences = defaultPreferences(), now = new Date()) {
  const timezone = preferences.timezone || 'UTC';
  const deadline = task.deadline ? new Date(task.deadline) : null;
  const completed = task.status === 'COMPLETED' || task.status === 'CANCELLED';
  return {
    id: task.id,
    title: task.title,
    description: task.description ?? null,
    estimatedMinutes: task.estimatedMinutes,
    remainingMinutes: task.remainingMinutes ?? task.estimatedMinutes,
    actualMinutes: task.actualMinutes ?? 0,
    category: task.category ?? null,
    priority: task.priority,
    difficulty: task.difficulty ?? 'MEDIUM',
    deadline: deadline?.toISOString() ?? null,
    deadlineDate: deadline ? formatDateInTimeZone(deadline, timezone) : null,
    deadlineTime: deadline ? formatTimeInTimeZone(deadline, timezone) : null,
    status: task.status,
    completedAt: task.completedAt ?? null,
    createdAt: task.createdAt,
    isOverdue: !completed && isOverdue(deadline, now),
  };
}

function scheduleResponse(schedule, options = {}) {
  const sessions = options.sessions ?? schedule.sessions ?? [];
  const availability = options.availability ?? schedule.availability ?? null;
  const timezone = options.timezone || availability?.timezone || 'UTC';
  const date = dateFromRow(schedule) ?? schedule.scheduleDate.toISOString().slice(0, 10);
  const totalAvailableMinutes = options.availabilityOverride?.availableMinutes
    ?? availability?.availableMinutes
    ?? (schedule.totalStudyMinutes + schedule.totalBreakMinutes);
  return {
    scheduleId: schedule.id,
    date,
    status: schedule.status,
    timezone,
    totalAvailableMinutes,
    totalStudyMinutes: schedule.totalStudyMinutes,
    totalBreakMinutes: schedule.totalBreakMinutes,
    warnings: safeArray(schedule.warnings),
    unscheduledTasks: options.unscheduledTasks
      ?? (safeArray(schedule.unscheduledTasks).map((task) => ({
        ...task,
        message: task.message ?? unscheduledMessage(task.reason),
      }))),
    sessions: sessions
      .filter((session) => session.status !== 'SKIPPED' || options.includeSkipped)
      .map((session) => serializeBlock(session, timezone)),
  };
}

function unscheduledMessage(reason) {
  if (reason === 'DEADLINE_CONFLICT') return 'There is not enough time before its deadline to fit this task.';
  if (reason === 'OVERDUE_DEADLINE') return 'The deadline has already passed. Update it or decide how to proceed.';
  if (reason === 'NO_REMAINING_DURATION') return 'This task has no remaining duration yet.';
  return 'There is not enough available time for this task on this day.';
}

function serializeBlock(session, timezone = 'UTC') {
  const start = new Date(session.startTime);
  const end = new Date(session.endTime);
  return {
    id: session.id,
    scheduleId: session.scheduleId,
    taskId: session.taskId ?? null,
    title: session.title,
    type: session.type,
    startTime: formatTimeInTimeZone(start, timezone),
    endTime: formatTimeInTimeZone(end, timezone),
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    durationMinutes: Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)),
    status: session.status,
    locked: Boolean(session.locked),
    taskStatus: session.task?.status ?? null,
    taskPriority: session.task?.priority ?? null,
    accumulatedSeconds: session.accumulatedSeconds ?? 0,
  };
}

function elapsedSecondsFor(session, now = Date.now()) {
  const base = session.accumulatedSeconds ?? 0;
  if (session.status === 'RUNNING' && session.timerStartedAt) {
    return base + Math.max(0, Math.floor((now - new Date(session.timerStartedAt).getTime()) / 1000));
  }
  return base;
}

function timerResponse(session, now = Date.now()) {
  const timezone = session.schedule?.availability?.timezone || 'UTC';
  const elapsedSeconds = elapsedSecondsFor(session, now);
  const continuousMs = session.status === 'RUNNING' && session.timerStartedAt
    ? now - new Date(session.timerStartedAt).getTime()
    : 0;
  return {
    id: session.id,
    taskId: session.taskId,
    taskTitle: session.task?.title ?? session.title,
    title: session.title,
    status: session.status,
    elapsedSeconds,
    plannedMinutes: session.task?.estimatedMinutes ?? null,
    remainingMinutes: session.task?.remainingMinutes ?? null,
    taskStatus: session.task?.status ?? null,
    timezone,
    needsVerification: session.status === 'RUNNING' && continuousMs > 6 * 60 * 60 * 1000,
  };
}

function sumTaskActualMinutes(tx, taskId, fallbackActual = 0, overrideSession = null) {
  if (!tx.studySession?.findMany) {
    return overrideSession
      ? Math.floor((overrideSession.accumulatedSeconds ?? 0) / 60)
      : fallbackActual;
  }
  return tx.studySession.findMany({ where: { taskId, type: 'STUDY' } }).then((sessions) => {
    const totalSeconds = sessions.reduce((total, session) => {
      const seconds = overrideSession && session.id === overrideSession.id
        ? overrideSession.accumulatedSeconds ?? 0
        : session.accumulatedSeconds ?? 0;
      return total + seconds;
    }, 0);
    return Math.max(fallbackActual ?? 0, Math.floor(totalSeconds / 60));
  });
}

async function completeTaskWorkflow(db, taskId, preferences, { manualActualMinutes } = {}) {
  return db.$transaction(async (tx) => {
    const task = await tx.task.findUnique({ where: { id: taskId } });
    if (!task) notFound('Task not found');
    if (task.status === 'COMPLETED') {
      return { task, alreadyCompleted: true };
    }

    if (tx.studySession?.findMany) {
      const openSessions = await tx.studySession.findMany({
        where: { taskId, status: { in: ['RUNNING', 'PAUSED'] } },
      });
      for (const session of openSessions) {
        const finalSeconds = elapsedSecondsFor(session);
        await tx.studySession.update({
          where: { id: session.id },
          data: {
            status: 'ENDED',
            timerStartedAt: null,
            timerPausedAt: null,
            accumulatedSeconds: finalSeconds,
          },
        });
      }
    }

    if (tx.studySession?.updateMany) {
      await tx.studySession.updateMany({
        where: { taskId, type: 'STUDY', status: { in: ['PENDING', 'IN_PROGRESS'] } },
        data: { status: 'COMPLETED' },
      });
    }

    let computedActual = manualActualMinutes;
    if (computedActual === undefined && tx.studySession?.findMany) {
      const sessions = await tx.studySession.findMany({ where: { taskId, type: 'STUDY' } });
      const totalSeconds = sessions.reduce(
        (total, session) => total + (session.accumulatedSeconds ?? 0),
        0,
      );
      computedActual = Math.max(task.actualMinutes ?? 0, Math.floor(totalSeconds / 60));
    }
    if (computedActual === undefined) computedActual = task.actualMinutes ?? 0;

    const updated = await tx.task.update({
      where: { id: taskId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        remainingMinutes: 0,
        actualMinutes: computedActual,
      },
    });
    await tx.taskHistory.create({
      data: { taskId, previousStatus: task.status, newStatus: 'COMPLETED' },
    });
    return { task: updated, alreadyCompleted: false };
  });
}

async function getOrCreateActiveSchedule(db, date, availabilityId = null) {
  const existing = await db.schedule.findFirst({
    where: { scheduleDate: dateAtMidnightUTC(date), status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
  });
  if (existing) return existing;
  return db.schedule.create({
    data: {
      scheduleDate: dateAtMidnightUTC(date),
      availabilityId,
      totalStudyMinutes: 0,
      totalBreakMinutes: 0,
    },
  });
}

export async function registerApiRoutes(app, database) {
  app.get('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const { status } = parseRequest(
      z.object({
        status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
      }),
      request.query,
    );
    const tasks = await db.task.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ status: 'asc' }, { deadline: 'asc' }, { createdAt: 'desc' }],
    });
    return reply.send(successResponse(
      { tasks: tasks.map((task) => taskResponse(task, preferences)) },
      'Tasks retrieved',
    ));
  });

  app.post('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const { tasks: taskInputs } = parseRequest(
      z.object({ tasks: z.array(taskInputSchema).min(1).max(100) }),
      request.body,
    );
    const tasks = await db.task.createManyAndReturn({
      data: taskInputs.map((task) => {
        const { deadlineTime, deadline, ...fields } = task;
        return {
          ...fields,
          remainingMinutes: task.remainingMinutes ?? task.estimatedMinutes,
          deadline: normalizeDeadline(deadline, deadlineTime, preferences.timezone),
        };
      }),
    });
    return reply.code(201).send(
      successResponse(
        { tasks: tasks.map((task) => taskResponse(task, preferences)) },
        'Tasks created successfully',
      ),
    );
  });

  app.patch('/api/v1/tasks/:taskId/status', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const { status, actualMinutes, remainingMinutes } = parseRequest(
      z.object({
        status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
        actualMinutes: z.number().int().min(0).max(1440).optional(),
        remainingMinutes: z.number().int().min(0).max(1440).optional(),
      }),
      request.body,
    );
    const existing = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!existing) notFound('Task not found');

    if (status === 'COMPLETED') {
      const result = await completeTaskWorkflow(db, existing.id, preferences, {
        manualActualMinutes: actualMinutes,
      });
      return reply.send(successResponse(
        taskResponse(result.task, preferences),
        result.alreadyCompleted ? 'Task is already complete' : "That's one more task taken care of.",
      ));
    }

    const updated = await db.$transaction(async (tx) => {
      const data = {
        status,
        ...(actualMinutes === undefined ? {} : { actualMinutes }),
        ...(remainingMinutes === undefined ? {} : { remainingMinutes }),
        completedAt: null,
      };
      if (
        status === 'PENDING'
        && (existing.status === 'COMPLETED' || (existing.remainingMinutes ?? existing.estimatedMinutes) === 0)
        && remainingMinutes === undefined
      ) {
        data.remainingMinutes = existing.estimatedMinutes;
      }
      if (status === 'CANCELLED' && remainingMinutes === undefined) {
        data.remainingMinutes = remainingMinutes ?? existing.remainingMinutes ?? existing.estimatedMinutes;
      }
      const task = await tx.task.update({ where: { id: existing.id }, data });
      await tx.taskHistory.create({
        data: { taskId: task.id, previousStatus: existing.status, newStatus: status },
      });
      if (existing.status === 'COMPLETED' && status === 'PENDING' && tx.studySession?.updateMany) {
        await tx.studySession.updateMany({
          where: { taskId: task.id, status: 'COMPLETED' },
          data: { status: 'PENDING' },
        });
      }
      if (status === 'CANCELLED' && tx.studySession?.updateMany) {
        await tx.studySession.updateMany({
          where: { taskId: task.id, status: { in: ['PENDING', 'IN_PROGRESS'] } },
          data: { status: 'SKIPPED' },
        });
      }
      return task;
    });
    const message = status === 'CANCELLED'
      ? 'Task cancelled. You can restore it whenever you want.'
      : 'Task status updated';
    return reply.send(successResponse(taskResponse(updated, preferences), message));
  });

  app.patch('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const updates = parseRequest(taskUpdateSchema, request.body);
    const existing = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!existing) notFound('Task not found');

    const { deadlineTime, deadline, ...fields } = updates;
    const data = { ...fields };
    for (const key of Object.keys(data)) {
      if (data[key] === undefined) delete data[key];
    }
    if (deadline !== undefined) {
      data.deadline = normalizeDeadline(deadline, deadlineTime, preferences.timezone);
    } else if (deadlineTime !== undefined && existing.deadline) {
      const date = formatDateInTimeZone(new Date(existing.deadline), preferences.timezone);
      data.deadline = normalizeDeadline(date, deadlineTime, preferences.timezone);
    }
    if (updates.estimatedMinutes !== undefined && updates.remainingMinutes === undefined) {
      const oldRemaining = existing.remainingMinutes ?? existing.estimatedMinutes;
      if (existing.status === 'PENDING' && (oldRemaining === existing.estimatedMinutes || oldRemaining === 0)) {
        data.remainingMinutes = updates.estimatedMinutes;
      }
    }
    const task = await db.task.update({ where: { id: existing.id }, data });
    return reply.send(successResponse(taskResponse(task, preferences), 'Task updated'));
  });

  app.delete('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    if (!await db.task.findUnique({ where: { id: request.params.taskId } })) {
      notFound('Task not found');
    }
    await db.task.delete({ where: { id: request.params.taskId } });
    return reply.send(successResponse({ id: request.params.taskId }, 'Task removed'));
  });

  app.get('/api/v1/preferences', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    return reply.send(successResponse(preferences, 'Study preferences retrieved'));
  });

  app.post('/api/v1/preferences', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(preferencesUpdateSchema, request.body ?? {});
    const existingRaw = db.userPreference?.findFirst
      ? await db.userPreference.findFirst({ orderBy: { createdAt: 'desc' } })
      : null;
    const existing = normalizePreferences(existingRaw);
    const merged = { ...existing, ...input };
    delete merged.id;
    const saved = existingRaw
      ? await db.userPreference.update({ where: { id: existingRaw.id }, data: merged })
      : db.userPreference?.create
        ? await db.userPreference.create({ data: merged })
        : merged;
    return reply.send(successResponse(normalizePreferences(saved), 'Study preferences saved'));
  });

  app.get('/api/v1/availability', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const { date } = parseRequest(
      z.object({ date: dateSchema.optional() }),
      request.query,
    );
    const targetDate = date ?? formatDateInTimeZone(new Date(), preferences.timezone);
    const availability = await resolveAvailabilityForDate(db, targetDate, preferences);
    return reply.send(successResponse(availability, 'Study availability retrieved'));
  });

  app.post('/api/v1/availability', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const input = parseRequest(availabilitySchema, request.body);
    const timezone = input.timezone ?? preferences.timezone ?? 'UTC';
    const startMinutes = timeToMinutes(input.startTime);
    const endMinutes = input.endTime
      ? timeToMinutes(input.endTime)
      : startMinutes + input.availableMinutes;
    const availableMinutes = endMinutes - startMinutes;
    const availability = await db.availability.upsert({
      where: { availableDate: dateAtMidnightUTC(input.availableDate) },
      create: {
        availableDate: dateAtMidnightUTC(input.availableDate),
        availableMinutes,
        startTime: input.startTime,
        endTime: minutesToTime(endMinutes),
        preferredBreakMinutes: input.preferredBreakMinutes ?? preferences.breakMinutes,
        unavailableRanges: input.unavailableRanges,
        timezone,
        weekdayKey: input.weekdayKey ?? weekdayKey(input.availableDate),
      },
      update: {
        availableMinutes,
        startTime: input.startTime,
        endTime: minutesToTime(endMinutes),
        preferredBreakMinutes: input.preferredBreakMinutes ?? preferences.breakMinutes,
        unavailableRanges: input.unavailableRanges,
        timezone,
        weekdayKey: input.weekdayKey ?? weekdayKey(input.availableDate),
      },
    });
    return reply.send(successResponse({
      availabilityId: availability.id,
      id: availability.id,
      availableDate: input.availableDate,
      date: input.availableDate,
      source: 'override',
      availableMinutes,
      startTime: input.startTime,
      endTime: minutesToTime(endMinutes),
      preferredBreakMinutes: input.preferredBreakMinutes ?? preferences.breakMinutes,
      unavailableRanges: input.unavailableRanges,
      timezone,
      weekdayKey: input.weekdayKey ?? weekdayKey(input.availableDate),
    }, 'Study availability saved'));
  });

  app.post('/api/v1/schedules/generate', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const input = parseRequest(z.object({
      availabilityId: z.string().min(1).optional(),
      date: dateSchema.optional(),
      taskIds: z.array(z.string().min(1)).min(1).max(100).optional(),
      preferences: z.object({
        breakMinutes: z.number().int().min(0).max(60).optional(),
        focusMinutes: z.number().int().min(5).max(180).optional(),
        allowSplitTasks: z.boolean().optional(),
        includeBufferTime: z.boolean().optional(),
      }).optional(),
    }).refine(
      (value) => value.availabilityId || value.date,
      'Provide an availabilityId or date',
    ), request.body);

    let availabilityRow = null;
    let availability;
    if (input.availabilityId) {
      availabilityRow = await db.availability.findUnique({ where: { id: input.availabilityId } });
      if (!availabilityRow) notFound('Study availability not found');
      availability = availabilityFromRow(availabilityRow, preferences);
    }
    const date = input.date ?? availability.date;
    if (!availability) {
      availability = await resolveAvailabilityForDate(db, date, preferences);
    }
    if (!availability || availability.source === 'none' || !availability.startTime) {
      return reply.code(400).send(errorResponse(
        'NO_AVAILABILITY',
        'Set your study availability for this day before building a plan',
      ));
    }

    const effectivePreferences = {
      ...preferences,
      timezone: availability.timezone || preferences.timezone || 'UTC',
      ...(input.preferences?.breakMinutes !== undefined
        ? { breakMinutes: input.preferences.breakMinutes }
        : availability.preferredBreakMinutes !== undefined
          ? { breakMinutes: availability.preferredBreakMinutes }
          : {}),
      ...(input.preferences?.focusMinutes !== undefined
        ? { focusMinutes: input.preferences.focusMinutes }
        : {}),
      ...(input.preferences?.allowSplitTasks !== undefined
        ? { allowSplitTasks: input.preferences.allowSplitTasks }
        : {}),
    };

    let tasks;
    if (input.taskIds) {
      tasks = await db.task.findMany({
        where: { id: { in: input.taskIds }, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      });
      if (tasks.length !== new Set(input.taskIds).size) {
        notFound('One or more selected tasks are unavailable');
      }
    } else {
      tasks = await db.task.findMany({
        where: { status: { in: ['PENDING', 'IN_PROGRESS'] } },
      });
    }
    if (tasks.length === 0) {
      return reply.code(400).send(errorResponse(
        'NO_TASKS',
        'Add at least one unfinished task before building a study plan',
      ));
    }

    const existingSchedule = db.schedule.findFirst
      ? await db.schedule.findFirst({
        where: { scheduleDate: dateAtMidnightUTC(date), status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        include: { sessions: true },
      })
      : null;

    const preservedSessions = [];
    const removableSessionIds = [];
    for (const session of existingSchedule?.sessions ?? []) {
      const keep = session.locked
        || ['RUNNING', 'PAUSED', 'COMPLETED', 'ENDED'].includes(session.status);
      if (keep) preservedSessions.push(session);
      else removableSessionIds.push(session.id);
    }

    const preservedTaskIds = new Set(
      preservedSessions
        .filter((session) => session.type === 'STUDY' && session.taskId)
        .map((session) => session.taskId),
    );
    const tasksToSchedule = tasks.filter((task) => !preservedTaskIds.has(task.id));
    const taskMap = new Map(tasks.map((task) => [task.id, task]));
    for (const session of preservedSessions) {
      if (session.taskId && !taskMap.has(session.taskId)) taskMap.set(session.taskId, session.task ?? null);
    }

    const plan = buildDayPlan({
      date,
      timezone: effectivePreferences.timezone,
      periods: availability.periods,
      availability,
      unavailableRanges: availability.unavailableRanges,
      preferences: effectivePreferences,
      tasks: tasksToSchedule,
      fixedBlocks: preservedSessions,
      bufferMinutes: input.preferences?.includeBufferTime ? 10 : 0,
    });

    if (plan.blocks.length === 0 && preservedSessions.length === 0) {
      return reply.code(400).send(errorResponse(
        'NO_TASKS_FIT',
        "None of the selected tasks fit within the available study time. We can adjust the plan or your availability.",
        plan.unscheduledTasks,
      ));
    }

    const result = await db.$transaction(async (tx) => {
      let schedule = existingSchedule;
      if (schedule) {
        if (removableSessionIds.length && tx.studySession?.deleteMany) {
          await tx.studySession.deleteMany({ where: { id: { in: removableSessionIds } } });
        }
        if (tx.schedule?.update) {
          schedule = await tx.schedule.update({
            where: { id: schedule.id },
            data: {
              availabilityId: availability.id ?? schedule.availabilityId ?? null,
              totalStudyMinutes: plan.totalStudyMinutes + preservedSessions
                .filter((session) => session.type === 'STUDY')
                .reduce((total, session) => total + Math.round(
                  (new Date(session.endTime) - new Date(session.startTime)) / 60000,
                ), 0),
              totalBreakMinutes: plan.totalBreakMinutes + preservedSessions
                .filter((session) => session.type === 'BREAK')
                .reduce((total, session) => total + Math.round(
                  (new Date(session.endTime) - new Date(session.startTime)) / 60000,
                ), 0),
              warnings: plan.warnings,
              unscheduledTasks: plan.unscheduledTasks,
            },
          });
        }
      } else {
        schedule = await tx.schedule.create({
          data: {
            availabilityId: availability.id ?? null,
            scheduleDate: dateAtMidnightUTC(date),
            totalStudyMinutes: plan.totalStudyMinutes,
            totalBreakMinutes: plan.totalBreakMinutes,
            warnings: plan.warnings,
            unscheduledTasks: plan.unscheduledTasks,
          },
        });
      }

      const createdSessions = [];
      for (const block of plan.blocks) {
        const created = await tx.studySession.create({
          data: {
            scheduleId: schedule.id,
            taskId: block.taskId,
            title: block.title,
            type: block.type,
            startTime: block.startTime,
            endTime: block.endTime,
          },
        });
        createdSessions.push({
          ...created,
          startTime: created.startTime ?? block.startTime,
          endTime: created.endTime ?? block.endTime,
          task: block.taskId ? taskMap.get(block.taskId) ?? null : null,
        });
      }
      return {
        schedule,
        sessions: [
          ...preservedSessions.map((session) => ({
            ...session,
            task: session.task ?? (session.taskId ? taskMap.get(session.taskId) ?? null : null),
          })),
          ...createdSessions,
        ],
      };
    });

    const responseAvailability = availability.id ? availabilityRow : availability;
    return reply.code(201).send(successResponse({
      ...scheduleResponse(result.schedule, {
        sessions: result.sessions,
        availability: responseAvailability,
        timezone: effectivePreferences.timezone,
        unscheduledTasks: plan.unscheduledTasks,
      }),
      availableMinutes: plan.availableMinutes,
      explanation: `Your study plan is ready for today. ${describePlan(plan)}`,
    }, 'Study schedule generated successfully'));
  });

  app.get('/api/v1/schedules', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const date = request.query.date ?? formatDateInTimeZone(new Date(), preferences.timezone);
    const validatedDate = parseRequest(dateSchema, date);
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnightUTC(validatedDate) },
      orderBy: { createdAt: 'desc' },
      include: {
        sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
        availability: true,
      },
    });
    if (!schedule) {
      return reply.send(successResponse(null, 'Schedule retrieved'));
    }
    let resolvedAvailability = null;
    if (!schedule.availability) {
      const resolved = await resolveAvailabilityForDate(db, validatedDate, preferences);
      if (resolved.source !== 'none') resolvedAvailability = resolved;
    }
    return reply.send(successResponse(
      scheduleResponse(schedule, {
        timezone: schedule.availability?.timezone || resolvedAvailability?.timezone || preferences.timezone,
        availabilityOverride: resolvedAvailability,
      }),
      'Schedule retrieved',
    ));
  });

  app.get('/api/v1/schedules/:identifier', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const identifier = request.params.identifier;
    let schedule;
    if (isValidDateString(identifier)) {
      schedule = await db.schedule.findFirst({
        where: { scheduleDate: dateAtMidnightUTC(identifier) },
        orderBy: { createdAt: 'desc' },
        include: {
          sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
          availability: true,
        },
      });
    } else {
      schedule = await db.schedule.findUnique({
        where: { id: identifier },
        include: {
          sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
          availability: true,
        },
      });
    }
    if (!schedule) notFound('Schedule not found');
    const scheduleDate = isValidDateString(identifier) ? identifier : dateFromRow(schedule);
    let resolvedAvailability = null;
    if (!schedule.availability && scheduleDate) {
      const resolved = await resolveAvailabilityForDate(db, scheduleDate, preferences);
      if (resolved.source !== 'none') resolvedAvailability = resolved;
    }
    return reply.send(successResponse(
      scheduleResponse(schedule, {
        timezone: schedule.availability?.timezone || resolvedAvailability?.timezone || preferences.timezone,
        availabilityOverride: resolvedAvailability,
      }),
      'Schedule retrieved',
    ));
  });

  app.patch('/api/v1/schedule-blocks/:blockId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const updates = parseRequest(z.object({
      startTime: z.union([timeSchema, z.string().datetime({ offset: true })]).optional(),
      durationMinutes: z.number().int().min(5).max(1440).optional(),
      locked: z.boolean().optional(),
      remove: z.boolean().optional(),
      priority: prioritySchema.optional(),
    }).refine((value) => Object.keys(value).length > 0, 'Provide at least one schedule change'), request.body);

    const block = await db.studySession.findUnique({
      where: { id: request.params.blockId },
      include: { schedule: { include: { availability: true } } },
    });
    if (!block) notFound('Schedule block not found');
    if (block.locked && updates.locked !== false) {
      return conflict(reply, 'BLOCK_LOCKED', 'Unlock this block before changing it');
    }
    if (updates.remove) {
      const removedMinutes = Math.max(
        0,
        Math.round((new Date(block.endTime) - new Date(block.startTime)) / 60000),
      );
      const removed = await db.$transaction(async (tx) => {
        const result = await tx.studySession.update({
          where: { id: block.id },
          data: { status: 'SKIPPED' },
        });
        if (block.status !== 'SKIPPED' && tx.schedule?.update) {
          const field = block.type === 'BREAK' ? 'totalBreakMinutes' : 'totalStudyMinutes';
          await tx.schedule.update({
            where: { id: block.scheduleId },
            data: {
              [field]: Math.max(0, (block.schedule?.[field] ?? 0) - removedMinutes),
            },
          });
        }
        return result;
      });
      return reply.send(successResponse(removed, 'Schedule block removed. The task is still on your list.'));
    }

    const timezone = block.schedule?.availability?.timezone || preferences.timezone || 'UTC';
    const scheduleDate = dateFromRow(block.schedule) ?? dateFromRow(block) ?? null;
    let newStart = new Date(block.startTime);
    if (updates.startTime) {
      newStart = updates.startTime.includes('T')
        ? new Date(updates.startTime)
        : zonedDateTimeToUtc(scheduleDate, updates.startTime, timezone);
    }
    const oldDurationMs = new Date(block.endTime).getTime() - new Date(block.startTime).getTime();
    const newEnd = new Date(
      newStart.getTime() + (updates.durationMinutes !== undefined
        ? updates.durationMinutes * 60000
        : oldDurationMs),
    );
    if (newEnd <= newStart) {
      return reply.code(400).send(errorResponse('INVALID_BLOCK_TIME', 'Block end must be after its start'));
    }
    if (updates.durationMinutes !== undefined && updates.durationMinutes < 5) {
      return reply.code(400).send(errorResponse('INVALID_BLOCK_TIME', 'Block duration is too short'));
    }

    const siblings = await db.studySession.findMany({
      where: {
        scheduleId: block.scheduleId,
        id: { not: block.id },
        status: { not: 'SKIPPED' },
      },
    });
    const overlapping = siblings.find((session) => (
      newStart.getTime() < new Date(session.endTime).getTime()
      && new Date(session.startTime).getTime() < newEnd.getTime()
    ));
    if (overlapping) {
      return conflict(reply, 'SCHEDULE_CONFLICT', `This time overlaps with "${overlapping.title}"`, [{
        conflictBlockId: overlapping.id,
        title: overlapping.title,
      }]);
    }

    const data = {
      startTime: newStart,
      endTime: newEnd,
      ...(updates.locked !== undefined ? { locked: updates.locked } : {}),
    };
    const oldMinutes = Math.max(0, Math.round(oldDurationMs / 60000));
    const newMinutes = Math.max(0, Math.round((newEnd - newStart) / 60000));
    const durationDelta = newMinutes - oldMinutes;
    const updated = await db.$transaction(async (tx) => {
      const result = await tx.studySession.update({ where: { id: block.id }, data });
      if (updates.priority && block.taskId && tx.task?.update) {
        await tx.task.update({ where: { id: block.taskId }, data: { priority: updates.priority } });
      }
      if (block.status !== 'SKIPPED' && durationDelta !== 0 && tx.schedule?.update) {
        const field = block.type === 'BREAK' ? 'totalBreakMinutes' : 'totalStudyMinutes';
        await tx.schedule.update({
          where: { id: block.scheduleId },
          data: {
            [field]: Math.max(0, (block.schedule?.[field] ?? 0) + durationDelta),
          },
        });
      }
      return result;
    });
    return reply.send(successResponse(
      serializeBlock(updated, timezone),
      'Schedule block updated',
    ));
  });

  app.get('/api/v1/timer/active', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findFirst({
      where: { status: { in: ['RUNNING', 'PAUSED'] } },
      include: { task: true, schedule: { include: { availability: true } } },
    });
    if (!session) return reply.send(successResponse(null, 'No active timer'));
    return reply.send(successResponse(timerResponse(session), 'Active timer retrieved'));
  });

  app.post('/api/v1/tasks/:taskId/sessions/start', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const task = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!task) notFound('Task not found');
    if (task.status === 'COMPLETED') {
      return conflict(reply, 'TASK_COMPLETED', 'A completed task cannot start a new session');
    }
    if (task.status === 'CANCELLED') {
      return conflict(reply, 'TASK_CANCELLED', 'A cancelled task cannot start a new session');
    }

    const active = await db.studySession.findFirst({
      where: { status: { in: ['RUNNING', 'PAUSED'] } },
      include: { task: true, schedule: { include: { availability: true } } },
    });
    if (active) {
      if (active.taskId !== task.id) {
        return conflict(reply, 'TIMER_ACTIVE', 'Only one study timer can run at a time. Finish or pause the current session first.');
      }
      if (active.status === 'PAUSED') {
        const resumed = await db.studySession.update({
          where: { id: active.id },
          data: { status: 'RUNNING', timerStartedAt: new Date(), timerPausedAt: null },
        });
        return reply.send(successResponse({
          ...resumed,
          task,
          schedule: active.schedule,
          elapsedSeconds: resumed.accumulatedSeconds ?? 0,
        }, 'Study session resumed'));
      }
      return reply.send(successResponse({
        ...active,
        elapsedSeconds: elapsedSecondsFor(active),
      }, 'Study session is already running'));
    }

    let session = await db.studySession.findFirst({
      where: { taskId: task.id, type: 'STUDY', status: { in: ['PENDING', 'IN_PROGRESS'] } },
      orderBy: { startTime: 'asc' },
    });

    if (!session) {
      const today = formatDateInTimeZone(new Date(), preferences.timezone);
      let schedule = await db.schedule.findFirst({
        where: { scheduleDate: dateAtMidnightUTC(today), status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
      });
      if (!schedule) {
        schedule = await db.schedule.create({
          data: {
            scheduleDate: dateAtMidnightUTC(today),
            totalStudyMinutes: 0,
            totalBreakMinutes: 0,
          },
        });
      }
      const now = new Date();
      const plannedMinutes = Math.max(5, task.remainingMinutes ?? task.estimatedMinutes ?? 45);
      session = await db.$transaction(async (tx) => {
        const created = await tx.studySession.create({
          data: {
            scheduleId: schedule.id,
            taskId: task.id,
            title: task.title,
            type: 'STUDY',
            startTime: now,
            endTime: new Date(now.getTime() + plannedMinutes * 60000),
            status: 'RUNNING',
            timerStartedAt: now,
            accumulatedSeconds: 0,
          },
        });
        await tx.task.update({ where: { id: task.id }, data: { status: 'IN_PROGRESS' } });
        return created;
      });
      return reply.code(201).send(successResponse({
        ...session,
        elapsedSeconds: 0,
      }, "Let's begin with this one."));
    }

    const started = await db.$transaction(async (tx) => {
      const updated = await tx.studySession.update({
        where: { id: session.id },
        data: {
          status: 'RUNNING',
          timerStartedAt: new Date(),
          timerPausedAt: null,
          accumulatedSeconds: session.accumulatedSeconds ?? 0,
        },
      });
      await tx.task.update({ where: { id: task.id }, data: { status: 'IN_PROGRESS' } });
      return updated;
    });
    return reply.code(201).send(successResponse({
      ...started,
      elapsedSeconds: started.accumulatedSeconds ?? 0,
    }, "Let's begin with this one."));
  });

  app.post('/api/v1/sessions/:sessionId/pause', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'PAUSED') {
      return reply.send(successResponse({
        ...session,
        elapsedSeconds: session.accumulatedSeconds ?? 0,
      }, 'Study session is already paused'));
    }
    if (session.status === 'ENDED') {
      return conflict(reply, 'SESSION_ENDED', 'An ended session cannot be paused');
    }
    if (session.status !== 'RUNNING') {
      return conflict(reply, 'SESSION_NOT_RUNNING', 'Study session is not running');
    }
    const elapsed = session.timerStartedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000))
      : 0;
    const accumulatedSeconds = (session.accumulatedSeconds ?? 0) + elapsed;
    const paused = await db.studySession.update({
      where: { id: session.id },
      data: {
        status: 'PAUSED',
        timerPausedAt: new Date(),
        accumulatedSeconds,
        timerStartedAt: null,
      },
    });
    return reply.send(successResponse({
      ...paused,
      elapsedSeconds: accumulatedSeconds,
    }, 'Study session paused'));
  });

  app.post('/api/v1/sessions/:sessionId/resume', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'ENDED') {
      return conflict(reply, 'SESSION_ENDED', 'An ended session cannot be resumed');
    }
    if (session.status === 'RUNNING') {
      return reply.send(successResponse({
        ...session,
        elapsedSeconds: elapsedSecondsFor(session),
      }, 'Study session is already running'));
    }
    if (session.status !== 'PAUSED') {
      return conflict(reply, 'SESSION_NOT_PAUSED', 'Study session is not paused');
    }
    const resumed = await db.studySession.update({
      where: { id: session.id },
      data: { status: 'RUNNING', timerStartedAt: new Date(), timerPausedAt: null },
    });
    return reply.send(successResponse({
      ...resumed,
      elapsedSeconds: resumed.accumulatedSeconds ?? 0,
    }, 'Study session resumed'));
  });

  app.post('/api/v1/sessions/:sessionId/stop', async (request, reply) => {
    const db = databaseOrThrow(database);
    const { remainingMinutes, verifiedSeconds } = parseRequest(z.object({
      remainingMinutes: z.number().int().min(0).max(1440).optional(),
      verifiedSeconds: z.number().int().min(0).max(24 * 60 * 60).optional(),
    }), request.body ?? {});
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'ENDED') {
      return reply.send(successResponse({
        ...session,
        elapsedSeconds: session.accumulatedSeconds ?? 0,
      }, 'Study session is already ended'));
    }
    if (!['RUNNING', 'PAUSED'].includes(session.status)) {
      return conflict(reply, 'SESSION_NOT_ACTIVE', 'This study session is not active');
    }
    const runningElapsed = session.status === 'RUNNING' && session.timerStartedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000))
      : 0;
    const finalSeconds = verifiedSeconds !== undefined
      ? verifiedSeconds
      : (session.accumulatedSeconds ?? 0) + runningElapsed;

    const result = await db.$transaction(async (tx) => {
      const ended = await tx.studySession.update({
        where: { id: session.id },
        data: {
          status: 'ENDED',
          timerStartedAt: null,
          timerPausedAt: null,
          accumulatedSeconds: finalSeconds,
        },
      });
      const task = session.taskId
        ? await tx.task.findUnique({ where: { id: session.taskId } })
        : null;
      if (task) {
        const actualMinutes = await sumTaskActualMinutes(tx, task.id, task.actualMinutes ?? 0, ended);
        const updatedTask = await tx.task.update({
          where: { id: task.id },
          data: {
            status: task.status === 'COMPLETED' ? 'COMPLETED' : 'PENDING',
            remainingMinutes: remainingMinutes !== undefined
              ? remainingMinutes
              : task.remainingMinutes ?? task.estimatedMinutes,
            actualMinutes,
          },
        });
        return { ended, task: updatedTask };
      }
      return { ended, task: null };
    });

    const message = messageForStop(result.ended, result.task);
    return reply.send(successResponse({
      ...result.ended,
      elapsedSeconds: finalSeconds,
      remainingMinutes: result.task?.remainingMinutes ?? null,
      actualMinutes: result.task?.actualMinutes ?? null,
    }, message));
  });

  app.get('/api/v1/tasks/:taskId/sessions', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const task = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!task) notFound('Task not found');
    const sessions = db.studySession?.findMany
      ? await db.studySession.findMany({
        where: { taskId: task.id, type: 'STUDY' },
        orderBy: { createdAt: 'desc' },
      })
      : [];
    const timezone = preferences.timezone || 'UTC';
    return reply.send(successResponse({
      task: taskResponse(task, preferences),
      sessions: sessions.map((session) => ({
        id: session.id,
        title: session.title,
        status: session.status,
        startTime: session.startTime ? formatTimeInTimeZone(new Date(session.startTime), timezone) : null,
        endTime: session.endTime ? formatTimeInTimeZone(new Date(session.endTime), timezone) : null,
        accumulatedSeconds: session.accumulatedSeconds ?? 0,
        actualMinutes: Math.floor((session.accumulatedSeconds ?? 0) / 60),
        timerStartedAt: session.timerStartedAt ?? null,
        timerPausedAt: session.timerPausedAt ?? null,
        createdAt: session.createdAt,
      })),
    }, 'Study session history retrieved'));
  });

  app.post('/api/v1/tasks/:taskId/complete', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const result = await completeTaskWorkflow(db, request.params.taskId, preferences);
    return reply.send(successResponse(
      taskResponse(result.task, preferences),
      result.alreadyCompleted ? 'Task is already complete' : "That's one more task taken care of.",
    ));
  });

  app.post('/api/v1/schedules/:date/reschedule', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const date = parseRequest(dateSchema, request.params.date);
    const input = parseRequest(z.object({
      taskIds: z.array(z.string().min(1)).min(1).max(100).optional(),
      apply: z.boolean().default(false),
    }), request.body ?? {});

    const tasks = input.taskIds
      ? await db.task.findMany({
        where: { id: { in: input.taskIds }, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      })
      : await db.task.findMany({
        where: { status: { in: ['PENDING', 'IN_PROGRESS'] } },
      });
    if (input.taskIds && tasks.length !== new Set(input.taskIds).size) {
      notFound('One or more selected tasks are unavailable');
    }

    const sourceScheduleForReschedule = db.schedule?.findFirst
      ? await db.schedule.findFirst({
        where: { scheduleDate: dateAtMidnightUTC(date), status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        include: { sessions: true },
      })
      : null;
    const lockedTaskIds = new Set(
      (sourceScheduleForReschedule?.sessions ?? [])
        .filter((session) => (
          session.type === 'STUDY'
          && session.taskId
          && session.locked
          && session.status !== 'SKIPPED'
        ))
        .map((session) => session.taskId),
    );
    const lockedConflicts = tasks
      .filter((task) => lockedTaskIds.has(task.id))
      .map((task) => ({
        taskId: task.id,
        title: task.title,
        reason: 'TASK_LOCKED',
        message: 'This task has a locked block today. Unlock it before rescheduling.',
      }));
    const tasksToReschedule = tasks.filter((task) => !lockedTaskIds.has(task.id));

    const planningHorizonDays = Math.max(1, Math.min(30, preferences.planningHorizonDays ?? 7));
    const dayContexts = [];
    for (let offset = 1; offset <= planningHorizonDays; offset += 1) {
      const day = addDays(date, offset);
      const availability = await resolveAvailabilityForDate(db, day, preferences);
      const schedule = db.schedule?.findFirst
        ? await db.schedule.findFirst({
          where: { scheduleDate: dateAtMidnightUTC(day), status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
          include: { sessions: { include: { task: true } } },
        })
        : null;
      dayContexts.push({
        date: day,
        timezone: availability.timezone || preferences.timezone || 'UTC',
        periods: availability.periods ?? [],
        unavailableRanges: availability.unavailableRanges ?? [],
        availabilityId: availability.id ?? null,
        fixedBlocks: (schedule?.sessions ?? []).map((session) => ({
          id: session.id,
          sessionId: session.id,
          taskId: session.taskId,
          title: session.title,
          type: session.type,
          locked: session.locked,
          status: session.status,
          taskStatus: session.task?.status,
          priority: session.task?.priority,
          deadline: session.task?.deadline ?? null,
          estimatedMinutes: session.task?.estimatedMinutes,
          remainingMinutes: session.task?.remainingMinutes,
          startTime: session.startTime,
          endTime: session.endTime,
        })),
      });
    }

    const basePlan = buildReschedulePlan({
      fromDate: date,
      tasks: tasksToReschedule,
      dayContexts,
      preferences,
    });
    const plan = {
      ...basePlan,
      conflicts: [...lockedConflicts, ...basePlan.conflicts],
      message: lockedConflicts.length || basePlan.conflicts.length
        ? 'Some tasks could not find a valid slot. Review the conflicts before changing the plan.'
        : basePlan.message,
    };

    let appliedCount = 0;
    if (input.apply) {
      const availabilityByDate = new Map(dayContexts.map((context) => [context.date, context.availabilityId]));
      const allProposals = [...plan.proposals, ...plan.displacedProposals];
      const sourceSchedule = db.schedule?.findFirst
        ? await db.schedule.findFirst({
          where: { scheduleDate: dateAtMidnightUTC(date), status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
          include: { sessions: true },
        })
        : null;
      const sourceActiveTaskIds = new Set(
        (sourceSchedule?.sessions ?? [])
          .filter((session) => (
            session.type === 'STUDY'
            && session.taskId
            && ['PENDING', 'IN_PROGRESS'].includes(session.status)
          ))
          .map((session) => session.taskId),
      );
      const futureStart = zonedDateTimeToUtc(
        addDays(date, 1),
        '00:00',
        preferences.timezone || 'UTC',
      );
      const futureSessions = db.studySession?.findMany && allProposals.length
        ? await db.studySession.findMany({
          where: {
            taskId: { in: [...new Set(allProposals.map((proposal) => proposal.taskId))] },
            type: 'STUDY',
            status: { not: 'SKIPPED' },
            startTime: { gte: futureStart },
          },
        })
        : [];
      const futureTaskIds = new Set(futureSessions.map((session) => session.taskId));
      const sourceSessionById = new Map(
        (sourceSchedule?.sessions ?? []).map((session) => [session.id, session]),
      );

      for (const proposal of allProposals) {
        if (proposal.sourceBlockId) {
          const sourceBlock = db.studySession?.findUnique
            ? await db.studySession.findUnique({ where: { id: proposal.sourceBlockId } })
            : sourceSessionById.get(proposal.sourceBlockId);
          if (sourceBlock?.status === 'SKIPPED') continue;
        } else if (!sourceActiveTaskIds.has(proposal.taskId) && futureTaskIds.has(proposal.taskId)) {
          // This task was already carried forward by an earlier reschedule request.
          continue;
        }
        const targetSchedule = await getOrCreateActiveSchedule(
          db,
          proposal.proposedDate,
          availabilityByDate.get(proposal.proposedDate) ?? null,
        );
        const existingSession = db.studySession?.findMany
          ? await db.studySession.findMany({
            where: {
              scheduleId: targetSchedule.id,
              taskId: proposal.taskId,
              status: { not: 'SKIPPED' },
            },
          })
          : [];
        const alreadyScheduled = existingSession.some((session) => (
          new Date(session.startTime).getTime() === new Date(proposal.startTime).getTime()
          && new Date(session.endTime).getTime() === new Date(proposal.endTime).getTime()
        ));
        if (alreadyScheduled) continue;

        await db.studySession.create({
          data: {
            scheduleId: targetSchedule.id,
            taskId: proposal.taskId,
            title: proposal.title,
            type: 'STUDY',
            startTime: new Date(proposal.startTime),
            endTime: new Date(proposal.endTime),
            status: 'PENDING',
          },
        });
        if (proposal.sourceBlockId) {
          await db.studySession.update({
            where: { id: proposal.sourceBlockId },
            data: { status: 'SKIPPED' },
          });
        } else {
          const sourceSchedule = await db.schedule.findFirst({
            where: { scheduleDate: dateAtMidnightUTC(date), status: 'ACTIVE' },
            orderBy: { createdAt: 'desc' },
            include: { sessions: true },
          });
          const sourceIds = (sourceSchedule?.sessions ?? [])
            .filter((session) => (
              session.taskId === proposal.taskId
              && session.type === 'STUDY'
              && session.status === 'PENDING'
              && !session.locked
            ))
            .map((session) => session.id);
          if (sourceIds.length && db.studySession?.updateMany) {
            await db.studySession.updateMany({
              where: { id: { in: sourceIds } },
              data: { status: 'SKIPPED' },
            });
          }
        }
        if (db.schedule?.update) {
          await db.schedule.update({
            where: { id: targetSchedule.id },
            data: {
              totalStudyMinutes: targetSchedule.totalStudyMinutes + proposal.durationMinutes,
            },
          });
        }
        appliedCount += 1;
      }
    }

    return reply.send(successResponse({
      ...plan,
      fromDate: date,
      applied: Boolean(input.apply),
      appliedCount,
      message: input.apply
        ? appliedCount > 0
          ? 'The plan has been updated. You can adjust individual blocks whenever you like.'
          : 'The plan already reflects these changes. Nothing else was added.'
        : plan.message,
    }, input.apply ? 'Reschedule applied' : 'Reschedule proposal ready'));
  });

  app.get('/api/v1/progress/daily', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const date = parseRequest(
      z.object({ date: dateSchema.optional() }),
      request.query,
    ).date ?? formatDateInTimeZone(new Date(), preferences.timezone);
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnightUTC(date) },
      orderBy: { createdAt: 'desc' },
      include: { sessions: { include: { task: true } } },
    });
    const studySessions = schedule?.sessions.filter(
      (session) => session.type === 'STUDY' && session.taskId,
    ) ?? [];
    const taskMap = new Map();
    for (const session of studySessions) {
      if (!taskMap.has(session.taskId)) {
        taskMap.set(session.taskId, session.task ?? {
          id: session.taskId,
          title: session.title,
          status: 'PENDING',
          actualMinutes: 0,
          estimatedMinutes: 0,
          remainingMinutes: 0,
        });
      }
    }
    const tasks = [...taskMap.values()].filter((task) => task.status !== 'CANCELLED');
    const completedTasks = tasks.filter((task) => task.status === 'COMPLETED').length;
    const totalTasks = tasks.length;
    let movedTaskIds = new Set(
      studySessions.filter((session) => session.status === 'SKIPPED').map((session) => session.taskId),
    );
    if (movedTaskIds.size && db.studySession?.findMany) {
      const nextDayStart = zonedDateTimeToUtc(
        addDays(date, 1),
        '00:00',
        preferences.timezone || 'UTC',
      );
      const futureSessions = await db.studySession.findMany({
        where: {
          taskId: { in: [...movedTaskIds] },
          type: 'STUDY',
          status: { not: 'SKIPPED' },
          startTime: { gte: nextDayStart },
        },
      });
      movedTaskIds = new Set(futureSessions.map((session) => session.taskId));
    }
    const actualStudyMinutes = tasks.reduce(
      (total, task) => total + (task.actualMinutes ?? 0),
      0,
    );
    const data = {
      date,
      totalTasks,
      completedTasks,
      pendingTasks: totalTasks - completedTasks,
      completionPercentage: totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0,
      scheduledStudyMinutes: schedule?.totalStudyMinutes ?? 0,
      actualStudyMinutes,
      tasksMovedToFuture: movedTaskIds.size,
      message: progressMessage({
        totalTasks,
        completedTasks,
        pendingTasks: totalTasks - completedTasks,
        movedToFuture: movedTaskIds.size,
      }),
      taskSummaries: tasks.map((task) => ({
        taskId: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        estimatedMinutes: task.estimatedMinutes,
        remainingMinutes: task.remainingMinutes,
        actualMinutes: task.actualMinutes ?? 0,
      })),
    };
    return reply.send(successResponse(data, 'Daily progress retrieved'));
  });

  app.post('/api/v1/ai/task-understanding', async (request, reply) => {
    const input = parseRequest(z.object({
      title: z.string().trim().min(1).max(200),
      notes: z.string().trim().max(2000).optional().nullable(),
      category: z.string().trim().max(100).optional().nullable(),
      estimatedMinutes: z.number().int().min(5).max(1440).optional(),
    }), request.body);
    const result = await getTaskUnderstanding(input);
    return reply.send(successResponse(result, 'Task suggestions are ready'));
  });

  app.post('/api/v1/ai/schedule-explanation', async (request, reply) => {
    const db = databaseOrThrow(database);
    const preferences = await loadPreferences(db);
    const input = parseRequest(z.object({
      scheduleId: z.string().min(1).optional(),
      date: dateSchema.optional(),
    }).refine((value) => value.scheduleId || value.date, 'Provide a scheduleId or date'), request.body);
    let schedule;
    if (input.scheduleId) {
      schedule = await db.schedule.findUnique({
        where: { id: input.scheduleId },
        include: { sessions: { include: { task: true } }, availability: true },
      });
    } else {
      schedule = await db.schedule.findFirst({
        where: { scheduleDate: dateAtMidnightUTC(input.date) },
        orderBy: { createdAt: 'desc' },
        include: { sessions: { include: { task: true } }, availability: true },
      });
    }
    if (!schedule) notFound('Schedule not found');
    const plan = scheduleResponse(schedule, {
      timezone: schedule.availability?.timezone || preferences.timezone,
      includeSkipped: true,
    });
    const result = await getScheduleExplanation({
      plan: {
        date: plan.date,
        totalStudyMinutes: plan.totalStudyMinutes,
        totalBreakMinutes: plan.totalBreakMinutes,
        blocks: plan.sessions.map((session) => ({
          type: session.type,
          title: session.title,
          durationMinutes: session.durationMinutes,
        })),
        unscheduledTasks: plan.unscheduledTasks,
      },
      tasks: (schedule.sessions ?? []).map((session) => session.task).filter(Boolean),
    });
    return reply.send(successResponse(result, 'Schedule explanation ready'));
  });
}

function messageForStop(session, task) {
  if (task && task.remainingMinutes === 0) {
    return 'Study session ended. You can mark the task complete when you are ready.';
  }
  return 'Study session ended. Let us know how much time remains for this task.';
}
