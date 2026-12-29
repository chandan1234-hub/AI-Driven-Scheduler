function asTime(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') return new Date(value).getTime();
  return Number.NaN;
}

function matchesCondition(actual, condition) {
  if (condition === null || condition === undefined) return actual === condition;
  if (condition instanceof Date) return asTime(actual) === condition.getTime();
  if (typeof condition !== 'object') return actual === condition;
  if (Array.isArray(condition)) return condition.includes(actual);
  if ('in' in condition) {
    if (!Array.isArray(condition.in) || !condition.in.includes(actual)) return false;
  }
  if ('notIn' in condition) {
    if (Array.isArray(condition.notIn) && condition.notIn.includes(actual)) return false;
  }
  if ('not' in condition) {
    if (condition.not instanceof Date) {
      if (asTime(actual) === asTime(condition.not)) return false;
    } else if (actual === condition.not) {
      return false;
    }
  }
  if ('equals' in condition) {
    const equal = condition.equals instanceof Date
      ? asTime(actual) === asTime(condition.equals)
      : actual === condition.equals;
    if (!equal) return false;
  }
  if ('gte' in condition && !(asTime(actual) >= asTime(condition.gte))) return false;
  if ('gt' in condition && !(asTime(actual) > asTime(condition.gt))) return false;
  if ('lte' in condition && !(asTime(actual) <= asTime(condition.lte))) return false;
  if ('lt' in condition && !(asTime(actual) < asTime(condition.lt))) return false;
  return true;
}

function matchesWhere(record, where = {}) {
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    return matchesCondition(record[key], condition);
  });
}

