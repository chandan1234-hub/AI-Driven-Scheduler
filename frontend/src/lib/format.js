export const PRIORITIES = [
  { value: 'LOW', label: 'Low', hint: 'No rush' },
  { value: 'MEDIUM', label: 'Medium', hint: 'Steady pace' },
  { value: 'HIGH', label: 'High', hint: 'Important' },
  { value: 'URGENT', label: 'Urgent', hint: 'Time-sensitive' },
]

export const WEEKDAYS = [
  { value: 'MON', label: 'Monday', short: 'Mon' },
  { value: 'TUE', label: 'Tuesday', short: 'Tue' },
  { value: 'WED', label: 'Wednesday', short: 'Wed' },
  { value: 'THU', label: 'Thursday', short: 'Thu' },
  { value: 'FRI', label: 'Friday', short: 'Fri' },
  { value: 'SAT', label: 'Saturday', short: 'Sat' },
  { value: 'SUN', label: 'Sunday', short: 'Sun' },
]

export const DURATION_PRESETS = [30, 45, 60]

export function localDate() {
  const now = new Date()
  const offset = now.getTimezoneOffset()
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10)
}

export function addDaysToDate(date, days) {
  const value = new Date(`${date}T12:00:00`)
  value.setDate(value.getDate() + days)
  return value.toISOString().slice(0, 10)
}

export function dateFromTimestamp(timestamp) {
  if (!timestamp) return localDate()
  return new Date(timestamp).toLocaleDateString('en-CA')
}

export function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${date}T12:00:00`))
}

export function formatFullDate(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00`))
}

export function formatShortDate(date) {
  if (!date) return ''
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(`${date}T12:00:00`),
  )
}

export function formatWeekday(date) {
  if (!date) return ''
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(`${date}T12:00:00`))
}

export function formatTimeLabel(time) {
  if (!time) return ''
  const [hour, minute] = time.split(':').map(Number)
  const period = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 === 0 ? 12 : hour % 12
  return `${displayHour}:${String(minute).padStart(2, '0')} ${period}`
}

export function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const remaining = minutes % 60
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`
}

export function formatMinutes(minutes) {
  const value = Math.max(0, Math.round(Number(minutes) || 0))
  if (value < 60) return `${value} min`
  const hours = Math.floor(value / 60)
  const remaining = value % 60
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`
}

export function timeToMinutes(time) {
  if (!time) return 0
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

export function minutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)))
  const hours = Math.floor(clamped / 60)
  const minutes = clamped % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function greetingForNow() {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning.'
  if (hour < 17) return 'Good afternoon.'
  return 'Good evening.'
}

export function emptyTask() {
  return {
    title: '',
    description: '',
    estimatedMinutes: '45',
    remainingMinutes: '45',
    priority: 'MEDIUM',
    deadline: '',
    deadlineTime: '',
    category: '',
  }
}

export function emptyWeeklySlot(weekday = 'MON') {
  return { weekday, startTime: '09:00', endTime: '12:00' }
}

export function normalizeWeeklySlots(slots) {
  return (slots ?? [])
    .filter((slot) => slot?.weekday && slot?.startTime && slot?.endTime)
    .map((slot) => ({
      weekday: slot.weekday,
      startTime: slot.startTime,
      endTime: slot.endTime,
    }))
}

export function buildPreferencesPayload(preferences, overrides = {}) {
  const merged = { ...preferences, ...overrides }
  return {
    timezone: String(merged.timezone || 'UTC').trim() || 'UTC',
    focusMinutes: Number(merged.focusMinutes) || 45,
    breakMinutes: Number.isFinite(Number(merged.breakMinutes)) ? Number(merged.breakMinutes) : 10,
    allowSplitTasks: merged.allowSplitTasks !== false,
    preferredStartTime: merged.preferredStartTime || null,
    preferredEndTime: merged.preferredEndTime || null,
    planningHorizonDays: Number(merged.planningHorizonDays) || 7,
    weeklyAvailability: normalizeWeeklySlots(merged.weeklyAvailability),
  }
}

export function taskDeadlineLabel(task, { includeYear = false } = {}) {
  if (!task?.deadlineDate) return 'No deadline'
  const dateLabel = includeYear ? formatFullDate(task.deadlineDate) : formatShortDate(task.deadlineDate)
  const timeLabel = formatTimeLabel(task.deadlineTime)
  return timeLabel ? `${dateLabel} at ${timeLabel}` : dateLabel
}

export function taskDurationLabel(task) {
  return `${task.remainingMinutes} min left`
}
