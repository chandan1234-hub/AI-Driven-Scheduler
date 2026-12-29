import { useEffect, useState } from 'react'
import { apiRequest } from './services/api.js'
import './App.css'

const PRIORITIES = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
]

const WEEKDAYS = [
  { value: 'MON', label: 'Monday' },
  { value: 'TUE', label: 'Tuesday' },
  { value: 'WED', label: 'Wednesday' },
  { value: 'THU', label: 'Thursday' },
  { value: 'FRI', label: 'Friday' },
  { value: 'SAT', label: 'Saturday' },
  { value: 'SUN', label: 'Sunday' },
]

function localDate() {
  const now = new Date()
  const offset = now.getTimezoneOffset()
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10)
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${date}T12:00:00`))
}

function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const remaining = minutes % 60
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`
}

function formatShortDate(date) {
  if (!date) return ''
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(`${date}T12:00:00`),
  )
}

function formatTimeLabel(time) {
  if (!time) return ''
  const [hour, minute] = time.split(':').map(Number)
  const period = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 === 0 ? 12 : hour % 12
  return `${displayHour}:${String(minute).padStart(2, '0')} ${period}`
}

function emptyTask() {
  return {
    title: '',
    description: '',
    estimatedMinutes: '45',
    priority: 'MEDIUM',
    deadline: '',
    deadlineTime: '',
    category: '',
  }
}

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

function emptyAvailabilityForm(breakMinutes = 10) {
  return {
    startTime: '09:00',
    endTime: '12:00',
    preferredBreakMinutes: String(breakMinutes ?? 10),
    unavailableRanges: [],
    includeBufferTime: false,
  }
}

