import { z } from 'zod';
import { errorResponse, successResponse } from '../lib/responses.js';
import { parseRequest } from '../lib/validation.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  },
  'Enter a valid calendar date',
);
const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const difficultySchema = z.enum(['EASY', 'MEDIUM', 'HARD']);
const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  estimatedMinutes: z.number().int().min(5).max(1440),
  remainingMinutes: z.number().int().min(0).max(1440).optional(),
  category: z.string().trim().max(100).optional().nullable(),
  priority: prioritySchema.default('MEDIUM'),
  difficulty: difficultySchema.default('MEDIUM'),
  deadline: z.union([dateSchema, z.string().datetime({ offset: true })]).optional().nullable(),
  deadlineTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
});
const availabilitySchema = z.object({
  availableDate: dateSchema,
  availableMinutes: z.number().int().min(1).max(1440),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  preferredBreakMinutes: z.number().int().min(0).max(60).default(10),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  unavailableRanges: z.array(z.object({
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })).optional().default([]),
  timezone: z.string().trim().min(1).max(100).optional().default('UTC'),
  weekdayKey: z.string().trim().max(20).optional().nullable(),
}).refine(({ startTime, availableMinutes }) => {
  const [hour, minute] = startTime.split(':').map(Number);
  return hour * 60 + minute + availableMinutes <= 1440;
}, 'Available study time must end before midnight');

