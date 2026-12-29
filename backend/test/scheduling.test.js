import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDayPlan,
  buildFreeIntervals,
  buildReschedulePlan,
} from '../src/scheduling/engine.js';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  normalizeDeadline,
  zonedDateTimeToUtc,
} from '../src/lib/time.js';

function minutes(value) {
  return value.getTime();
}

test('timezone helpers interpret deadlines in the configured timezone', () => {
  const defaultDeadline = normalizeDeadline('2026-12-28', undefined, 'Asia/Kolkata');
  assert.equal(defaultDeadline.toISOString(), '2026-12-28T18:29:00.000Z');

  const explicitDeadline = normalizeDeadline('2026-12-28', '17:00', 'Asia/Kolkata');
  assert.equal(explicitDeadline.toISOString(), '2026-12-28T11:30:00.000Z');
  assert.equal(formatDateInTimeZone(explicitDeadline, 'Asia/Kolkata'), '2026-12-28');
  assert.equal(formatTimeInTimeZone(explicitDeadline, 'Asia/Kolkata'), '17:00');

  const newYorkSummer = zonedDateTimeToUtc('2026-07-01', '09:00', 'America/New_York');
  assert.equal(newYorkSummer.toISOString(), '2026-07-01T13:00:00.000Z');
});

test('buildDayPlan splits long tasks with breaks and respects unavailable periods', () => {
  const plan = buildDayPlan({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [{ startTime: '09:00', endTime: '12:00' }],
    preferences: { focusMinutes: 45, breakMinutes: 10, allowSplitTasks: true },
    tasks: [{
      id: 'task-1',
      title: 'Long revision',
      estimatedMinutes: 60,
      remainingMinutes: 60,
      priority: 'HIGH',
      createdAt: new Date('2026-12-29T08:00:00Z'),
    }],
  });

  assert.deepEqual(
    plan.blocks.map((block) => ({
      type: block.type,
      start: formatTimeInTimeZone(block.startTime, 'UTC'),
      end: formatTimeInTimeZone(block.endTime, 'UTC'),
    })),
    [
      { type: 'STUDY', start: '09:00', end: '09:45' },
      { type: 'BREAK', start: '09:45', end: '09:55' },
      { type: 'STUDY', start: '09:55', end: '10:10' },
    ],
  );
  assert.equal(plan.totalStudyMinutes, 60);
  assert.equal(plan.totalBreakMinutes, 10);
  assert.equal(plan.unscheduledTasks.length, 0);

  const withUnavailable = buildDayPlan({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [{ startTime: '09:00', endTime: '11:00' }],
    unavailableRanges: [{ startTime: '09:30', endTime: '09:45' }],
    preferences: { focusMinutes: 45, breakMinutes: 10, allowSplitTasks: true },
    tasks: [{
      id: 'task-2',
      title: 'Physics',
      remainingMinutes: 30,
      priority: 'MEDIUM',
      createdAt: new Date('2026-12-29T08:00:00Z'),
    }],
  });
  assert.equal(withUnavailable.blocks.length, 1);
  const unavailableStart = minutes(new Date('2026-12-29T09:30:00Z'));
  const unavailableEnd = minutes(new Date('2026-12-29T09:45:00Z'));
  const studyStart = minutes(withUnavailable.blocks[0].startTime);
  const studyEnd = minutes(withUnavailable.blocks[0].endTime);
  assert.ok(studyStart >= minutes(new Date('2026-12-29T09:00:00Z')));
  assert.ok(studyEnd <= minutes(new Date('2026-12-29T11:00:00Z')));
  assert.ok(studyEnd <= unavailableStart || studyStart >= unavailableEnd);
});