function App() {
  const [date, setDate] = useState(localDate)
  const [tasks, setTasks] = useState([])
  const [schedule, setSchedule] = useState(null)
  const [progress, setProgress] = useState(null)
  const [loading, setLoading] = useState(true)
  const [savingTask, setSavingTask] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [updatingTaskId, setUpdatingTaskId] = useState(null)
  const [error, setError] = useState('')
  const [activeTimer, setActiveTimer] = useState(null)
  const [timerElapsed, setTimerElapsed] = useState(0)
  const [stopForm, setStopForm] = useState({ open: false, remainingMinutes: '0', verifiedMinutes: '' })
  const [newTask, setNewTask] = useState(emptyTask)
  const [taskInsights, setTaskInsights] = useState(null)
  const [insightsLoading, setInsightsLoading] = useState(false)
  const [editingTaskId, setEditingTaskId] = useState(null)
  const [editTask, setEditTask] = useState(null)
  const [historyTaskId, setHistoryTaskId] = useState(null)
  const [sessionHistory, setSessionHistory] = useState({})
  const [historyLoading, setHistoryLoading] = useState(false)
  const [availabilityForm, setAvailabilityForm] = useState(emptyAvailabilityForm)
  const [preferences, setPreferences] = useState(emptyPreferences)
  const [prefForm, setPrefForm] = useState(emptyPreferences)
  const [weeklySlots, setWeeklySlots] = useState([])
  const [savingPreferences, setSavingPreferences] = useState(false)
  const [editingBlockId, setEditingBlockId] = useState(null)
  const [blockEdit, setBlockEdit] = useState({ startTime: '', durationMinutes: '', priority: 'MEDIUM' })
  const [planExplanation, setPlanExplanation] = useState('')
  const [explaining, setExplaining] = useState(false)
  const [rescheduleResult, setRescheduleResult] = useState(null)
  const [rescheduling, setRescheduling] = useState(false)

  async function loadActiveTimer() {
    try {
      const timer = await apiRequest('/timer/active')
      setActiveTimer(timer)
      setTimerElapsed(timer?.elapsedSeconds ?? 0)
      if (!timer) setStopForm({ open: false, remainingMinutes: '0', verifiedMinutes: '' })
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function loadAvailability(selectedDate) {
    try {
      const data = await apiRequest(`/availability?date=${selectedDate}`)
      if (data.source === 'none') {
        setAvailabilityForm((current) => ({
          ...emptyAvailabilityForm(preferences.breakMinutes ?? 10),
          includeBufferTime: current.includeBufferTime,
        }))
        return
      }
      setAvailabilityForm((current) => ({
        startTime: data.startTime ?? '09:00',
        endTime: data.endTime ?? '12:00',
        preferredBreakMinutes: String(data.preferredBreakMinutes ?? 10),
        unavailableRanges: (data.unavailableRanges ?? []).map((range) => ({
          startTime: range.startTime ?? '',
          endTime: range.endTime ?? '',
        })),
        includeBufferTime: current.includeBufferTime,
      }))
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function refreshDay(selectedDate = date) {
    try {
      const [taskData, scheduleData, progressData, timerData] = await Promise.all([
        apiRequest('/tasks'),
        apiRequest(`/schedules?date=${selectedDate}`),
        apiRequest(`/progress/daily?date=${selectedDate}`),
        apiRequest('/timer/active'),
      ])
      setTasks(taskData.tasks)
      setSchedule(scheduleData)
      setProgress(progressData)
      setActiveTimer(timerData)
      setTimerElapsed(timerData?.elapsedSeconds ?? 0)
      if (!timerData) setStopForm({ open: false, remainingMinutes: '0', verifiedMinutes: '' })
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  useEffect(() => {
    let active = true
    setLoading(true)
    async function loadSelectedDay() {
      try {
        const [taskData, scheduleData, progressData, availabilityData] = await Promise.all([
          apiRequest('/tasks'),
          apiRequest(`/schedules?date=${date}`),
          apiRequest(`/progress/daily?date=${date}`),
          apiRequest(`/availability?date=${date}`),
        ])
        if (!active) return
        setTasks(taskData.tasks)
        setSchedule(scheduleData)
        setProgress(progressData)
        if (availabilityData.source === 'none') {
          setAvailabilityForm(emptyAvailabilityForm(preferences.breakMinutes ?? 10))
        } else {
          setAvailabilityForm({
            startTime: availabilityData.startTime ?? '09:00',
            endTime: availabilityData.endTime ?? '12:00',
            preferredBreakMinutes: String(availabilityData.preferredBreakMinutes ?? 10),
            unavailableRanges: (availabilityData.unavailableRanges ?? []).map((range) => ({
              startTime: range.startTime ?? '',
              endTime: range.endTime ?? '',
            })),
            includeBufferTime: false,
          })
        }
        setEditingBlockId(null)
        setRescheduleResult(null)
        setError('')
      } catch (requestError) {
        if (active) setError(requestError.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    loadSelectedDay()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  useEffect(() => {
    let active = true
    async function loadPreferences() {
      try {
        const data = await apiRequest('/preferences')
        if (!active) return
        setPreferences(data)
        setPrefForm({
          timezone: data.timezone ?? 'UTC',
          focusMinutes: data.focusMinutes ?? 45,
          breakMinutes: data.breakMinutes ?? 10,
          allowSplitTasks: data.allowSplitTasks !== false,
          preferredStartTime: data.preferredStartTime ?? '',
          preferredEndTime: data.preferredEndTime ?? '',
          planningHorizonDays: data.planningHorizonDays ?? 7,
        })
        setWeeklySlots((data.weeklyAvailability ?? []).map((slot) => ({ ...slot })))
      } catch (requestError) {
        if (active) setError(requestError.message)
      }
    }
    loadPreferences()
    loadActiveTimer()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (activeTimer?.status !== 'RUNNING') return undefined
    const interval = window.setInterval(() => {
      setTimerElapsed((elapsed) => elapsed + 1)
    }, 1000)
    return () => window.clearInterval(interval)
  }, [activeTimer?.status])

  async function retryLoad() {
    setLoading(true)
    setError('')
    await refreshDay(date)
    setLoading(false)
  }

  async function handleAddTask(event) {
    event.preventDefault()
    setSavingTask(true)
    setError('')
    try {
      await apiRequest('/tasks', {
        method: 'POST',
        body: {
          tasks: [{
            title: newTask.title.trim(),
            description: newTask.description.trim() || null,
            estimatedMinutes: Number(newTask.estimatedMinutes),
            priority: newTask.priority,
            deadline: newTask.deadline || null,
            deadlineTime: newTask.deadlineTime || undefined,
            category: newTask.category.trim() || null,
          }],
        },
      })
      setNewTask(emptyTask())
      setTaskInsights(null)
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSavingTask(false)
    }
  }

  async function handleTaskInsights() {
    if (!newTask.title.trim()) {
      setError('Add a task name first, then we can suggest a few steps.')
      return
    }
    setInsightsLoading(true)
    setError('')
    try {
      const result = await apiRequest('/ai/task-understanding', {
        method: 'POST',
        body: {
          title: newTask.title.trim(),
          notes: newTask.description.trim() || null,
          category: newTask.category.trim() || null,
          estimatedMinutes: Number(newTask.estimatedMinutes),
        },
      })
      setTaskInsights(result)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setInsightsLoading(false)
    }
  }

  async function handleGenerateSchedule(event) {
    event.preventDefault()
    const activeTasks = tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status))
    if (!activeTasks.length) {
      setError('Add at least one unfinished task before building a study plan.')
      return
    }
    setGenerating(true)
    setError('')
    try {
      const unavailableRanges = availabilityForm.unavailableRanges
        .filter((range) => range.startTime && range.endTime)
        .map((range) => ({ startTime: range.startTime, endTime: range.endTime }))
      const savedAvailability = await apiRequest('/availability', {
        method: 'POST',
        body: {
          availableDate: date,
          startTime: availabilityForm.startTime,
          endTime: availabilityForm.endTime,
          preferredBreakMinutes: Number(availabilityForm.preferredBreakMinutes),
          unavailableRanges,
          timezone: prefForm.timezone || preferences.timezone || 'UTC',
        },
      })
      const generated = await apiRequest('/schedules/generate', {
        method: 'POST',
        body: {
          availabilityId: savedAvailability.availabilityId,
          taskIds: activeTasks.map((task) => task.id),
          preferences: { includeBufferTime: availabilityForm.includeBufferTime },
        },
      })
      setSchedule(generated)
      setPlanExplanation(generated.explanation ?? '')
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setGenerating(false)
    }
  }

  async function handleToggleComplete(task) {
    setUpdatingTaskId(task.id)
    setError('')
    try {
      if (task.status === 'COMPLETED') {
        await apiRequest(`/tasks/${task.id}/status`, {
          method: 'PATCH',
          body: { status: 'PENDING' },
        })
      } else if (task.status === 'CANCELLED') {
        await apiRequest(`/tasks/${task.id}/status`, {
          method: 'PATCH',
          body: { status: 'PENDING' },
        })
      } else {
        await apiRequest(`/tasks/${task.id}/complete`, { method: 'POST', body: {} })
      }
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function handleTaskStatus(task, status) {
    setUpdatingTaskId(task.id)
    setError('')
    try {
      await apiRequest(`/tasks/${task.id}/status`, {
        method: 'PATCH',
        body: { status },
      })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function handleDeleteTask(taskId) {
    setError('')
    try {
      await apiRequest(`/tasks/${taskId}`, { method: 'DELETE' })
      if (editingTaskId === taskId) {
        setEditingTaskId(null)
        setEditTask(null)
      }
      if (historyTaskId === taskId) setHistoryTaskId(null)
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  function startEditingTask(task) {
    setEditingTaskId(task.id)
    setEditTask({
      title: task.title,
      estimatedMinutes: String(task.estimatedMinutes),
      remainingMinutes: String(task.remainingMinutes),
      priority: task.priority,
      category: task.category ?? '',
      deadline: task.deadlineDate ?? '',
      deadlineTime: task.deadlineTime ?? '',
      description: task.description ?? '',
    })
  }

  async function handleSaveTaskEdit(event, taskId) {
    event.preventDefault()
    setUpdatingTaskId(taskId)
    setError('')
    try {
      await apiRequest(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: {
          title: editTask.title.trim(),
          estimatedMinutes: Number(editTask.estimatedMinutes),
          remainingMinutes: Number(editTask.remainingMinutes),
          priority: editTask.priority,
          category: editTask.category.trim() || null,
          description: editTask.description.trim() || null,
          deadline: editTask.deadline || null,
          deadlineTime: editTask.deadlineTime || undefined,
        },
      })
      setEditingTaskId(null)
      setEditTask(null)
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setUpdatingTaskId(null)
    }
  }

  async function toggleHistory(taskId) {
    if (historyTaskId === taskId) {
      setHistoryTaskId(null)
      return
    }
    setHistoryTaskId(taskId)
    if (sessionHistory[taskId]) return
    setHistoryLoading(true)
    try {
      const data = await apiRequest(`/tasks/${taskId}/sessions`)
      setSessionHistory((current) => ({ ...current, [taskId]: data.sessions }))
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setHistoryLoading(false)
    }
  }

  async function handleStartTask(taskId) {
    setError('')
    try {
      await apiRequest(`/tasks/${taskId}/sessions/start`, { method: 'POST', body: {} })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function handlePauseTimer() {
    if (!activeTimer) return
    setError('')
    try {
      await apiRequest(`/sessions/${activeTimer.id}/pause`, { method: 'POST', body: {} })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function handleResumeTimer() {
    if (!activeTimer) return
    setError('')
    try {
      await apiRequest(`/sessions/${activeTimer.id}/resume`, { method: 'POST', body: {} })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  function openStopForm() {
    if (!activeTimer) return
    setStopForm({
      open: true,
      remainingMinutes: String(activeTimer.remainingMinutes ?? activeTimer.plannedMinutes ?? 0),
      verifiedMinutes: String(Math.floor(timerElapsed / 60)),
    })
  }

  async function handleStopTimer(event) {
    event.preventDefault()
    if (!activeTimer) return
    setError('')
    try {
      await apiRequest(`/sessions/${activeTimer.id}/stop`, {
        method: 'POST',
        body: {
          remainingMinutes: Math.max(0, Number(stopForm.remainingMinutes) || 0),
          ...(activeTimer.needsVerification
            ? { verifiedSeconds: Math.max(0, Math.round((Number(stopForm.verifiedMinutes) || 0) * 60)) }
            : {}),
        },
      })
      setStopForm({ open: false, remainingMinutes: '0', verifiedMinutes: '' })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function handleCompleteActiveTask() {
    if (!activeTimer?.taskId) return
    setError('')
    try {
      await apiRequest(`/tasks/${activeTimer.taskId}/complete`, { method: 'POST', body: {} })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  function startEditBlock(session) {
    setEditingBlockId(session.id)
    setBlockEdit({
      startTime: session.startTime,
      durationMinutes: String(session.durationMinutes),
      priority: session.taskPriority ?? 'MEDIUM',
    })
  }

  async function handleSaveBlock(event, session) {
    event.preventDefault()
    setError('')
    try {
      await apiRequest(`/schedule-blocks/${session.id}`, {
        method: 'PATCH',
        body: {
          startTime: blockEdit.startTime,
          durationMinutes: Number(blockEdit.durationMinutes),
          ...(session.taskId ? { priority: blockEdit.priority } : {}),
        },
      })
      setEditingBlockId(null)
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function toggleBlockLock(session) {
    setError('')
    try {
      await apiRequest(`/schedule-blocks/${session.id}`, {
        method: 'PATCH',
        body: { locked: !session.locked },
      })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function removeBlock(session) {
    setError('')
    try {
      await apiRequest(`/schedule-blocks/${session.id}`, {
        method: 'PATCH',
        body: { remove: true },
      })
      await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  async function handleExplainPlan() {
    if (!schedule) return
    setExplaining(true)
    setError('')
    try {
      const result = await apiRequest('/ai/schedule-explanation', {
        method: 'POST',
        body: { scheduleId: schedule.scheduleId },
      })
      setPlanExplanation(result.explanation)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setExplaining(false)
    }
  }

  async function handleReschedule(apply) {
    const taskIds = [...new Set(
      (schedule?.sessions ?? [])
        .filter((session) => session.type === 'STUDY' && session.taskId && session.taskStatus !== 'COMPLETED')
        .map((session) => session.taskId),
    )]
    if (!taskIds.length) {
      setError('There are no unfinished planned tasks to carry forward from this day.')
      return
    }
    setRescheduling(true)
    setError('')
    try {
      const result = await apiRequest(`/schedules/${date}/reschedule`, {
        method: 'POST',
        body: { taskIds, apply },
      })
      setRescheduleResult(result)
      if (apply) await refreshDay()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setRescheduling(false)
    }
  }

  async function handleSavePreferences(event) {
    event.preventDefault()
    setSavingPreferences(true)
    setError('')
    try {
      const saved = await apiRequest('/preferences', {
        method: 'POST',
        body: {
          timezone: prefForm.timezone.trim() || 'UTC',
          focusMinutes: Number(prefForm.focusMinutes),
          breakMinutes: Number(prefForm.breakMinutes),
          allowSplitTasks: prefForm.allowSplitTasks,
          preferredStartTime: prefForm.preferredStartTime || null,
          preferredEndTime: prefForm.preferredEndTime || null,
          planningHorizonDays: Number(prefForm.planningHorizonDays),
          weeklyAvailability: weeklySlots
            .filter((slot) => slot.weekday && slot.startTime && slot.endTime)
            .map((slot) => ({
              weekday: slot.weekday,
              startTime: slot.startTime,
              endTime: slot.endTime,
            })),
        },
      })
      setPreferences(saved)
      setPrefForm({
        timezone: saved.timezone ?? 'UTC',
        focusMinutes: saved.focusMinutes ?? 45,
        breakMinutes: saved.breakMinutes ?? 10,
        allowSplitTasks: saved.allowSplitTasks !== false,
        preferredStartTime: saved.preferredStartTime ?? '',
        preferredEndTime: saved.preferredEndTime ?? '',
        planningHorizonDays: saved.planningHorizonDays ?? 7,
      })
      setWeeklySlots((saved.weeklyAvailability ?? []).map((slot) => ({ ...slot })))
      await loadAvailability(date)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSavingPreferences(false)
    }
  }

  function addWeeklySlot() {
    setWeeklySlots((current) => [
      ...current,
      { weekday: 'MON', startTime: '09:00', endTime: '12:00' },
    ])
  }

  function updateWeeklySlot(index, field, value) {
    setWeeklySlots((current) => current.map((slot, slotIndex) => (
      slotIndex === index ? { ...slot, [field]: value } : slot
    )))
  }

  function removeWeeklySlot(index) {
    setWeeklySlots((current) => current.filter((_, slotIndex) => slotIndex !== index))
  }

  function addUnavailableRange() {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: [...current.unavailableRanges, { startTime: '', endTime: '' }],
    }))
  }

  function updateUnavailableRange(index, field, value) {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: current.unavailableRanges.map((range, rangeIndex) => (
        rangeIndex === index ? { ...range, [field]: value } : range
      )),
    }))
  }

  function removeUnavailableRange(index) {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: current.unavailableRanges.filter((_, rangeIndex) => rangeIndex !== index),
    }))
  }

  const activeTasks = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED')
  const completion = progress?.completionPercentage ?? 0

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Studyflow home">
          <span className="brand-mark" aria-hidden="true">s</span>
          <span>studyflow<span className="brand-period">.</span></span>
        </a>
        <div className="topbar-date">
          <span className="live-dot" aria-hidden="true" />
          Your study journal
        </div>
      </header>

      <section className="welcome">
        <div>
          <p className="eyebrow">{formatDate(date)}</p>
          <h1>A little progress<br />goes a <em>long way.</em></h1>
          <p className="welcome-copy">Make room for what matters today. We&rsquo;ll help you find a good rhythm.</p>
        </div>
        <div className="welcome-note">
          <span className="note-sparkle" aria-hidden="true">✳</span>
          <p>Small steps,<br />steady days.</p>
          <span className="note-caption">a note to self</span>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={retryLoad}>Try again</button>
        </div>
      )}

      <section className="overview" aria-label="Daily progress">
        <article className="progress-card">
          <div className="progress-ring" style={{ '--progress': `${completion}%` }}>
            <div className="progress-ring-inner">
              <strong>{completion}%</strong>
              <span>done</span>
            </div>
          </div>
          <div className="progress-copy">
            <span className="eyebrow">TODAY&rsquo;S MOMENTUM</span>
            <h2>{progress?.completedTasks ?? 0} of {progress?.totalTasks ?? 0} tasks complete</h2>
            <p>
              {progress?.scheduledStudyMinutes ?? 0} min planned · {progress?.actualStudyMinutes ?? 0} min studied
              {(progress?.tasksMovedToFuture ?? 0) > 0 ? ` · ${progress.tasksMovedToFuture} moved forward` : ''}
            </p>
            {progress?.message && <p className="progress-message">{progress.message}</p>}
          </div>
        </article>
        <label className="date-picker">
          <span className="eyebrow">PLAN A DAY</span>
          <input
            type="date"
            value={date}
            onChange={(event) => {
              if (!event.target.value) return
              setLoading(true)
              setError('')
              setDate(event.target.value)
            }}
          />
        </label>
      </section>

      {activeTimer && (
        <section className={`panel timer-panel ${activeTimer.status === 'PAUSED' ? 'is-paused' : ''}`} aria-live="polite">
          <div className="timer-info">
            <p className="eyebrow">FOCUS TIMER</p>
            <h2>{activeTimer.taskTitle}</h2>
            <p>
              {activeTimer.plannedMinutes ? `Planned ${activeTimer.plannedMinutes} min — ` : ''}
              {activeTimer.status === 'RUNNING' ? 'counting up at your pace' : 'paused for now'}
            </p>
          </div>
          <div className="timer-clock" aria-label="Elapsed study time">{formatClock(timerElapsed)}</div>
          <div className="timer-actions">
            {activeTimer.status === 'RUNNING' ? (
              <button className="button button-secondary" type="button" onClick={handlePauseTimer}>Pause</button>
            ) : (
              <button className="button button-primary" type="button" onClick={handleResumeTimer}>Resume</button>
            )}
            <button className="button button-quiet" type="button" onClick={openStopForm}>Stop session</button>
            <button className="button button-secondary" type="button" onClick={handleCompleteActiveTask}>Task completed</button>
          </div>
          {activeTimer.needsVerification && (
            <p className="timer-verify">
              This timer has been running for a while. Please check the recorded time before you stop.
            </p>
          )}
          {stopForm.open && (
            <form className="timer-form" onSubmit={handleStopTimer}>
              <label>
                <span>Time remaining on this task (min)</span>
                <input
                  type="number"
                  min="0"
                  max="1440"
                  required
                  value={stopForm.remainingMinutes}
                  onChange={(event) => setStopForm({ ...stopForm, remainingMinutes: event.target.value })}
                />
              </label>
              {activeTimer.needsVerification && (
                <label>
                  <span>Verify recorded study time (min)</span>
                  <input
                    type="number"
                    min="0"
                    max="1440"
                    value={stopForm.verifiedMinutes}
                    onChange={(event) => setStopForm({ ...stopForm, verifiedMinutes: event.target.value })}
                  />
                </label>
              )}
              <div className="timer-form-actions">
                <button className="button button-primary" type="submit">End session</button>
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={() => setStopForm({ open: false, remainingMinutes: '0', verifiedMinutes: '' })}
                >
                  Keep working
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      <div className="content-grid">
        <section className="panel tasks-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">YOUR WORK, YOUR PACE</p>
              <h2>Study tasks <span className="count-pill">{activeTasks.length}</span></h2>
            </div>
          </div>

          <form className="task-form" onSubmit={handleAddTask}>
            <label className="sr-only" htmlFor="task-title">Task title</label>
            <input
              id="task-title"
              required
              maxLength={200}
              placeholder="What are you working on?"
              value={newTask.title}
              onChange={(event) => setNewTask({ ...newTask, title: event.target.value })}
            />
            <div className="duration-row">
              <label>
                <span>Planned duration</span>
                <div className="input-with-unit">
                  <input
                    type="number"
                    min="5"
                    max="1440"
                    required
                    aria-label="Planned duration in minutes"
                    value={newTask.estimatedMinutes}
                    onChange={(event) => setNewTask({ ...newTask, estimatedMinutes: event.target.value })}
                  />
                  <span>min</span>
                </div>
              </label>
              <div className="chip-group" aria-label="Duration presets">
                {['30', '45', '60'].map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`chip ${newTask.estimatedMinutes === minutes ? 'chip-active' : ''}`}
                    onClick={() => setNewTask({ ...newTask, estimatedMinutes: minutes })}
                  >
                    {minutes}m
                  </button>
                ))}
              </div>
            </div>
            <div className="form-row">
              <label>
                <span>Priority</span>
                <select
                  value={newTask.priority}
                  onChange={(event) => setNewTask({ ...newTask, priority: event.target.value })}
                >
                  {PRIORITIES.map((priority) => (
                    <option key={priority.value} value={priority.value}>{priority.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Category <small>optional</small></span>
                <input
                  type="text"
                  maxLength={100}
                  placeholder="Mathematics, Revision…"
                  value={newTask.category}
                  onChange={(event) => setNewTask({ ...newTask, category: event.target.value })}
                />
              </label>
            </div>
            <div className="form-row">
              <label>
                <span>Deadline date <small>optional</small></span>
                <input
                  type="date"
                  value={newTask.deadline}
                  onChange={(event) => setNewTask({ ...newTask, deadline: event.target.value })}
                />
              </label>
              <label>
                <span>Deadline time <small>defaults to 11:59 PM</small></span>
                <input
                  type="time"
                  value={newTask.deadlineTime}
                  onChange={(event) => setNewTask({ ...newTask, deadlineTime: event.target.value })}
                />
              </label>
            </div>
            <label className="description-field">
              <span>Notes <small>optional</small></span>
              <textarea
                rows="2"
                maxLength={2000}
                placeholder="Add a little context…"
                value={newTask.description}
                onChange={(event) => setNewTask({ ...newTask, description: event.target.value })}
              />
            </label>
            <div className="task-form-actions">
              <button className="button button-secondary add-button" type="submit" disabled={savingTask}>
                {savingTask ? 'Adding…' : '＋ Add task'}
              </button>
              <button
                className="button button-quiet"
                type="button"
                onClick={handleTaskInsights}
                disabled={insightsLoading}
              >
                {insightsLoading ? 'Thinking…' : 'Suggest steps'}
              </button>
            </div>
            {taskInsights && (
              <div className="ai-insight">
                <p>{taskInsights.summary}</p>
                {taskInsights.suggestedCategory && (
                  <p className="ai-category">
                    Suggested category: <strong>{taskInsights.suggestedCategory}</strong>
                    {!newTask.category && (
                      <button
                        className="link-button"
                        type="button"
                        onClick={() => setNewTask({ ...newTask, category: taskInsights.suggestedCategory })}
                      >
                        Use
                      </button>
                    )}
                  </p>
                )}
                <ol className="ai-steps">
                  {taskInsights.suggestedSteps.map((step) => <li key={step}>{step}</li>)}
                </ol>
                <span className="ai-source">
                  {taskInsights.source === 'ai' ? 'AI suggestions' : 'Suggestions based on your task details'}
                </span>
              </div>
            )}
          </form>

          <div className="task-list" aria-live="polite">
            {loading ? (
              <p className="empty-state">Gathering your tasks…</p>
            ) : tasks.length === 0 ? (
              <p className="empty-state">Your list is a blank page. Add a task to get started.</p>
            ) : tasks.map((task) => (
              <article className={`task-item ${task.status === 'COMPLETED' ? 'is-complete' : ''} ${task.status === 'CANCELLED' ? 'is-cancelled' : ''}`} key={task.id}>
                <button
                  className="task-check"
                  type="button"
                  aria-label={task.status === 'COMPLETED' ? `Reopen ${task.title}` : `Complete ${task.title}`}
                  disabled={updatingTaskId === task.id}
                  onClick={() => handleToggleComplete(task)}
                >
                  {task.status === 'COMPLETED' ? '✓' : task.status === 'CANCELLED' ? '–' : ''}
                </button>
                <div className="task-content">
                  <h3>{task.title}</h3>
                  <div className="task-meta">
                    <span>{task.estimatedMinutes} min planned</span>
                    {task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && task.remainingMinutes !== task.estimatedMinutes && (
                      <span>{task.remainingMinutes} min left</span>
                    )}
                    <span>{task.actualMinutes} min studied</span>
                    <span className={`priority priority-${task.priority.toLowerCase()}`}>{task.priority.toLowerCase()}</span>
                    {task.category && <span>{task.category}</span>}
                    {task.deadlineDate && (
                      <span className={task.isOverdue ? 'overdue-pill' : ''}>
                        Due {formatShortDate(task.deadlineDate)}{task.deadlineTime ? `, ${formatTimeLabel(task.deadlineTime)}` : ''}
                        {task.isOverdue ? ' · overdue' : ''}
                      </span>
                    )}
                    {task.status === 'CANCELLED' && <span className="status-pill">cancelled</span>}
                    {task.status === 'COMPLETED' && <span className="status-pill">completed</span>}
                  </div>
                  {task.description && <p className="task-description">{task.description}</p>}
                  <div className="task-actions">
                    {task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && (
                      <>
                        <button className="link-button" type="button" onClick={() => handleStartTask(task.id)}>
                           {activeTimer?.taskId === task.id ? 'Timer active' : 'Start focus'}
                        </button>
                        <button className="link-button" type="button" onClick={() => startEditingTask(task)}>Edit</button>
                        <button className="link-button" type="button" onClick={() => handleTaskStatus(task, 'CANCELLED')}>Cancel</button>
                      </>
                    )}
                    {task.status === 'CANCELLED' && (
                      <button className="link-button" type="button" onClick={() => handleTaskStatus(task, 'PENDING')}>Restore</button>
                    )}
                    <button className="link-button" type="button" onClick={() => toggleHistory(task.id)}>
                      {historyTaskId === task.id ? 'Hide history' : 'History'}
                    </button>
                  </div>
                  {editingTaskId === task.id && editTask && (
                    <form className="task-edit-form" onSubmit={(event) => handleSaveTaskEdit(event, task.id)}>
                      <label className="full-field">
                        <span>Task name</span>
                        <input
                          required
                          maxLength={200}
                          value={editTask.title}
                          onChange={(event) => setEditTask({ ...editTask, title: event.target.value })}
                        />
                      </label>
                      <div className="form-row">
                        <label>
                          <span>Planned (min)</span>
                          <input
                            type="number"
                            min="5"
                            max="1440"
                            required
                            value={editTask.estimatedMinutes}
                            onChange={(event) => setEditTask({ ...editTask, estimatedMinutes: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>Remaining (min)</span>
                          <input
                            type="number"
                            min="0"
                            max="1440"
                            required
                            value={editTask.remainingMinutes}
                            onChange={(event) => setEditTask({ ...editTask, remainingMinutes: event.target.value })}
                          />
                        </label>
                      </div>
                      <div className="form-row">
                        <label>
                          <span>Priority</span>
                          <select
                            value={editTask.priority}
                            onChange={(event) => setEditTask({ ...editTask, priority: event.target.value })}
                          >
                            {PRIORITIES.map((priority) => (
                              <option key={priority.value} value={priority.value}>{priority.label}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>Category</span>
                          <input
                            type="text"
                            maxLength={100}
                            value={editTask.category}
                            onChange={(event) => setEditTask({ ...editTask, category: event.target.value })}
                          />
                        </label>
                      </div>
                      <div className="form-row">
                        <label>
                          <span>Deadline date</span>
                          <input
                            type="date"
                            value={editTask.deadline}
                            onChange={(event) => setEditTask({ ...editTask, deadline: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>Deadline time</span>
                          <input
                            type="time"
                            value={editTask.deadlineTime}
                            onChange={(event) => setEditTask({ ...editTask, deadlineTime: event.target.value })}
                          />
                        </label>
                      </div>
                      <label className="full-field">
                        <span>Notes</span>
                        <textarea
                          rows="2"
                          maxLength={2000}
                          value={editTask.description}
                          onChange={(event) => setEditTask({ ...editTask, description: event.target.value })}
                        />
                      </label>
                      <div className="task-form-actions">
                        <button className="button button-primary" type="submit" disabled={updatingTaskId === task.id}>
                          {updatingTaskId === task.id ? 'Saving…' : 'Save changes'}
                        </button>
                        <button className="button button-quiet" type="button" onClick={() => { setEditingTaskId(null); setEditTask(null) }}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                  {historyTaskId === task.id && (
                    <div className="history-panel">
                      {historyLoading && !sessionHistory[task.id] ? (
                        <p className="history-empty">Loading study history…</p>
                      ) : !sessionHistory[task.id]?.length ? (
                        <p className="history-empty">No study sessions yet.</p>
                      ) : (
                        sessionHistory[task.id].map((session) => (
                          <div className="history-item" key={session.id}>
                            <span>{formatDuration(session.accumulatedSeconds)}</span>
                            <span>{session.status.toLowerCase()}</span>
                            <span>{session.startTime ? `scheduled ${session.startTime}${session.endTime ? `–${session.endTime}` : ''}` : ''}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
                <button
                  className="delete-task"
                  type="button"
                  aria-label={`Delete ${task.title}`}
                  onClick={() => handleDeleteTask(task.id)}
                >×</button>
              </article>
            ))}
          </div>
        </section>

        <aside className="right-column">
          <section className="panel plan-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">A GENTLER KIND OF PLAN</p>
                <h2>Shape your day</h2>
              </div>
              <span className="heading-doodle" aria-hidden="true">↗</span>
            </div>
            <p className="panel-intro">Tell us when you&rsquo;re free today. We&rsquo;ll make a balanced plan with breathing room built in.</p>
            <form onSubmit={handleGenerateSchedule}>
              <div className="form-row">
                <label className="setting-field">
                  <span>Available from</span>
                  <input
                    type="time"
                    required
                    value={availabilityForm.startTime}
                    onChange={(event) => setAvailabilityForm({ ...availabilityForm, startTime: event.target.value })}
                  />
                </label>
                <label className="setting-field">
                  <span>Available until</span>
                  <input
                    type="time"
                    required
                    value={availabilityForm.endTime}
                    onChange={(event) => setAvailabilityForm({ ...availabilityForm, endTime: event.target.value })}
                  />
                </label>
              </div>
              <div className="form-row">
                <label className="setting-field">
                  <span>Break between sessions</span>
                  <div className="input-with-unit">
                    <input
                      type="number"
                      min="0"
                      max="60"
                      required
                      value={availabilityForm.preferredBreakMinutes}
                      onChange={(event) => setAvailabilityForm({ ...availabilityForm, preferredBreakMinutes: event.target.value })}
                    />
                    <span>min</span>
                  </div>
                </label>
                <label className="checkbox-field setting-field">
                  <span>Breathing room</span>
                  <span className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={availabilityForm.includeBufferTime}
                      onChange={(event) => setAvailabilityForm({ ...availabilityForm, includeBufferTime: event.target.checked })}
                    />
                    Keep a small buffer
                  </span>
                </label>
              </div>
              <div className="unavailable-section">
                <span className="field-label">Unavailable periods <small>optional</small></span>
                {availabilityForm.unavailableRanges.map((range, index) => (
                  <div className="unavailable-row" key={index}>
                    <input
                      type="time"
                      aria-label={`Unavailable from ${index + 1}`}
                      value={range.startTime}
                      onChange={(event) => updateUnavailableRange(index, 'startTime', event.target.value)}
                    />
                    <span>to</span>
                    <input
                      type="time"
                      aria-label={`Unavailable until ${index + 1}`}
                      value={range.endTime}
                      onChange={(event) => updateUnavailableRange(index, 'endTime', event.target.value)}
                    />
                    <button className="link-button danger" type="button" onClick={() => removeUnavailableRange(index)}>Remove</button>
                  </div>
                ))}
                <button className="link-button" type="button" onClick={addUnavailableRange}>＋ Add unavailable period</button>
              </div>
              <button className="button button-primary generate-button" type="submit" disabled={generating || loading}>
                {generating ? 'Finding your rhythm…' : 'Build my study plan'}
                {!generating && <span aria-hidden="true">↗</span>}
              </button>
            </form>
          </section>

          <section className="panel schedule-panel">
            <div className="section-heading schedule-heading">
              <div>
                <p className="eyebrow">YOUR DAY, IN FLOW</p>
                <h2>Study plan</h2>
              </div>
              <span className="schedule-date">{date.slice(5)}</span>
            </div>
            {schedule && (
              <div className="schedule-tools">
                <button className="link-button" type="button" onClick={handleExplainPlan} disabled={explaining}>
                  {explaining ? 'Writing a short note…' : 'Explain this plan'}
                </button>
                {schedule.warnings?.length > 0 && <span className="schedule-warning-dot">needs a small adjustment</span>}
              </div>
            )}
            {planExplanation && <p className="plan-explanation">{planExplanation}</p>}
            {loading ? (
              <p className="empty-state">Loading your plan…</p>
            ) : !schedule ? (
              <p className="empty-state">Your plan will appear here once you build it.</p>
            ) : (
              <>
                <div className="timeline">
                  {schedule.sessions.map((session) => (
                    <article
                      className={`timeline-item ${session.type === 'BREAK' ? 'break-item' : ''} ${session.taskStatus === 'COMPLETED' ? 'session-complete' : ''} ${session.locked ? 'session-locked' : ''}`}
                      key={session.id}
                    >
                      <div className="timeline-time">
                        <time>{session.startTime}</time>
                        <span>{session.endTime}</span>
                      </div>
                      <span className="timeline-marker" aria-hidden="true">
                        {session.type === 'BREAK' ? '·' : session.taskStatus === 'COMPLETED' ? '✓' : ''}
                      </span>
                      <div className="timeline-content">
                        <h3>{session.title}</h3>
                        <p>
                          {session.type === 'BREAK'
                            ? 'Take a breath'
                            : `${session.durationMinutes} min focus${session.taskPriority ? ` · ${session.taskPriority.toLowerCase()}` : ''}`}
                          {session.locked ? ' · locked' : ''}
                        </p>
                        <div className="schedule-block-actions">
                          {session.type === 'STUDY' && session.taskId && session.taskStatus !== 'COMPLETED' && session.status !== 'SKIPPED' && (
                            <button className="link-button" type="button" onClick={() => handleStartTask(session.taskId)}>
                              {activeTimer?.taskId === session.taskId ? 'Timer active' : 'Start'}
                            </button>
                          )}
                          {!session.locked && session.status !== 'SKIPPED' && (
                            <button className="link-button" type="button" onClick={() => startEditBlock(session)}>Adjust</button>
                          )}
                          <button className="link-button" type="button" onClick={() => toggleBlockLock(session)}>
                            {session.locked ? 'Unlock' : 'Lock'}
                          </button>
                          {!session.locked && session.status !== 'SKIPPED' && (
                            <button className="link-button danger" type="button" onClick={() => removeBlock(session)}>Remove</button>
                          )}
                        </div>
                        {editingBlockId === session.id && (
                          <form className="block-edit-row" onSubmit={(event) => handleSaveBlock(event, session)}>
                            <label>
                              <span>Start</span>
                              <input
                                type="time"
                                required
                                value={blockEdit.startTime}
                                onChange={(event) => setBlockEdit({ ...blockEdit, startTime: event.target.value })}
                              />
                            </label>
                            <label>
                              <span>Minutes</span>
                              <input
                                type="number"
                                min="5"
                                max="1440"
                                required
                                value={blockEdit.durationMinutes}
                                onChange={(event) => setBlockEdit({ ...blockEdit, durationMinutes: event.target.value })}
                              />
                            </label>
                            {session.taskId && (
                              <label>
                                <span>Priority</span>
                                <select
                                  value={blockEdit.priority}
                                  onChange={(event) => setBlockEdit({ ...blockEdit, priority: event.target.value })}
                                >
                                  {PRIORITIES.map((priority) => (
                                    <option key={priority.value} value={priority.value}>{priority.label}</option>
                                  ))}
                                </select>
                              </label>
                            )}
                            <div className="block-edit-actions">
                              <button className="button button-primary" type="submit">Save</button>
                              <button className="button button-quiet" type="button" onClick={() => setEditingBlockId(null)}>Cancel</button>
                            </div>
                          </form>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
                {schedule.unscheduledTasks?.length > 0 && (
                  <div className="schedule-warning">
                    <p>There isn&rsquo;t enough available time for every task today. Let&rsquo;s make room for the most important ones and carry the rest forward.</p>
                    <ul>
                      {schedule.unscheduledTasks.map((task, index) => (
                        <li key={`${task.id ?? task.title}-${index}`}>
                          <strong>{task.title}</strong> — {task.message ?? 'It still needs a suitable time.'}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        </aside>
      </div>

      <section className="panel reschedule-panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">KEEP THE PLAN REALISTIC</p>
            <h2>Carry unfinished work forward</h2>
          </div>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => handleReschedule(false)}
            disabled={rescheduling}
          >
            {rescheduling ? 'Looking for room…' : 'Review future slots'}
          </button>
        </div>
        <p className="panel-intro">
          We&rsquo;ll look for suitable times over the next few days without crowding tomorrow.
          You can review the suggestions before anything changes.
        </p>
        {rescheduleResult && (
          <div className="reschedule-result">
            <p>{rescheduleResult.message}</p>
            {rescheduleResult.proposals?.length > 0 && (
              <div className="proposal-list">
                {[...rescheduleResult.proposals, ...(rescheduleResult.displacedProposals ?? [])].map((proposal, index) => (
                  <article className="proposal-item" key={`${proposal.taskId}-${proposal.proposedDate}-${index}`}>
                    <strong>{proposal.title}</strong>
                    <span>
                      {formatShortDate(proposal.proposedDate)} · {proposal.startTimeLocal}–{proposal.endTimeLocal}
                      {proposal.displacedByTaskId ? ' · moved to make room' : ''}
                    </span>
                    <small>{proposal.reason}</small>
                  </article>
                ))}
              </div>
            )}
            {rescheduleResult.conflicts?.length > 0 && (
              <div className="conflict-list">
                {rescheduleResult.conflicts.map((item, index) => (
                  <p key={`${item.taskId ?? item.title}-${index}`}>
                    <strong>{item.title}</strong>: {item.message}
                  </p>
                ))}
              </div>
            )}
            {!rescheduleResult.applied && (rescheduleResult.proposals?.length > 0 || rescheduleResult.displacedProposals?.length > 0) && (
              <button
                className="button button-primary"
                type="button"
                onClick={() => handleReschedule(true)}
                disabled={rescheduling}
              >
                {rescheduling ? 'Applying…' : 'Apply proposed changes'}
              </button>
            )}
            {rescheduleResult.applied && (
              <p className="applied-note">Your future plan is updated. You can adjust individual blocks whenever you like.</p>
            )}
          </div>
        )}
      </section>

      <section className="panel preferences-panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR STUDY RHYTHM</p>
            <h2>Preferences &amp; weekly availability</h2>
          </div>
        </div>
        <p className="panel-intro">
          Set your usual free times for each weekday. You can still override any specific day in &ldquo;Shape your day&rdquo; above.
        </p>
        <form className="preferences-form" onSubmit={handleSavePreferences}>
          <div className="preferences-grid">
            <label className="setting-field">
              <span>Timezone</span>
              <input
                type="text"
                placeholder="UTC"
                value={prefForm.timezone}
                onChange={(event) => setPrefForm({ ...prefForm, timezone: event.target.value })}
              />
            </label>
            <label className="setting-field">
              <span>Preferred focus session (min)</span>
              <input
                type="number"
                min="5"
                max="180"
                required
                value={prefForm.focusMinutes}
                onChange={(event) => setPrefForm({ ...prefForm, focusMinutes: event.target.value })}
              />
            </label>
            <label className="setting-field">
              <span>Preferred break (min)</span>
              <input
                type="number"
                min="0"
                max="60"
                required
                value={prefForm.breakMinutes}
                onChange={(event) => setPrefForm({ ...prefForm, breakMinutes: event.target.value })}
              />
            </label>
            <label className="setting-field">
              <span>Planning horizon (days)</span>
              <input
                type="number"
                min="1"
                max="30"
                required
                value={prefForm.planningHorizonDays}
                onChange={(event) => setPrefForm({ ...prefForm, planningHorizonDays: event.target.value })}
              />
            </label>
            <label className="setting-field">
              <span>Preferred study start <small>optional</small></span>
              <input
                type="time"
                value={prefForm.preferredStartTime}
                onChange={(event) => setPrefForm({ ...prefForm, preferredStartTime: event.target.value })}
              />
            </label>
            <label className="setting-field">
              <span>Preferred study end <small>optional</small></span>
              <input
                type="time"
                value={prefForm.preferredEndTime}
                onChange={(event) => setPrefForm({ ...prefForm, preferredEndTime: event.target.value })}
              />
            </label>
          </div>
          <label className="checkbox-field">
            <span className="checkbox-line">
              <input
                type="checkbox"
                checked={prefForm.allowSplitTasks}
                onChange={(event) => setPrefForm({ ...prefForm, allowSplitTasks: event.target.checked })}
              />
              Allow long tasks to be split into focused sessions
            </span>
          </label>

          <div className="weekly-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">YOUR WEEK</p>
                <h3>Weekly study ranges</h3>
              </div>
              <button className="button button-secondary" type="button" onClick={addWeeklySlot}>＋ Add range</button>
            </div>
            {weeklySlots.length === 0 ? (
              <p className="empty-state">Add the times you&rsquo;re usually free each week, or use the day override above.</p>
            ) : weeklySlots.map((slot, index) => (
              <div className="weekly-row" key={index}>
                <select
                  aria-label={`Weekday for range ${index + 1}`}
                  value={slot.weekday}
                  onChange={(event) => updateWeeklySlot(index, 'weekday', event.target.value)}
                >
                  {WEEKDAYS.map((day) => <option key={day.value} value={day.value}>{day.label}</option>)}
                </select>
                <input
                  type="time"
                  aria-label={`Start time for range ${index + 1}`}
                  required
                  value={slot.startTime}
                  onChange={(event) => updateWeeklySlot(index, 'startTime', event.target.value)}
                />
                <span>to</span>
                <input
                  type="time"
                  aria-label={`End time for range ${index + 1}`}
                  required
                  value={slot.endTime}
                  onChange={(event) => updateWeeklySlot(index, 'endTime', event.target.value)}
                />
                <button className="link-button danger" type="button" onClick={() => removeWeeklySlot(index)}>Remove</button>
              </div>
            ))}
          </div>
          <button className="button button-secondary" type="submit" disabled={savingPreferences}>
            {savingPreferences ? 'Saving preferences…' : 'Save preferences'}
          </button>
        </form>
      </section>

      <footer className="page-footer">
        <span>Made for steady progress, not perfect days.</span>
        <span>studyflow <span className="brand-period">✳</span></span>
      </footer>
    </main>
  )
}

export default App