function databaseOrThrow(database) {
  if (!database) {
    const error = new Error('Database is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  return database;
}

function dateAtMidnight(date) {
  return new Date(`${date}T00:00:00.000Z`);
}

function normalizeDeadline(deadline, deadlineTime) {
  if (!deadline) return null;
  if (deadline.includes('T')) return new Date(deadline);
  const time = deadlineTime || '23:59';
  return new Date(`${deadline}T${time}:00.000Z`);
}

function toTime(date) {
  return date.toISOString().slice(11, 16);
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  throw error;
}

function taskResponse(task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    estimatedMinutes: task.estimatedMinutes,
    remainingMinutes: task.remainingMinutes ?? task.estimatedMinutes,
    actualMinutes: task.actualMinutes,
    category: task.category ?? null,
    priority: task.priority,
    difficulty: task.difficulty,
    deadline: task.deadline?.toISOString() ?? null,
    status: task.status,
    createdAt: task.createdAt,
  };
}

function scheduleResponse(schedule, sessions = schedule.sessions ?? []) {
  const date = schedule.scheduleDate.toISOString().slice(0, 10);
  return {
    scheduleId: schedule.id,
    date,
    totalAvailableMinutes: schedule.availability?.availableMinutes ?? (
      schedule.totalStudyMinutes + schedule.totalBreakMinutes
    ),
    totalStudyMinutes: schedule.totalStudyMinutes,
    totalBreakMinutes: schedule.totalBreakMinutes,
    sessions: sessions.map((session) => ({
      id: session.id,
      taskId: session.taskId,
      title: session.title,
      type: session.type,
      startTime: toTime(session.startTime),
      endTime: toTime(session.endTime),
      durationMinutes: Math.round((session.endTime - session.startTime) / 60000),
      status: session.status,
      taskStatus: session.task?.status,
    })),
  };
}

export async function registerApiRoutes(app, database) {
  app.get('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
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
    return reply.send(successResponse({ tasks: tasks.map(taskResponse) }, 'Tasks retrieved'));
  });

  app.post('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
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
          deadline: normalizeDeadline(deadline, deadlineTime),
        };
      }),
      orderBy: { createdAt: 'asc' },
    });
    return reply.code(201).send(
      successResponse({ tasks: tasks.map(taskResponse) }, 'Tasks created successfully'),
    );
  });

  app.patch('/api/v1/tasks/:taskId/status', async (request, reply) => {
    const db = databaseOrThrow(database);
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
    const updated = await db.$transaction(async (tx) => {
      const task = await tx.task.update({
        where: { id: existing.id },
        data: {
          status,
          ...(actualMinutes === undefined ? {} : { actualMinutes }),
          ...(remainingMinutes === undefined ? {} : { remainingMinutes }),
          ...(status === 'COMPLETED' ? { remainingMinutes: 0 } : {}),
          completedAt: status === 'COMPLETED' ? new Date() : null,
        },
      });
      await tx.taskHistory.create({
        data: { taskId: task.id, previousStatus: existing.status, newStatus: status },
      });
      await tx.studySession.updateMany({
        where: { taskId: task.id, status: { not: 'SKIPPED' } },
        data: { status: status === 'COMPLETED' ? 'COMPLETED' : 'PENDING' },
      });
      return task;
    });
    return reply.send(successResponse(taskResponse(updated), 'Task status updated'));
  });

  app.patch('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const updates = parseRequest(taskInputSchema.partial(), request.body);
    if (!await db.task.findUnique({ where: { id: request.params.taskId } })) {
      notFound('Task not found');
    }
    const { deadlineTime, deadline, ...fields } = updates;
    const data = {
      ...fields,
      ...(deadline === undefined
        ? {}
        : { deadline: normalizeDeadline(deadline, deadlineTime) }),
    };
    const task = await db.task.update({
      where: { id: request.params.taskId },
      data,
    });
    return reply.send(successResponse(taskResponse(task), 'Task updated'));
  });

  app.delete('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    if (!await db.task.findUnique({ where: { id: request.params.taskId } })) {
      notFound('Task not found');
    }
    await db.task.delete({ where: { id: request.params.taskId } });
    return reply.send(successResponse({ id: request.params.taskId }, 'Task deleted'));
  });

  app.post('/api/v1/availability', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(availabilitySchema, request.body);
    const availability = await db.availability.upsert({
      where: { availableDate: dateAtMidnight(input.availableDate) },
      create: {
        ...input,
        availableDate: dateAtMidnight(input.availableDate),
      },
      update: {
        availableMinutes: input.availableMinutes,
        startTime: input.startTime,
        preferredBreakMinutes: input.preferredBreakMinutes,
        endTime: input.endTime,
        unavailableRanges: input.unavailableRanges,
        timezone: input.timezone,
        weekdayKey: input.weekdayKey,
      },
    });
    return reply.send(successResponse({
      availabilityId: availability.id,
      availableDate: availability.availableDate.toISOString().slice(0, 10),
      availableMinutes: availability.availableMinutes,
      startTime: availability.startTime,
      preferredBreakMinutes: availability.preferredBreakMinutes,
    }, 'Study availability saved'));
  });

  app.post('/api/v1/preferences', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(z.object({
      timezone: z.string().trim().min(1).max(100).default('UTC'),
      focusMinutes: z.number().int().min(5).max(180).default(45),
      breakMinutes: z.number().int().min(0).max(60).default(10),
      allowSplitTasks: z.boolean().default(true),
      preferredStartTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().nullable(),
      preferredEndTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().nullable(),
      planningHorizonDays: z.number().int().min(1).max(30).default(7),
    }), request.body);
    const existing = await db.userPreference.findFirst();
    const preference = existing
      ? await db.userPreference.update({ where: { id: existing.id }, data: input })
      : await db.userPreference.create({ data: input });
    return reply.send(successResponse(preference, 'Study preferences saved'));
  });

  app.post('/api/v1/schedules/generate', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(z.object({
      availabilityId: z.string().min(1),
      taskIds: z.array(z.string().min(1)).min(1).max(100),
      preferences: z.object({
        breakMinutes: z.number().int().min(0).max(60).optional(),
        includeBufferTime: z.boolean().optional(),
      }).optional(),
    }), request.body);
    const availability = await db.availability.findUnique({
      where: { id: input.availabilityId },
    });
    if (!availability) notFound('Study availability not found');
    const tasks = await db.task.findMany({
      where: { id: { in: input.taskIds }, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    });
    if (tasks.length !== new Set(input.taskIds).size) {
      notFound('One or more selected tasks are unavailable');
    }

    const priority = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    tasks.sort((a, b) => priority[a.priority] - priority[b.priority]
      || (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity)
      || a.createdAt.getTime() - b.createdAt.getTime());

    const breakMinutes = input.preferences?.breakMinutes
      ?? availability.preferredBreakMinutes;
    const scheduleDate = availability.availableDate;
    const [hour, minute] = availability.startTime.split(':').map(Number);
    let cursor = new Date(scheduleDate);
    cursor.setUTCHours(hour, minute, 0, 0);
    let remainingMinutes = availability.availableMinutes;
    let totalStudyMinutes = 0;
    let totalBreakMinutes = 0;
    const planned = [];
    const unscheduledTasks = [];

    for (const task of tasks) {
      const requiredBreak = planned.length ? breakMinutes : 0;
      const duration = task.remainingMinutes ?? task.estimatedMinutes;
      if (duration + requiredBreak > remainingMinutes) {
        unscheduledTasks.push({ id: task.id, title: task.title, priority: task.priority });
        continue;
      }
      if (requiredBreak > 0) {
        const endTime = new Date(cursor.getTime() + requiredBreak * 60000);
        planned.push({
          taskId: null,
          title: 'Short Break',
          type: 'BREAK',
          startTime: cursor,
          endTime,
        });
        cursor = endTime;
        remainingMinutes -= requiredBreak;
        totalBreakMinutes += requiredBreak;
      }
      const endTime = new Date(cursor.getTime() + duration * 60000);
      planned.push({
        taskId: task.id,
        title: task.title,
        type: 'STUDY',
        startTime: cursor,
        endTime,
      });
      cursor = endTime;
      remainingMinutes -= task.estimatedMinutes;
      totalStudyMinutes += duration;
    }

    if (planned.length === 0) {
      return reply.code(400).send(errorResponse(
        'NO_TASKS_FIT',
        'None of the selected tasks fit within the available study time',
      ));
    }

    const schedule = await db.$transaction(async (tx) => {
      const createdSchedule = await tx.schedule.create({
        data: {
          availabilityId: availability.id,
          scheduleDate,
          totalStudyMinutes,
          totalBreakMinutes,
        },
      });
      const sessions = [];
      for (const session of planned) {
        sessions.push(await tx.studySession.create({
          data: { ...session, scheduleId: createdSchedule.id },
        }));
      }
      return { ...createdSchedule, availability, sessions };
    });

    return reply.code(201).send(successResponse({
      ...scheduleResponse(schedule),
      unscheduledTasks,
      warnings: unscheduledTasks.length
        ? ['Some tasks did not fit into the available study time.']
        : [],
    }, 'Study schedule generated successfully'));
  });

  app.get('/api/v1/schedules/:scheduleId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const schedule = await db.schedule.findUnique({
      where: { id: request.params.scheduleId },
      include: {
        availability: true,
        sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
      },
    });
    if (!schedule) notFound('Schedule not found');
    return reply.send(successResponse(scheduleResponse(schedule), 'Schedule retrieved'));
  });

  app.patch('/api/v1/schedule-blocks/:blockId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const updates = parseRequest(z.object({
      startTime: z.string().datetime().optional(),
      durationMinutes: z.number().int().min(5).max(1440).optional(),
      locked: z.boolean().optional(),
      remove: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0, 'Provide at least one schedule change'), request.body);
    const block = await db.studySession.findUnique({ where: { id: request.params.blockId } });
    if (!block) notFound('Schedule block not found');
    if (block.locked && updates.locked !== false) {
      return reply.code(409).send(errorResponse('BLOCK_LOCKED', 'Unlock this block before changing it'));
    }
    if (updates.remove) {
      await db.studySession.update({ where: { id: block.id }, data: { status: 'SKIPPED' } });
      return reply.send(successResponse({ id: block.id, removed: true }, 'Schedule block removed'));
    }
    const data = { ...(updates.locked !== undefined ? { locked: updates.locked } : {}) };
    if (updates.startTime) data.startTime = new Date(updates.startTime);
    if (updates.durationMinutes) data.endTime = new Date(
      (updates.startTime ? new Date(updates.startTime) : block.startTime).getTime()
      + updates.durationMinutes * 60000,
    );
    const updated = await db.studySession.update({ where: { id: block.id }, data });
    return reply.send(successResponse(updated, 'Schedule block updated'));
  });

  app.get('/api/v1/schedules', async (request, reply) => {
    const db = databaseOrThrow(database);
    const date = request.query.date ?? new Date().toISOString().slice(0, 10);
    const validatedDate = parseRequest(dateSchema, date);
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnight(validatedDate) },
      orderBy: { createdAt: 'desc' },
      include: {
        sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
        availability: true,
      },
    });
    return reply.send(successResponse(
      schedule ? scheduleResponse(schedule) : null,
      'Schedule retrieved',
    ));
  });

  app.get('/api/v1/timer/active', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findFirst({
      where: { status: { in: ['RUNNING', 'PAUSED'] } },
      include: { task: true },
    });
    if (!session) return reply.send(successResponse(null, 'No active timer'));
    let elapsedSeconds = session.accumulatedSeconds ?? 0;
    if (session.status === 'RUNNING' && session.timerStartedAt) {
      elapsedSeconds += Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000));
    }
    return reply.send(successResponse({
      id: session.id,
      taskId: session.taskId,
      status: session.status,
      elapsedSeconds,
    }, 'Active timer retrieved'));
  });

  app.post('/api/v1/tasks/:taskId/sessions/start', async (request, reply) => {
    const db = databaseOrThrow(database);
    const task = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!task) notFound('Task not found');
    if (task.status === 'COMPLETED') {
      return reply.code(409).send(errorResponse('TASK_COMPLETED', 'A completed task cannot start a new session'));
    }

    const active = await db.studySession.findFirst({
      where: { status: { in: ['RUNNING', 'PAUSED'] } },
    });
    if (active) {
      if (active.taskId === task.id) {
        if (active.status === 'PAUSED') {
          const resumed = await db.studySession.update({
            where: { id: active.id },
            data: { status: 'RUNNING', timerStartedAt: new Date(), timerPausedAt: null },
          });
          return reply.send(successResponse(resumed, 'Study session resumed'));
        }
        return reply.send(successResponse(active, 'Study session is already running'));
      }
      return reply.code(409).send(errorResponse('TIMER_ACTIVE', 'Only one study timer can run at a time'));
    }

    let session = await db.studySession.findFirst({
      where: { taskId: task.id, status: { in: ['PENDING', 'IN_PROGRESS', 'ENDED'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (session) {
      session = await db.studySession.update({
        where: { id: session.id },
        data: {
          status: 'RUNNING',
          timerStartedAt: new Date(),
          accumulatedSeconds: session.accumulatedSeconds ?? 0,
        },
      });
    } else {
      return reply.code(409).send(errorResponse(
        'NO_SCHEDULE_BLOCK',
        'Start this task from one of its schedule blocks',
      ));
    }
    await db.task.update({
      where: { id: task.id },
      data: { status: 'IN_PROGRESS' },
    });
    return reply.code(201).send(successResponse(session, 'Study session started'));
  });

  app.post('/api/v1/sessions/:sessionId/pause', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'PAUSED') return reply.send(successResponse(session, 'Study session is already paused'));
    if (session.status === 'ENDED') return reply.code(409).send(errorResponse('SESSION_ENDED', 'An ended session cannot be paused'));
    if (session.status !== 'RUNNING') return reply.code(409).send(errorResponse('SESSION_NOT_RUNNING', 'Study session is not running'));
    const elapsed = session.timerStartedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000))
      : 0;
    const paused = await db.studySession.update({
      where: { id: session.id },
      data: {
        status: 'PAUSED',
        timerPausedAt: new Date(),
        accumulatedSeconds: (session.accumulatedSeconds ?? 0) + elapsed,
        timerStartedAt: null,
      },
    });
    return reply.send(successResponse(paused, 'Study session paused'));
  });

  app.post('/api/v1/sessions/:sessionId/resume', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'ENDED') return reply.code(409).send(errorResponse('SESSION_ENDED', 'An ended session cannot be resumed'));
    if (session.status === 'RUNNING') return reply.send(successResponse(session, 'Study session is already running'));
    if (session.status !== 'PAUSED') return reply.code(409).send(errorResponse('SESSION_NOT_PAUSED', 'Study session is not paused'));
    const resumed = await db.studySession.update({
      where: { id: session.id },
      data: { status: 'RUNNING', timerStartedAt: new Date(), timerPausedAt: null },
    });
    return reply.send(successResponse(resumed, 'Study session resumed'));
  });

  app.post('/api/v1/sessions/:sessionId/stop', async (request, reply) => {
    const db = databaseOrThrow(database);
    const session = await db.studySession.findUnique({ where: { id: request.params.sessionId } });
    if (!session) notFound('Study session not found');
    if (session.status === 'ENDED') return reply.send(successResponse(session, 'Study session is already ended'));
    const elapsed = session.status === 'RUNNING' && session.timerStartedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000))
      : 0;
    const accumulatedSeconds = (session.accumulatedSeconds ?? 0) + elapsed;
    const ended = await db.$transaction(async (tx) => {
      const result = await tx.studySession.update({
        where: { id: session.id },
        data: { status: 'ENDED', timerStartedAt: null, timerPausedAt: null, accumulatedSeconds },
      });
      if (session.taskId) {
        await tx.task.update({
          where: { id: session.taskId },
          data: { status: 'IN_PROGRESS', actualMinutes: Math.floor(accumulatedSeconds / 60) },
        });
      }
      return result;
    });
    return reply.send(successResponse({ ...ended, elapsedSeconds: accumulatedSeconds }, 'Study session ended'));
  });

  app.post('/api/v1/tasks/:taskId/complete', async (request, reply) => {
    const db = databaseOrThrow(database);
    const task = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!task) notFound('Task not found');
    if (task.status === 'COMPLETED') {
      return reply.send(successResponse(taskResponse(task), 'Task is already complete'));
    }

    const openSessions = await db.studySession.findMany({
      where: { taskId: task.id, status: { in: ['RUNNING', 'PAUSED'] } },
    });
    let finalSeconds = 0;
    const completed = await db.$transaction(async (tx) => {
      for (const session of openSessions) {
        const runningElapsed = session.status === 'RUNNING' && session.timerStartedAt
          ? Math.max(0, Math.floor((Date.now() - new Date(session.timerStartedAt).getTime()) / 1000))
          : 0;
        const accumulatedSeconds = (session.accumulatedSeconds ?? 0) + runningElapsed;
        finalSeconds += accumulatedSeconds;
        await tx.studySession.update({
          where: { id: session.id },
          data: { status: 'ENDED', timerStartedAt: null, timerPausedAt: null, accumulatedSeconds },
        });
      }
      if (await tx.studySession.updateMany) {
        await tx.studySession.updateMany({
          where: { taskId: task.id, status: { in: ['PENDING', 'IN_PROGRESS', 'RUNNING', 'PAUSED'] } },
          data: { status: 'COMPLETED', locked: false },
        });
      }
      const updated = await tx.task.update({
        where: { id: task.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          remainingMinutes: 0,
          actualMinutes: finalSeconds ? Math.floor(finalSeconds / 60) : task.actualMinutes,
        },
      });
      await tx.taskHistory.create({
        data: { taskId: task.id, previousStatus: task.status, newStatus: 'COMPLETED' },
      });
      return updated;
    });
    return reply.send(successResponse(taskResponse(completed), 'Task completed'));
  });

  app.post('/api/v1/schedules/:date/reschedule', async (request, reply) => {
    const db = databaseOrThrow(database);
    const date = parseRequest(dateSchema, request.params.date);
    const input = parseRequest(z.object({
      taskIds: z.array(z.string().min(1)).min(1).max(100),
      apply: z.boolean().default(false),
    }), request.body);
    const tasks = await db.task.findMany({
      where: { id: { in: input.taskIds }, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    });
    const proposed = [];
    const conflicts = [];
    for (const task of tasks) {
      const remaining = task.remainingMinutes ?? task.estimatedMinutes;
      if (remaining <= 0) {
        conflicts.push({ taskId: task.id, reason: 'The task has no remaining duration. Confirm its remaining work.' });
        continue;
      }
      proposed.push({
        taskId: task.id,
        title: task.title,
        suggestedDate: date,
        durationMinutes: remaining,
        requiresReview: true,
      });
    }
    return reply.send(successResponse({
      proposed,
      conflicts,
      applied: false,
      message: conflicts.length
        ? 'Some tasks could not find a valid slot. Review the conflicts before changing the plan.'
        : 'Review these proposed changes before applying the reschedule.',
    }, 'Reschedule proposal ready'));
  });

  app.get('/api/v1/progress/daily', async (request, reply) => {
    const db = databaseOrThrow(database);
    const date = parseRequest(dateSchema, request.query.date
      ?? new Date().toISOString().slice(0, 10));
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnight(date) },
      orderBy: { createdAt: 'desc' },
      include: { sessions: { include: { task: true } } },
    });
    const taskSessions = schedule?.sessions.filter(
      (session) => session.type === 'STUDY' && session.taskId,
    ) ?? [];
    const taskStatuses = new Map(taskSessions.map((session) => [
      session.taskId,
      session.task?.status ?? 'PENDING',
    ]));
    const completedTasks = [...taskStatuses.values()].filter((status) => status === 'COMPLETED').length;
    const totalTasks = taskStatuses.size;
    const data = {
      date,
      totalTasks,
      completedTasks,
      pendingTasks: totalTasks - completedTasks,
      completionPercentage: totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0,
      scheduledStudyMinutes: schedule?.totalStudyMinutes ?? 0,
      actualStudyMinutes: taskSessions.reduce(
        (total, session) => total + (session.task?.actualMinutes ?? 0),
        0,
      ),
    };
    return reply.send(successResponse(data, 'Daily progress retrieved'));
  });
}
