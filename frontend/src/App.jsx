import { useEffect, useRef, useState } from 'react'
import { apiRequest } from './services/api.js'
import { Icon } from './components/Icon.jsx'
import { buildPreferencesPayload, deviceTimezone, localDate } from './lib/format.js'
import { Today } from './screens/Today.jsx'
import { Onboarding } from './screens/Onboarding.jsx'
import { AddTask } from './screens/AddTask.jsx'
import { ScheduleBuilder } from './screens/ScheduleBuilder.jsx'
import { Focus } from './screens/Focus.jsx'
import { Tasks } from './screens/Tasks.jsx'
import { TaskDetail } from './screens/TaskDetail.jsx'
import { Review } from './screens/Review.jsx'
import { Progress } from './screens/Progress.jsx'
import { Settings } from './screens/Settings.jsx'
import './App.css'

const ONBOARD_KEY = 'studyflow.onboarded.v1'
const BUFFER_KEY = 'studyflow.bufferDefault.v1'
const MOTION_KEY = 'studyflow.reduceMotion.v1'

function emptyPreferences() {
  return {
    timezone: 'UTC',
    focusMinutes: 45,
    breakMinutes: 10,
    allowSplitTasks: true,
    preferredStartTime: '',
    preferredEndTime: '',
    planningHorizonDays: 7,
  }
}

function emptyAvailabilityForm(breakMinutes = 10, includeBufferTime = false) {
  return {
    startTime: '09:00',
    endTime: '12:00',
    preferredBreakMinutes: String(breakMinutes ?? 10),
    unavailableRanges: [],
    includeBufferTime,
  }
}

function toMinutes(value) {
  if (!value || !String(value).includes(':')) return NaN
  const [hours, minutes] = String(value).split(':').map(Number)
  return hours * 60 + minutes
}

function availabilityToForm(data, previous = {}) {
  const preferredBreakMinutes = String(
    data?.preferredBreakMinutes ?? previous.preferredBreakMinutes ?? 10,
  )
  const includeBufferTime = Boolean(previous.includeBufferTime)
  if (!data || data.source === 'none') {
    return {
      startTime: '09:00',
      endTime: '12:00',
      preferredBreakMinutes,
      unavailableRanges: [],
      includeBufferTime,
    }
  }
  const periods = (data.periods?.length
    ? data.periods
    : [{ startTime: data.startTime, endTime: data.endTime }]
  ).filter((period) => period?.startTime && period?.endTime)

  const unavailableRanges = (data.unavailableRanges ?? [])
    .filter((range) => range?.startTime && range?.endTime)
    .map((range) => ({ startTime: range.startTime, endTime: range.endTime }))

  // Weekly availability with several ranges is returned as one outer window.
  // Preserve the gaps between those ranges as unavailable periods on the override form.
  if (periods.length > 1) {
    for (let index = 1; index < periods.length; index += 1) {
      const gapStart = periods[index - 1].endTime
      const gapEnd = periods[index].startTime
      if (toMinutes(gapEnd) > toMinutes(gapStart)) {
        unavailableRanges.push({ startTime: gapStart, endTime: gapEnd })
      }
    }
  }

  return {
    startTime: data.startTime ?? periods[0]?.startTime ?? '09:00',
    endTime: data.endTime ?? periods[periods.length - 1]?.endTime ?? '12:00',
    preferredBreakMinutes,
    unavailableRanges,
    includeBufferTime,
  }
}

function prefsToForm(data) {
  return {
    timezone: data.timezone ?? 'UTC',
    focusMinutes: data.focusMinutes ?? 45,
    breakMinutes: data.breakMinutes ?? 10,
    allowSplitTasks: data.allowSplitTasks !== false,
    preferredStartTime: data.preferredStartTime ?? '',
    preferredEndTime: data.preferredEndTime ?? '',
    planningHorizonDays: data.planningHorizonDays ?? 7,
  }
}

function readLocal(key, fallback = null) {
  try {
    const value = window.localStorage.getItem(key)
    return value === null ? fallback : value
  } catch {
    return fallback
  }
}

function writeLocal(key, value) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Local display preferences are optional; ignore storage failures.
  }
}

