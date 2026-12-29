import {
  addDays,
  formatDateInTimeZone,
  formatTimeInTimeZone,
  minutesToTime,
  timeToMinutes,
  zonedDateTimeToUtc,
} from '../lib/time.js';

export const PRIORITY_WEIGHT = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const DEFAULT_FOCUS_MINUTES = 45;
const DEFAULT_BREAK_MINUTES = 10;
const DEFAULT_BUFFER_MINUTES = 10;

function toMs(value) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function mergeIntervals(intervals) {
  const sorted = [...intervals]
    .filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const interval of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function subtractInterval(intervals, start, end) {
  if (end <= start) return intervals;
  const result = [];
  for (const interval of intervals) {
    if (interval.end <= start || interval.start >= end) {
      result.push(interval);
      continue;
    }
    if (interval.start < start) result.push({ start: interval.start, end: start });
    if (interval.end > end) result.push({ start: end, end: interval.end });
  }
  return result.sort((a, b) => a.start - b.start || a.end - b.end);
}

function normalizePeriods({ periods, availability, preferences }) {
  if (Array.isArray(periods) && periods.length) return periods;
  if (Array.isArray(availability?.periods) && availability.periods.length) {
    return availability.periods;
  }
  if (availability?.startTime) {
    const start = timeToMinutes(availability.startTime);
    const end = availability.endTime
      ? timeToMinutes(availability.endTime)
      : start + Number(availability.availableMinutes ?? 0);
    if (end > start) {
      return [{ startTime: availability.startTime, endTime: minutesToTime(end) }];
    }
  }
  return [];
}

function applyPreferredWindow(periods, preferences) {
  const preferredStart = preferences?.preferredStartTime
    ? timeToMinutes(preferences.preferredStartTime)
    : 0;
  const preferredEnd = preferences?.preferredEndTime
    ? timeToMinutes(preferences.preferredEndTime)
    : 24 * 60 - 1;
  return periods
    .map((period) => ({
      startTime: minutesToTime(Math.max(timeToMinutes(period.startTime), preferredStart)),
      endTime: minutesToTime(Math.min(timeToMinutes(period.endTime), preferredEnd)),
    }))
    .filter((period) => timeToMinutes(period.endTime) > timeToMinutes(period.startTime));
}

export function buildFreeIntervals({
  date,
  timezone = 'UTC',
  periods = [],
  availability = null,
  unavailableRanges = [],
  fixedBlocks = [],
  preferences = {},
  bufferMinutes = 0,
}) {
  const timeZone = availability?.timezone || timezone || 'UTC';
  const rawPeriods = applyPreferredWindow(
    normalizePeriods({ periods, availability, preferences }),
    preferences,
  );
  let free = rawPeriods.map((period) => {
    const start = zonedDateTimeToUtc(date, period.startTime, timeZone).getTime();
    let end = zonedDateTimeToUtc(date, period.endTime, timeZone).getTime();
    if (end <= start) {
      const [startHour, startMinute] = period.startTime.split(':').map(Number);
      const [endHour, endMinute] = period.endTime.split(':').map(Number);
      const startMinutes = startHour * 60 + startMinute;
      let endMinutes = endHour * 60 + endMinute;
      if (endMinutes <= startMinutes) endMinutes += 24 * 60;
      end = start + (endMinutes - startMinutes) * 60000;
    }
    return { start, end };
  });

  if (bufferMinutes > 0) {
    free = free.map((interval) => ({
      start: interval.start,
      end: Math.max(interval.start, interval.end - bufferMinutes * 60000),
    }));
  }
  free = mergeIntervals(free);

  for (const range of unavailableRanges ?? []) {
    if (!range?.startTime || !range?.endTime) continue;
    const start = zonedDateTimeToUtc(date, range.startTime, timeZone).getTime();
    let end = zonedDateTimeToUtc(date, range.endTime, timeZone).getTime();
    if (end <= start) end += 24 * 60 * 60000;
    free = subtractInterval(free, start, end);
  }

  for (const block of fixedBlocks ?? []) {
    if (!block || block.status === 'SKIPPED') continue;
    const start = toMs(block.startTime);
    const end = toMs(block.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    free = subtractInterval(free, start, end);
  }

  return mergeIntervals(free);
}

export function taskUrgencyScore(task, referenceDate, timezone = 'UTC') {
  const weight = PRIORITY_WEIGHT[task.priority] ?? PRIORITY_WEIGHT.MEDIUM;
  let score = weight * 20;
  if (task.deadline) {
    const deadlineMs = toMs(task.deadline);
    const dayStart = zonedDateTimeToUtc(referenceDate, '00:00', timezone).getTime();
    const hoursUntilDeadline = (deadlineMs - dayStart) / 3600000;
    if (hoursUntilDeadline < 0) score += 150;
    else score += Math.max(0, 72 - hoursUntilDeadline) * 0.8;
  }
  return score;
}

function deadlineSortValue(task) {
  return task.deadline ? toMs(task.deadline) : Number.POSITIVE_INFINITY;
}

export function sortTasksByUrgency(tasks, referenceDate, timezone = 'UTC') {
  return [...tasks].sort((a, b) => (
    taskUrgencyScore(b, referenceDate, timezone) - taskUrgencyScore(a, referenceDate, timezone)
    || deadlineSortValue(a) - deadlineSortValue(b)
    || (toMs(a.createdAt ?? 0) - toMs(b.createdAt ?? 0))
    || String(a.id).localeCompare(String(b.id))
  ));
}

function findSlot({ free, lastStudyEnd, breakMinutes, chunkMinutes, deadlineMs }) {
  const chunkMs = chunkMinutes * 60000;
  const breakMs = breakMinutes * 60000;
  for (const interval of free) {
    let start = interval.start;
    let breakBlock = null;
    if (lastStudyEnd !== null && lastStudyEnd !== undefined) {
      const gap = interval.start - lastStudyEnd;
      if (gap < breakMs) {
        const needed = breakMs - Math.max(0, gap);
        if (gap === 0 && needed > 0) {
          breakBlock = {
            taskId: null,
            title: 'Short Break',
            type: 'BREAK',
            startTime: new Date(interval.start),
            endTime: new Date(interval.start + needed),
            durationMinutes: Math.round(needed / 60000),
          };
        }
        start = interval.start + needed;
      }
    }
    if (start + chunkMs > interval.end) continue;
    if (deadlineMs && start + chunkMs > deadlineMs) break;
    return { start, end: start + chunkMs, breakBlock };
  }
  return null;
}

export function buildDayPlan({
  date,
  timezone = 'UTC',
  periods,
  availability = null,
  unavailableRanges = [],
  preferences = {},
  tasks = [],
  fixedBlocks = [],
  bufferMinutes = 0,
}) {
  const timeZone = availability?.timezone || timezone || 'UTC';
  const focusMinutes = clamp(Number(preferences.focusMinutes ?? DEFAULT_FOCUS_MINUTES), 5, 180);
  const breakMinutes = clamp(Number(preferences.breakMinutes ?? DEFAULT_BREAK_MINUTES), 0, 60);
  const allowSplitTasks = preferences.allowSplitTasks !== false;

  const initialFree = buildFreeIntervals({
    date,
    timezone: timeZone,
    periods,
    availability,
    unavailableRanges,
    fixedBlocks,
    preferences,
    bufferMinutes,
  });
  const availableMinutes = Math.round(
    initialFree.reduce((total, interval) => total + (interval.end - interval.start), 0) / 60000,
  );

  let free = initialFree.map((interval) => ({ ...interval }));
  const blocks = [];
  let lastStudyEnd = null;
  const unscheduledTasks = [];
  const sortedTasks = sortTasksByUrgency(tasks, date, timeZone);
  const dayStartMs = zonedDateTimeToUtc(date, '00:00', timeZone).getTime();
  const dayEndMs = dayStartMs + 24 * 60 * 60000;

  for (const task of sortedTasks) {
    const requiredMinutes = Number(task.remainingMinutes ?? task.estimatedMinutes ?? 0);
    if (!Number.isFinite(requiredMinutes) || requiredMinutes <= 0) {
      unscheduledTasks.push({
        id: task.id,
        title: task.title,
        priority: task.priority,
        remainingMinutes: 0,
        reason: 'NO_REMAINING_DURATION',
        message: 'This task has no remaining duration. Confirm how much time it still needs.',
      });
      continue;
    }

    let deadlineMs = null;
    if (task.deadline) {
      deadlineMs = toMs(task.deadline);
      if (deadlineMs <= dayStartMs) {
        unscheduledTasks.push({
          id: task.id,
          title: task.title,
          priority: task.priority,
          remainingMinutes: requiredMinutes,
          reason: 'OVERDUE_DEADLINE',
          message: 'The deadline has already passed. Update the deadline or confirm how you want to proceed.',
        });
        continue;
      }
      if (deadlineMs > dayEndMs) deadlineMs = null;
    }

    let trialFree = free.map((interval) => ({ ...interval }));
    const trialBlocks = [];
    let trialLastStudyEnd = lastStudyEnd;
    let remaining = requiredMinutes;
    let failureReason = null;

    while (remaining > 0) {
      const chunk = allowSplitTasks ? Math.min(remaining, focusMinutes) : remaining;
      const placement = findSlot({
        free: trialFree,
        lastStudyEnd: trialLastStudyEnd,
        breakMinutes,
        chunkMinutes: chunk,
        deadlineMs,
      });
      if (!placement) {
        failureReason = deadlineMs ? 'DEADLINE_CONFLICT' : 'NOT_ENOUGH_TIME';
        break;
      }
      if (placement.breakBlock) trialBlocks.push(placement.breakBlock);
      trialBlocks.push({
        taskId: task.id,
        title: task.title,
        type: 'STUDY',
        startTime: new Date(placement.start),
        endTime: new Date(placement.end),
        durationMinutes: chunk,
      });
      trialFree = subtractInterval(trialFree, placement.start, placement.end);
      if (placement.breakBlock) {
        trialFree = subtractInterval(
          trialFree,
          placement.breakBlock.startTime.getTime(),
          placement.breakBlock.endTime.getTime(),
        );
      }
      trialLastStudyEnd = placement.end;
      remaining -= chunk;
    }

    if (failureReason) {
      unscheduledTasks.push({
        id: task.id,
        title: task.title,
        priority: task.priority,
        remainingMinutes: requiredMinutes,
        reason: failureReason,
        message: failureReason === 'DEADLINE_CONFLICT'
          ? 'There is not enough time before its deadline to fit this task.'
          : 'There is not enough available time for this task on this day.',
      });
      continue;
    }

    free = trialFree;
    blocks.push(...trialBlocks);
    lastStudyEnd = trialLastStudyEnd;
  }

  blocks.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
  const totalStudyMinutes = blocks
    .filter((block) => block.type === 'STUDY')
    .reduce((total, block) => total + block.durationMinutes, 0);
  const totalBreakMinutes = blocks
    .filter((block) => block.type === 'BREAK')
    .reduce((total, block) => total + block.durationMinutes, 0);

  const warnings = [];
  if (unscheduledTasks.length > 0) {
    warnings.push(
      "There isn't enough available time for every task on this day. We can make room for the most important ones and carry the rest forward.",
    );
  }
  if (unscheduledTasks.some((task) => task.reason === 'OVERDUE_DEADLINE')) {
    warnings.push('Some tasks have deadlines that have already passed. Update them or decide how to proceed.');
  }

  return {
    date,
    timezone: timeZone,
    availableMinutes,
    totalStudyMinutes,
    totalBreakMinutes,
    blocks,
    unscheduledTasks,
    warnings,
  };
}

function findContiguousSlot(free, durationMinutes, deadlineMs = null) {
  const durationMs = durationMinutes * 60000;
  for (const interval of free) {
    const start = interval.start;
    const end = start + durationMs;
    if (end > interval.end) continue;
    if (deadlineMs && end > deadlineMs) return null;
    return { start, end };
  }
  return null;
}

function isEligibleToDisplace(block, urgentTask, currentDate, timezone) {
  if (!block.taskId || block.locked || block.status !== 'PENDING') return false;
  if (block.taskStatus && block.taskStatus !== 'PENDING') return false;
  const blockWeight = PRIORITY_WEIGHT[block.priority] ?? PRIORITY_WEIGHT.MEDIUM;
  const taskWeight = PRIORITY_WEIGHT[urgentTask.priority] ?? PRIORITY_WEIGHT.MEDIUM;
  if (blockWeight >= taskWeight) return false;
  if (block.deadline) {
    const endOfCurrentDate = zonedDateTimeToUtc(
      addDays(currentDate, 1),
      '00:00',
      timezone,
    ).getTime();
    if (toMs(block.deadline) <= endOfCurrentDate) return false;
  }
  return true;
}

function ensureReasonableDateOrder(fromDate, planningHorizonDays, urgent) {
  const all = [];
  for (let offset = 1; offset <= planningHorizonDays; offset += 1) {
    all.push(addDays(fromDate, offset));
  }
  if (urgent) return all;
  const preferred = [2, 3, 1]
    .filter((offset) => offset <= planningHorizonDays)
    .map((offset) => addDays(fromDate, offset));
  const rest = all.filter((date) => !preferred.includes(date));
  return [...preferred, ...rest];
}

export function buildReschedulePlan({
  fromDate,
  tasks = [],
  dayContexts = [],
  preferences = {},
}) {
  const planningHorizonDays = clamp(Number(preferences.planningHorizonDays ?? 7), 1, 30);
  const contextByDate = new Map(dayContexts.map((context) => [context.date, {
    ...context,
    timezone: context.timezone || preferences.timezone || 'UTC',
  }]));
  const reservedByDate = new Map();
  const ignoredFixedIds = new Set();
  const proposals = [];
  const displacedProposals = [];
  const conflicts = [];

  const freeForDate = (date) => {
    const context = contextByDate.get(date);
    if (!context) return [];
    const ignored = ignoredFixedIds;
    const fixedBlocks = [
      ...(context.fixedBlocks ?? []).filter((block) => !ignored.has(block.id)),
      ...(reservedByDate.get(date) ?? []),
    ];
    return buildFreeIntervals({
      date,
      timezone: context.timezone,
      periods: context.periods,
      unavailableRanges: context.unavailableRanges,
      fixedBlocks,
      preferences,
      bufferMinutes: 0,
    });
  };

  const reserve = (date, start, end) => {
    const list = reservedByDate.get(date) ?? [];
    list.push({ startTime: new Date(start), endTime: new Date(end) });
    reservedByDate.set(date, list);
  };

  const tryPlaceOnDate = (date, durationMinutes, deadlineMs, allowDisplacementFor) => {
    const context = contextByDate.get(date);
    if (!context) return null;
    const free = freeForDate(date);
    let slot = findContiguousSlot(free, durationMinutes, deadlineMs);
    if (slot) return { slot, ignored: [] };
    if (!allowDisplacementFor) return null;

    const eligible = (context.fixedBlocks ?? [])
      .filter((block) => isEligibleToDisplace(block, allowDisplacementFor, date, context.timezone))
      .sort((a, b) => (
        (PRIORITY_WEIGHT[a.priority] ?? 2) - (PRIORITY_WEIGHT[b.priority] ?? 2)
        || toMs(b.deadline ?? Infinity) - toMs(a.deadline ?? Infinity)
      ));
    if (!eligible.length) return null;

    for (const block of eligible) ignoredFixedIds.add(block.id);
    slot = findContiguousSlot(freeForDate(date), durationMinutes, deadlineMs);
    if (!slot) {
      for (const block of eligible) ignoredFixedIds.delete(block.id);
      return null;
    }
    return { slot, ignored: eligible };
  };

  const placeDisplacedBlocks = (blocks, currentDate, currentTimezone) => {
    const placed = [];
    for (const block of blocks) {
      const duration = Number(block.remainingMinutes ?? block.estimatedMinutes ?? 0);
      if (!duration || duration <= 0) return null;
      const deadlineMs = block.deadline ? toMs(block.deadline) : null;
      let placedSlot = null;
      for (let offset = 1; offset <= planningHorizonDays; offset += 1) {
        const date = addDays(currentDate, offset);
        const context = contextByDate.get(date);
        if (!context) continue;
        const slot = findContiguousSlot(freeForDate(date), duration, deadlineMs);
        if (slot) {
          placedSlot = { date, slot, context };
          break;
        }
      }
      if (!placedSlot) return null;
      placed.push({
        taskId: block.taskId,
        title: block.title,
        priority: block.priority,
        sourceBlockId: block.id,
        fromDate: currentDate,
        originalDate: currentDate,
        proposedDate: placedSlot.date,
        startTime: new Date(placedSlot.slot.start).toISOString(),
        endTime: new Date(placedSlot.slot.end).toISOString(),
        startTimeLocal: formatTimeInTimeZone(new Date(placedSlot.slot.start), placedSlot.context.timezone),
        endTimeLocal: formatTimeInTimeZone(new Date(placedSlot.slot.end), placedSlot.context.timezone),
        durationMinutes: duration,
        timezone: placedSlot.context.timezone,
        requiresReview: true,
        displacedByTaskId: null,
        reason: 'Flexible lower-priority work moved to make room.',
        _reservation: { date: placedSlot.date, slot: placedSlot.slot },
      });
    }
    for (const item of placed) reserve(item._reservation.date, item._reservation.slot.start, item._reservation.slot.end);
    return placed.map(({ _reservation, ...item }) => item);
  };

  const sortedTasks = sortTasksByUrgency(tasks, fromDate, preferences.timezone || 'UTC');
  for (const task of sortedTasks) {
    const duration = Number(task.remainingMinutes ?? task.estimatedMinutes ?? 0);
    if (!duration || duration <= 0) {
      conflicts.push({
        taskId: task.id,
        title: task.title,
        reason: 'NO_REMAINING_DURATION',
        message: 'The task has no remaining duration. Confirm how much work is left first.',
      });
      continue;
    }
    const deadlineMs = task.deadline ? toMs(task.deadline) : null;
    const taskWeight = PRIORITY_WEIGHT[task.priority] ?? PRIORITY_WEIGHT.MEDIUM;
    const deadlineSoon = deadlineMs !== null
      && deadlineMs <= zonedDateTimeToUtc(addDays(fromDate, 3), '00:00', preferences.timezone || 'UTC').getTime();
    const urgent = task.priority === 'URGENT' || (task.priority === 'HIGH' && deadlineSoon);
    const candidateDates = ensureReasonableDateOrder(fromDate, planningHorizonDays, urgent);

    let placed = null;
    for (const date of candidateDates) {
      if (deadlineMs && zonedDateTimeToUtc(date, '00:00', preferences.timezone || 'UTC').getTime() > deadlineMs) {
        continue;
      }
      const context = contextByDate.get(date);
      if (!context) continue;
      const offset = Math.round(
        (zonedDateTimeToUtc(date, '00:00', context.timezone).getTime()
          - zonedDateTimeToUtc(fromDate, '00:00', context.timezone).getTime()) / 86400000,
      );
      const allowDisplacement = urgent && offset === 1 ? task : null;
      const attempt = tryPlaceOnDate(date, duration, deadlineMs, allowDisplacement);
      if (!attempt) continue;

      let displaced = [];
      if (attempt.ignored.length) {
        displaced = placeDisplacedBlocks(attempt.ignored, date, context.timezone);
        if (!displaced) {
          for (const block of attempt.ignored) ignoredFixedIds.delete(block.id);
          continue;
        }
        displaced = displaced.map((item) => ({ ...item, displacedByTaskId: task.id }));
      }

      reserve(date, attempt.slot.start, attempt.slot.end);
      placed = {
        taskId: task.id,
        title: task.title,
        priority: task.priority,
        fromDate,
        proposedDate: date,
        startTime: new Date(attempt.slot.start).toISOString(),
        endTime: new Date(attempt.slot.end).toISOString(),
        startTimeLocal: formatTimeInTimeZone(new Date(attempt.slot.start), context.timezone),
        endTimeLocal: formatTimeInTimeZone(new Date(attempt.slot.end), context.timezone),
        durationMinutes: duration,
        timezone: context.timezone,
        requiresReview: true,
        reason: 'A suitable slot was found that keeps the plan realistic.',
      };
      displacedProposals.push(...displaced);
      break;
    }

    if (placed) proposals.push(placed);
    else {
      conflicts.push({
        taskId: task.id,
        title: task.title,
        reason: deadlineMs && deadlineMs < zonedDateTimeToUtc(addDays(fromDate, 2), '00:00', preferences.timezone || 'UTC').getTime()
          ? 'DEADLINE_TOO_SOON'
          : 'NO_AVAILABLE_SLOT',
        message: deadlineMs && deadlineMs < zonedDateTimeToUtc(addDays(fromDate, 2), '00:00', preferences.timezone || 'UTC').getTime()
          ? 'The deadline is too close to find a valid slot without violating it.'
          : 'No valid slot was found within the planning horizon. The task stays on your list.',
      });
    }
  }

  return {
    proposals,
    displacedProposals,
    conflicts,
    message: conflicts.length
      ? 'Some tasks could not find a valid slot. Review the conflicts before changing the plan.'
      : 'Review these proposed changes before applying the reschedule.',
  };
}

export function describePlan(plan) {
  if (!plan) return '';
  const parts = [];
  if (plan.totalStudyMinutes > 0) {
    parts.push(`Your plan has ${plan.totalStudyMinutes} minutes of focused study and ${plan.totalBreakMinutes} minutes of breaks.`);
  } else {
    parts.push('There are no study blocks in this plan yet.');
  }
  if (plan.unscheduledTasks?.length) {
    const count = plan.unscheduledTasks.length;
    parts.push(`${count} task${count === 1 ? ' needs' : 's need'} a suitable time.`);
  } else if (plan.totalStudyMinutes > 0) {
    parts.push('Everything selected fits into the available time.');
  }
  return parts.join(' ');
}

export function formatLocalDateTime(date, timeZone = 'UTC') {
  return `${formatDateInTimeZone(date, timeZone)} ${formatTimeInTimeZone(date, timeZone)}`;
}