test('buildDayPlan orders by priority and deadline, respects fixed blocks, and reports conflicts', () => {
  const plan = buildDayPlan({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [{ startTime: '09:00', endTime: '11:00' }],
    preferences: { focusMinutes: 45, breakMinutes: 0, allowSplitTasks: false },
    fixedBlocks: [{
      id: 'fixed',
      title: 'Existing commitment',
      startTime: new Date('2026-12-29T09:00:00Z'),
      endTime: new Date('2026-12-29T09:30:00Z'),
      status: 'PENDING',
    }],
    tasks: [
      {
        id: 'low',
        title: 'Low priority reading',
        remainingMinutes: 30,
        priority: 'LOW',
        createdAt: new Date('2026-12-29T08:00:00Z'),
      },
      {
        id: 'due',
        title: 'Deadline task',
        remainingMinutes: 30,
        priority: 'HIGH',
        deadline: new Date('2026-12-29T10:00:00Z'),
        createdAt: new Date('2026-12-29T08:01:00Z'),
      },
      {
        id: 'overdue',
        title: 'Overdue task',
        remainingMinutes: 30,
        priority: 'URGENT',
        deadline: new Date('2026-12-28T10:00:00Z'),
        createdAt: new Date('2026-12-29T08:02:00Z'),
      },
    ],
  });

  const studyBlocks = plan.blocks.filter((block) => block.type === 'STUDY');
  assert.deepEqual(studyBlocks.map((block) => block.taskId), ['due', 'low']);
  assert.equal(studyBlocks[0].title, 'Deadline task');
  assert.ok(minutes(studyBlocks[0].startTime) >= minutes(new Date('2026-12-29T09:30:00Z')));
  assert.ok(minutes(studyBlocks[0].endTime) <= minutes(new Date('2026-12-29T10:00:00Z')));
  for (let index = 1; index < plan.blocks.length; index += 1) {
    assert.ok(minutes(plan.blocks[index].startTime) >= minutes(plan.blocks[index - 1].endTime));
  }
  assert.equal(plan.unscheduledTasks.length, 1);
  assert.equal(plan.unscheduledTasks[0].id, 'overdue');
  assert.equal(plan.unscheduledTasks[0].reason, 'OVERDUE_DEADLINE');
  assert.ok(plan.warnings.length > 0);
});

test('buildDayPlan flags deadline conflicts and merges adjacent availability ranges', () => {
  const deadlineConflict = buildDayPlan({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [{ startTime: '09:00', endTime: '11:00' }],
    preferences: { focusMinutes: 45, breakMinutes: 0, allowSplitTasks: false },
    tasks: [{
      id: 'tight',
      title: 'Tight deadline',
      remainingMinutes: 30,
      priority: 'URGENT',
      deadline: new Date('2026-12-29T09:20:00Z'),
    }],
  });
  assert.equal(deadlineConflict.blocks.length, 0);
  assert.equal(deadlineConflict.unscheduledTasks[0].reason, 'DEADLINE_CONFLICT');

  const free = buildFreeIntervals({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [
      { startTime: '09:00', endTime: '10:00' },
      { startTime: '10:00', endTime: '11:00' },
    ],
    preferences: {},
  });
  assert.equal(free.length, 1);
  assert.equal(Math.round((free[0].end - free[0].start) / 60000), 120);

  const mergedPlan = buildDayPlan({
    date: '2026-12-29',
    timezone: 'UTC',
    periods: [
      { startTime: '09:00', endTime: '10:00' },
      { startTime: '10:00', endTime: '11:00' },
    ],
    preferences: { focusMinutes: 45, breakMinutes: 0, allowSplitTasks: false },
    tasks: [{
      id: 'two-hours',
      title: 'Two hour task',
      remainingMinutes: 120,
      priority: 'HIGH',
    }],
  });
  assert.equal(mergedPlan.blocks.length, 1);
  assert.equal(mergedPlan.totalStudyMinutes, 120);
});