export default function App() {
  const [date, setDate] = useState(localDate)
  const [tasks, setTasks] = useState([])
  const [schedule, setSchedule] = useState(null)
  const [progress, setProgress] = useState(null)
  const [preferences, setPreferences] = useState(emptyPreferences)
  const [prefForm, setPrefForm] = useState(emptyPreferences)
  const [weeklySlots, setWeeklySlots] = useState([])
  const [availabilityForm, setAvailabilityForm] = useState(() => emptyAvailabilityForm())
  const [bufferDefault, setBufferDefault] = useState(() => readLocal(BUFFER_KEY, 'false') === 'true')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeTimer, setActiveTimer] = useState(null)
  const [timerElapsed, setTimerElapsed] = useState(0)
  const timerSyncedRef = useRef(0)
  const [stack, setStack] = useState([{ name: 'today' }])
  const [onboardingActive, setOnboardingActive] = useState(() => readLocal(ONBOARD_KEY) !== 'done')
  const [updatingTaskId, setUpdatingTaskId] = useState(null)
  const currentRoute = stack[stack.length - 1] ?? { name: 'today' }
  const routeKey = `${currentRoute.name}:${currentRoute.taskId ?? ''}`

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [routeKey, onboardingActive])

  function applyTimer(timer) {
    setActiveTimer(timer ?? null)
    setTimerElapsed(timer?.elapsedSeconds ?? 0)
    timerSyncedRef.current = Date.now()
  }

  useEffect(() => {
    const reduce = readLocal(MOTION_KEY, 'false') === 'true'
    document.documentElement.dataset.reduceMotion = reduce ? 'true' : 'false'
  }, [])

  useEffect(() => {
    let active = true
    async function loadPreferences() {
      try {
        const data = await apiRequest('/preferences')
        if (!active) return
        const timezone = !data.id && (!data.timezone || data.timezone === 'UTC')
          ? deviceTimezone()
          : (data.timezone || 'UTC')
        const normalized = { ...data, timezone }
        setPreferences(normalized)
        setPrefForm(prefsToForm(normalized))
        setWeeklySlots((data.weeklyAvailability ?? []).map((slot) => ({ ...slot })))
      } catch (requestError) {
        if (active) setError(requestError.message)
      }
    }
    loadPreferences()
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    async function loadDay() {
      try {
        const [taskData, scheduleData, progressData, availabilityData, timerData] = await Promise.all([
          apiRequest('/tasks'),
          apiRequest(`/schedules?date=${date}`),
          apiRequest(`/progress/daily?date=${date}`),
          apiRequest(`/availability?date=${date}`),
          apiRequest('/timer/active'),
        ])
        if (!active) return
        setTasks(taskData.tasks ?? [])
        setSchedule(scheduleData ?? null)
        setProgress(progressData ?? null)
        setAvailabilityForm(availabilityToForm(availabilityData, {
          preferredBreakMinutes: availabilityData.preferredBreakMinutes ?? 10,
          includeBufferTime: bufferDefault,
        }))
        applyTimer(timerData)
        setLoading(false)
      } catch (requestError) {
        if (active) {
          setError(requestError.message)
          setLoading(false)
        }
      }
    }
    loadDay()
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  useEffect(() => {
    if (activeTimer?.status !== 'RUNNING') return undefined
    const interval = window.setInterval(() => {
      const base = activeTimer.elapsedSeconds ?? 0
      const elapsed = base + Math.floor((Date.now() - timerSyncedRef.current) / 1000)
      setTimerElapsed(Math.max(0, elapsed))
    }, 1000)
    return () => window.clearInterval(interval)
  }, [activeTimer])

  async function refreshDay(targetDate = date) {
    try {
      const [taskData, scheduleData, progressData, timerData] = await Promise.all([
        apiRequest('/tasks'),
        apiRequest(`/schedules?date=${targetDate}`),
        apiRequest(`/progress/daily?date=${targetDate}`),
        apiRequest('/timer/active'),
      ])
      setTasks(taskData.tasks ?? [])
      setSchedule(scheduleData ?? null)
      setProgress(progressData ?? null)
      applyTimer(timerData)
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function loadAvailability(targetDate = date) {
    try {
      const data = await apiRequest(`/availability?date=${targetDate}`)
      setAvailabilityForm((current) => availabilityToForm(data, current))
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  function navigate(next) {
    setStack((current) => [...current, next])
  }

  function replaceScreen(next) {
    setStack((current) => [...current.slice(0, -1), next])
  }

  function goBack() {
    setStack((current) => (current.length > 1 ? current.slice(0, -1) : current))
  }

  function closeFlow() {
    setStack((current) => (current.length > 1 ? current.slice(0, -1) : [{ name: 'today' }]))
  }

  function goHome() {
    setStack([{ name: 'today' }])
  }

  function handleDateChange(nextDate) {
    if (!nextDate || nextDate === date) return
    setLoading(true)
    setError('')
    setStack([{ name: 'today' }])
    setDate(nextDate)
  }

  async function createTask(payload, taskId) {
    try {
      if (taskId) {
        const existing = tasks.find((task) => task.id === taskId)
        const body = { ...payload }
        if (existing && existing.remainingMinutes === existing.estimatedMinutes) {
          body.remainingMinutes = payload.estimatedMinutes
        }
        const data = await apiRequest(`/tasks/${taskId}`, { method: 'PATCH', body })
        await refreshDay()
        return data
      }
      const data = await apiRequest('/tasks', { method: 'POST', body: { tasks: [payload] } })
      await refreshDay()
      return data.tasks?.[0] ?? data
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function aiTaskInsights(payload) {
    try {
      return await apiRequest('/ai/task-understanding', { method: 'POST', body: payload })
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function toggleComplete(task) {
    setUpdatingTaskId(task.id)
    try {
      let data
      if (task.status === 'COMPLETED' || task.status === 'CANCELLED') {
        data = await apiRequest(`/tasks/${task.id}/status`, {
          method: 'PATCH',
          body: { status: 'PENDING' },
        })
      } else {
        data = await apiRequest(`/tasks/${task.id}/complete`, { method: 'POST', body: {} })
      }
      await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function completeTask(taskId) {
    try {
      const data = await apiRequest(`/tasks/${taskId}/complete`, { method: 'POST', body: {} })
      await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function setTaskStatus(task, status) {
    setUpdatingTaskId(task.id)
    try {
      const data = await apiRequest(`/tasks/${task.id}/status`, {
        method: 'PATCH',
        body: { status },
      })
      await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function deleteTask(taskId) {
    try {
      await apiRequest(`/tasks/${taskId}`, { method: 'DELETE' })
      await refreshDay()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function updateTaskRemaining(taskId, remainingMinutes) {
    try {
      const data = await apiRequest(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: { remainingMinutes },
      })
      await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function getTaskSessions(taskId) {
    try {
      const data = await apiRequest(`/tasks/${taskId}/sessions`)
      return data.sessions ?? []
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function startTask(taskId) {
    try {
      await apiRequest(`/tasks/${taskId}/sessions/start`, { method: 'POST', body: {} })
      await refreshDay()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function pauseTimer() {
    if (!activeTimer) return false
    try {
      await apiRequest(`/sessions/${activeTimer.id}/pause`, { method: 'POST', body: {} })
      await refreshDay()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function resumeTimer() {
    if (!activeTimer) return false
    try {
      await apiRequest(`/sessions/${activeTimer.id}/resume`, { method: 'POST', body: {} })
      await refreshDay()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function stopTimer(payload) {
    if (!activeTimer) return false
    try {
      await apiRequest(`/sessions/${activeTimer.id}/stop`, { method: 'POST', body: payload })
      await refreshDay()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    }
  }

  async function generatePlan({ taskIds, availability, planPrefs }) {
    try {
      const unavailableRanges = (availability.unavailableRanges ?? [])
        .filter((range) => range.startTime && range.endTime)
        .map((range) => ({ startTime: range.startTime, endTime: range.endTime }))
      const savedAvailability = await apiRequest('/availability', {
        method: 'POST',
        body: {
          availableDate: date,
          startTime: availability.startTime,
          endTime: availability.endTime,
          preferredBreakMinutes: Number(availability.preferredBreakMinutes) || 0,
          unavailableRanges,
          timezone: prefForm.timezone || preferences.timezone || 'UTC',
        },
      })
      const generated = await apiRequest('/schedules/generate', {
        method: 'POST',
        body: {
          availabilityId: savedAvailability.availabilityId,
          taskIds,
          preferences: {
            breakMinutes: Number(planPrefs.breakMinutes) || 0,
            focusMinutes: Number(planPrefs.focusMinutes) || 45,
            allowSplitTasks: Boolean(planPrefs.allowSplitTasks),
            includeBufferTime: Boolean(planPrefs.includeBufferTime),
          },
        },
      })
      if (generated) setSchedule(generated)
      await refreshDay()
      return generated
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function updateBlock(blockId, body) {
    try {
      const data = await apiRequest(`/schedule-blocks/${blockId}`, { method: 'PATCH', body })
      await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function explainSchedule(scheduleId) {
    try {
      return await apiRequest('/ai/schedule-explanation', { method: 'POST', body: { scheduleId } })
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function reschedule(taskIds, apply) {
    try {
      const data = await apiRequest(`/schedules/${date}/reschedule`, {
        method: 'POST',
        body: { taskIds, apply },
      })
      if (apply) await refreshDay()
      return data
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  async function savePreferences(nextPrefForm, nextWeeklySlots) {
    try {
      const payload = buildPreferencesPayload({
        ...nextPrefForm,
        weeklyAvailability: nextWeeklySlots,
      })
      const saved = await apiRequest('/preferences', { method: 'POST', body: payload })
      setPreferences(saved)
      setPrefForm(prefsToForm(saved))
      setWeeklySlots((saved.weeklyAvailability ?? []).map((slot) => ({ ...slot })))
      await loadAvailability(date)
      return saved
    } catch (requestError) {
      setError(requestError.message)
      return null
    }
  }

  function skipOnboarding() {
    writeLocal(ONBOARD_KEY, 'done')
    setOnboardingActive(false)
    goHome()
  }

  function finishOnboarding(result) {
    writeLocal(ONBOARD_KEY, 'done')
    setOnboardingActive(false)
    if (result?.openAddTask) setStack([{ name: 'today' }, { name: 'addTask' }])
    else setStack([{ name: 'today' }])
  }

  function openReviewFromFocus() {
    setStack([{ name: 'today' }, { name: 'review' }])
  }

  function handleBufferDefaultChange(value) {
    setBufferDefault(value)
    writeLocal(BUFFER_KEY, String(value))
    setAvailabilityForm((current) => ({ ...current, includeBufferTime: value }))
  }

  function renderScreen() {
    const screen = stack[stack.length - 1] ?? { name: 'today' }

    if (screen.name === 'addTask') {
      const editingTask = screen.taskId ? tasks.find((task) => task.id === screen.taskId) : null
      return (
        <AddTask
          key={screen.taskId ?? 'new-task'}
          task={editingTask}
          onSave={createTask}
          onSuggest={aiTaskInsights}
          onExit={closeFlow}
        />
      )
    }

    if (screen.name === 'schedule') {
      return (
        <ScheduleBuilder
          date={date}
          tasks={tasks}
          schedule={schedule}
          activeTimer={activeTimer}
          availabilityForm={availabilityForm}
          setAvailabilityForm={setAvailabilityForm}
          prefForm={prefForm}
          onGenerate={generatePlan}
          onUpdateBlock={updateBlock}
          onExplain={explainSchedule}
          onOpenFocus={(taskId) => navigate({ name: 'focus', taskId })}
          onAddTask={() => navigate({ name: 'addTask' })}
          onExit={closeFlow}
        />
      )
    }

    if (screen.name === 'tasks') {
      return (
        <Tasks
          tasks={tasks}
          loading={loading}
          activeTimer={activeTimer}
          updatingTaskId={updatingTaskId}
          onBack={goBack}
          onAddTask={() => navigate({ name: 'addTask' })}
          onOpenTask={(taskId) => navigate({ name: 'taskDetail', taskId })}
          onToggleComplete={toggleComplete}
        />
      )
    }

    if (screen.name === 'taskDetail') {
      const task = tasks.find((item) => item.id === screen.taskId)
      const previous = stack[stack.length - 2]
      return (
        <TaskDetail
          task={task}
          date={date}
          schedule={schedule}
          activeTimer={activeTimer}
          backLabel={previous?.name === 'today' ? 'Today' : 'My Tasks'}
          onBack={goBack}
          onEdit={(item) => navigate({ name: 'addTask', taskId: item.id })}
          onDelete={deleteTask}
          onStatus={setTaskStatus}
          onCompleteTask={completeTask}
          onStartFocus={(taskId) => navigate({ name: 'focus', taskId })}
          onLoadSessions={getTaskSessions}
        />
      )
    }

    if (screen.name === 'focus') {
      return (
        <Focus
          key={screen.taskId ?? 'focus'}
          taskId={screen.taskId}
          tasks={tasks}
          schedule={schedule}
          activeTimer={activeTimer}
          timerElapsed={timerElapsed}
          onStartTask={startTask}
          onPauseTimer={pauseTimer}
          onResumeTimer={resumeTimer}
          onStopTimer={stopTimer}
          onCompleteTask={completeTask}
          onSwitchFocus={(taskId) => replaceScreen({ name: 'focus', taskId })}
          onOpenReview={openReviewFromFocus}
          onExit={goHome}
        />
      )
    }

    if (screen.name === 'review') {
      return (
        <Review
          date={date}
          tasks={tasks}
          schedule={schedule}
          onBack={goBack}
          onPropose={(taskIds) => reschedule(taskIds, false)}
          onApply={(taskIds) => reschedule(taskIds, true)}
          onUpdateRemaining={updateTaskRemaining}
          onOpenPlan={() => navigate({ name: 'schedule' })}
        />
      )
    }

    if (screen.name === 'progress') {
      return (
        <Progress
          date={date}
          tasks={tasks}
          progress={progress}
          onBack={goBack}
        />
      )
    }

    if (screen.name === 'settings') {
      return (
        <Settings
          prefForm={prefForm}
          setPrefForm={setPrefForm}
          weeklySlots={weeklySlots}
          setWeeklySlots={setWeeklySlots}
          bufferDefault={bufferDefault}
          onChangeBufferDefault={handleBufferDefaultChange}
          onSavePreferences={savePreferences}
          onBack={goBack}
          onReplayOnboarding={() => {
            setStack([{ name: 'today' }])
            setOnboardingActive(true)
          }}
        />
      )
    }

    return (
      <Today
        date={date}
        onDateChange={handleDateChange}
        loading={loading}
        tasks={tasks}
        schedule={schedule}
        progress={progress}
        activeTimer={activeTimer}
        timerElapsed={timerElapsed}
        preferences={preferences}
        onOpenAddTask={() => navigate({ name: 'addTask' })}
        onOpenSchedule={() => navigate({ name: 'schedule' })}
        onOpenFocus={(taskId) => navigate({ name: 'focus', taskId })}
        onOpenTasks={() => navigate({ name: 'tasks' })}
        onOpenReview={() => navigate({ name: 'review' })}
        onOpenProgress={() => navigate({ name: 'progress' })}
        onOpenSettings={() => navigate({ name: 'settings' })}
        onOpenTaskDetail={(taskId) => navigate({ name: 'taskDetail', taskId })}
      />
    )
  }

  return (
    <div className="app-root">
      {error && (
        <div className="error-toast" role="alert">
          <Icon name="alert" size={18} />
          <span>{error}</span>
          <button
            type="button"
            className="icon-button subtle"
            onClick={() => setError('')}
            aria-label="Dismiss message"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {onboardingActive ? (
        <Onboarding
          prefForm={prefForm}
          setPrefForm={setPrefForm}
          weeklySlots={weeklySlots}
          setWeeklySlots={setWeeklySlots}
          onSave={savePreferences}
          onSkip={skipOnboarding}
          onDone={finishOnboarding}
        />
      ) : renderScreen()}
    </div>
  )
}