export function createMemoryDatabase() {
  const state = {
    tasks: [],
    availability: [],
    schedules: [],
    sessions: [],
    preferences: [],
    histories: [],
    counters: { task: 0, schedule: 0, session: 0, availability: 0, preference: 0, history: 0 },
  };

  function attachTask(task) {
    return task ? { ...task } : null;
  }

  function attachSession(session, include) {
    if (!session) return null;
    const result = { ...session };
    if (include?.task) {
      result.task = attachTask(state.tasks.find((task) => task.id === session.taskId) ?? null);
    }
    if (include?.schedule) {
      const schedule = state.schedules.find((item) => item.id === session.scheduleId) ?? null;
      result.schedule = attachSchedule(schedule, include.schedule.include);
    }
    return result;
  }

  function attachSchedule(schedule, include) {
    if (!schedule) return null;
    const result = { ...schedule };
    if (include?.availability) {
      result.availability = state.availability.find((item) => item.id === schedule.availabilityId) ?? null;
    }
    if (include?.sessions) {
      let sessions = state.sessions.filter((session) => session.scheduleId === schedule.id);
      if (include.sessions === true || include.sessions?.include || include.sessions?.orderBy) {
        const orderBy = include.sessions === true ? null : include.sessions.orderBy;
        if (orderBy?.startTime) {
          sessions = [...sessions].sort((a, b) => asTime(a.startTime) - asTime(b.startTime));
        }
      }
      result.sessions = sessions.map((session) => attachSession(
        session,
        include.sessions === true ? null : include.sessions?.include,
      ));
    }
    return result;
  }

  const database = {
    task: {
      createManyAndReturn: async ({ data }) => {
        const created = data.map((task) => {
          state.counters.task += 1;
          const record = {
            id: `task-${state.counters.task}`,
            description: null,
            remainingMinutes: task.estimatedMinutes ?? 0,
            actualMinutes: 0,
            category: null,
            priority: 'MEDIUM',
            difficulty: 'MEDIUM',
            deadline: null,
            status: 'PENDING',
            completedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...task,
          };
          state.tasks.push(record);
          return { ...record };
        });
        return created;
      },
      findMany: async ({ where } = {}) => (
        state.tasks.filter((task) => matchesWhere(task, where)).map((task) => ({ ...task }))
      ),
      findUnique: async ({ where }) => {
        const task = state.tasks.find((item) => item.id === where.id) ?? null;
        return task ? { ...task } : null;
      },
      update: async ({ where, data }) => {
        const task = state.tasks.find((item) => item.id === where.id);
        if (!task) throw new Error('Task not found');
        Object.assign(task, data, { updatedAt: new Date() });
        return { ...task };
      },
      delete: async ({ where }) => {
        const index = state.tasks.findIndex((item) => item.id === where.id);
        if (index === -1) throw new Error('Task not found');
        const [removed] = state.tasks.splice(index, 1);
        state.histories = state.histories.filter((history) => history.taskId !== removed.id);
        for (const session of state.sessions) {
          if (session.taskId === removed.id) session.taskId = null;
        }
        return { ...removed };
      },
    },
    taskHistory: {
      create: async ({ data }) => {
        state.counters.history += 1;
        const record = {
          id: `history-${state.counters.history}`,
          changedAt: new Date(),
          ...data,
        };
        state.histories.push(record);
        return { ...record };
      },
    },
    userPreference: {
      findFirst: async ({ orderBy } = {}) => {
        if (!state.preferences.length) return null;
        const sortBy = orderBy?.createdAt ?? orderBy?.updatedAt;
        const sorted = [...state.preferences].sort((a, b) => asTime(a.createdAt) - asTime(b.createdAt));
        const preference = sortBy === 'desc' ? sorted[sorted.length - 1] : sorted[0];
        return { ...preference };
      },
      create: async ({ data }) => {
        state.counters.preference += 1;
        const record = {
          id: `preference-${state.counters.preference}`,
          timezone: 'UTC',
          focusMinutes: 45,
          breakMinutes: 10,
          allowSplitTasks: true,
          preferredStartTime: null,
          preferredEndTime: null,
          planningHorizonDays: 7,
          weeklyAvailability: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        state.preferences.push(record);
        return { ...record };
      },
      update: async ({ where, data }) => {
        const preference = state.preferences.find((item) => item.id === where.id);
        if (!preference) throw new Error('UserPreference not found');
        Object.assign(preference, data, { updatedAt: new Date() });
        return { ...preference };
      },
    },
    availability: {
      upsert: async ({ where, create, update }) => {
        const existing = state.availability.find(
          (item) => item.availableDate.getTime() === where.availableDate.getTime(),
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return { ...existing };
        }
        state.counters.availability += 1;
        const record = {
          id: `availability-${state.counters.availability}`,
          timezone: 'UTC',
          weekdayKey: null,
          unavailableRanges: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        state.availability.push(record);
        return { ...record };
      },
      findUnique: async ({ where }) => {
        let row = null;
        if (where.id) row = state.availability.find((item) => item.id === where.id) ?? null;
        else if (where.availableDate) {
          row = state.availability.find(
            (item) => item.availableDate.getTime() === where.availableDate.getTime(),
          ) ?? null;
        }
        return row ? { ...row } : null;
      },
    },
    schedule: {
      create: async ({ data, include } = {}) => {
        state.counters.schedule += 1;
        const record = {
          id: `schedule-${state.counters.schedule}`,
          availabilityId: null,
          status: 'ACTIVE',
          totalStudyMinutes: 0,
          totalBreakMinutes: 0,
          warnings: [],
          unscheduledTasks: [],
          createdAt: new Date(),
          ...data,
        };
        state.schedules.push(record);
        return attachSchedule(record, include);
      },
      findFirst: async ({ where, orderBy, include } = {}) => {
        let matching = state.schedules.filter((item) => matchesWhere(item, where));
        if (orderBy?.createdAt === 'desc') {
          matching = matching.sort((a, b) => asTime(b.createdAt) - asTime(a.createdAt));
        }
        const schedule = matching[0] ?? null;
        return attachSchedule(schedule, include);
      },
      findUnique: async ({ where, include }) => {
        const schedule = state.schedules.find((item) => item.id === where.id) ?? null;
        return attachSchedule(schedule, include);
      },
      update: async ({ where, data }) => {
        const schedule = state.schedules.find((item) => item.id === where.id);
        if (!schedule) throw new Error('Schedule not found');
        Object.assign(schedule, data);
        return { ...schedule };
      },
    },
    studySession: {
      create: async ({ data }) => {
        state.counters.session += 1;
        const record = {
          id: `session-${state.counters.session}`,
          status: 'PENDING',
          locked: false,
          timerStartedAt: null,
          timerPausedAt: null,
          accumulatedSeconds: 0,
          createdAt: new Date(),
          ...data,
        };
        state.sessions.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }) => {
        const session = state.sessions.find((item) => item.id === where.id) ?? null;
        return attachSession(session, include);
      },
      findFirst: async ({ where, orderBy, include } = {}) => {
        let matching = state.sessions.filter((item) => matchesWhere(item, where));
        if (orderBy?.startTime === 'asc') {
          matching = matching.sort((a, b) => asTime(a.startTime) - asTime(b.startTime));
        }
        return attachSession(matching[0] ?? null, include);
      },
      findMany: async ({ where } = {}) => (
        state.sessions
          .filter((session) => matchesWhere(session, where))
          .map((session) => ({ ...session }))
      ),
      update: async ({ where, data }) => {
        const session = state.sessions.find((item) => item.id === where.id);
        if (!session) throw new Error('Study session not found');
        Object.assign(session, data);
        return { ...session };
      },
      updateMany: async ({ where, data }) => {
        const matching = state.sessions.filter((session) => matchesWhere(session, where));
        matching.forEach((session) => Object.assign(session, data));
        return { count: matching.length };
      },
      deleteMany: async ({ where }) => {
        const before = state.sessions.length;
        state.sessions = state.sessions.filter((session) => !matchesWhere(session, where));
        return { count: before - state.sessions.length };
      },
    },
    $transaction: async (operation) => operation(database),
  };

  return { database, state };
}