test('buildReschedulePlan avoids forcing non-urgent work into tomorrow', () => {
  const contexts = ['2026-12-30', '2026-12-31', '2027-01-01'].map((date) => ({
    date,
    timezone: 'UTC',
    periods: [{ startTime: '09:00', endTime: '12:00' }],
    unavailableRanges: [],
    fixedBlocks: [],
  }));
  const plan = buildReschedulePlan({
    fromDate: '2026-12-29',
    tasks: [{
      id: 'flexible',
      title: 'Flexible reading',
      remainingMinutes: 45,
      priority: 'LOW',
    }],
    dayContexts: contexts,
    preferences: { timezone: 'UTC', planningHorizonDays: 3 },
  });
  assert.equal(plan.proposals.length, 1);
  assert.equal(plan.proposals[0].proposedDate, '2026-12-31');
  assert.equal(plan.proposals[0].requiresReview, true);
  assert.equal(plan.conflicts.length, 0);
});

test('buildReschedulePlan lets urgent work displace flexible work into a future day', () => {
  const tomorrow = '2026-12-30';
  const nextDay = '2026-12-31';
  const plan = buildReschedulePlan({
    fromDate: '2026-12-29',
    tasks: [{
      id: 'urgent',
      title: 'Urgent assignment',
      remainingMinutes: 60,
      priority: 'URGENT',
      deadline: new Date('2026-12-31T18:00:00Z'),
    }],
    dayContexts: [
      {
        date: tomorrow,
        timezone: 'UTC',
        periods: [{ startTime: '09:00', endTime: '10:00' }],
        unavailableRanges: [],
        fixedBlocks: [{
          id: 'flex-block',
          taskId: 'flexible',
          title: 'Flexible reading',
          type: 'STUDY',
          priority: 'LOW',
          deadline: new Date('2027-01-10T18:00:00Z'),
          estimatedMinutes: 60,
          remainingMinutes: 60,
          locked: false,
          status: 'PENDING',
          taskStatus: 'PENDING',
          startTime: new Date('2026-12-30T09:00:00Z'),
          endTime: new Date('2026-12-30T10:00:00Z'),
        }],
      },
      {
        date: nextDay,
        timezone: 'UTC',
        periods: [{ startTime: '09:00', endTime: '10:00' }],
        unavailableRanges: [],
        fixedBlocks: [],
      },
    ],
    preferences: { timezone: 'UTC', planningHorizonDays: 2 },
  });

  assert.equal(plan.proposals.length, 1);
  assert.equal(plan.proposals[0].taskId, 'urgent');
  assert.equal(plan.proposals[0].proposedDate, tomorrow);
  assert.equal(plan.proposals[0].startTimeLocal, '09:00');
  assert.equal(plan.displacedProposals.length, 1);
  assert.equal(plan.displacedProposals[0].taskId, 'flexible');
  assert.equal(plan.displacedProposals[0].sourceBlockId, 'flex-block');
  assert.equal(plan.displacedProposals[0].displacedByTaskId, 'urgent');
  assert.equal(plan.displacedProposals[0].proposedDate, nextDay);
});

test('buildReschedulePlan never displaces locked work and reports conflicts', () => {
  const plan = buildReschedulePlan({
    fromDate: '2026-12-29',
    tasks: [{
      id: 'urgent',
      title: 'Urgent assignment',
      remainingMinutes: 60,
      priority: 'URGENT',
      deadline: new Date('2026-12-31T18:00:00Z'),
    }],
    dayContexts: [{
      date: '2026-12-30',
      timezone: 'UTC',
      periods: [{ startTime: '09:00', endTime: '10:00' }],
      unavailableRanges: [],
      fixedBlocks: [{
        id: 'locked-block',
        taskId: 'locked-task',
        title: 'Locked reading',
        type: 'STUDY',
        priority: 'LOW',
        deadline: new Date('2027-01-10T18:00:00Z'),
        estimatedMinutes: 60,
        remainingMinutes: 60,
        locked: true,
        status: 'PENDING',
        taskStatus: 'PENDING',
        startTime: new Date('2026-12-30T09:00:00Z'),
        endTime: new Date('2026-12-30T10:00:00Z'),
      }],
    }],
    preferences: { timezone: 'UTC', planningHorizonDays: 1 },
  });

  assert.equal(plan.proposals.length, 0);
  assert.equal(plan.displacedProposals.length, 0);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].reason, 'NO_AVAILABLE_SLOT');
});
