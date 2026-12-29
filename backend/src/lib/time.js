export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidTimeZone(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function dateAtMidnightUTC(dateString) {
  return new Date(`${dateString}T00:00:00.000Z`);
}

export function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function addDays(dateString, days) {
  const date = dateAtMidnightUTC(dateString);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function compareDateStrings(a, b) {
  return a.localeCompare(b);
}

export function weekdayIndex(dateString) {
  return dateAtMidnightUTC(dateString).getUTCDay();
}

export function weekdayKey(dateString) {
  return WEEKDAYS[weekdayIndex(dateString)];
}

function partsInTimeZone(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return formatter.formatToParts(date).reduce((parts, part) => {
    if (part.type !== 'literal') parts[part.type] = part.value;
    return parts;
  }, {});
}

export function getTimeZoneOffsetMs(date, timeZone = 'UTC') {
  if (!timeZone || timeZone === 'UTC') return 0;
  const parts = partsInTimeZone(date, timeZone);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - date.getTime();
}

export function zonedDateTimeToUtc(dateString, timeString, timeZone = 'UTC') {
  const [year, month, day] = dateString.split('-').map(Number);
  const [hours, minutes] = timeString.split(':').map(Number);
  const targetLocalAsUtc = Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
  if (!timeZone || timeZone === 'UTC') return new Date(targetLocalAsUtc);

  let guess = targetLocalAsUtc - getTimeZoneOffsetMs(new Date(targetLocalAsUtc), timeZone);
  const adjustedOffset = getTimeZoneOffsetMs(new Date(guess), timeZone);
  guess = targetLocalAsUtc - adjustedOffset;
  return new Date(guess);
}

export function formatTimeInTimeZone(date, timeZone = 'UTC') {
  if (!(date instanceof Date)) date = new Date(date);
  if (!timeZone || timeZone === 'UTC') {
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  }
  const parts = partsInTimeZone(date, timeZone);
  return `${parts.hour}:${parts.minute}`;
}

export function formatDateInTimeZone(date, timeZone = 'UTC') {
  if (!(date instanceof Date)) date = new Date(date);
  if (!timeZone || timeZone === 'UTC') return date.toISOString().slice(0, 10);
  const parts = partsInTimeZone(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function normalizeDeadline(deadline, deadlineTime, timeZone = 'UTC') {
  if (!deadline) return null;
  if (typeof deadline !== 'string') return new Date(deadline);
  if (deadline.includes('T')) return new Date(deadline);
  const time = deadlineTime && TIME_PATTERN.test(deadlineTime) ? deadlineTime : '23:59';
  return zonedDateTimeToUtc(deadline, time, timeZone);
}

export function isOverdue(deadline, now = new Date()) {
  if (!deadline) return false;
  const value = deadline instanceof Date ? deadline : new Date(deadline);
  return !Number.isNaN(value.getTime()) && value.getTime() < now.getTime();
}

export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}
