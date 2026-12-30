import { Icon } from './Icon.jsx'
import { WEEKDAYS, emptyWeeklySlot, timeToMinutes } from '../lib/format.js'

function extraSlotForDay(daySlots) {
  const candidates = [
    ['13:00', '15:00'],
    ['16:00', '18:00'],
    ['18:00', '20:00'],
    ['07:00', '09:00'],
  ]
  const existing = new Set(daySlots.map((slot) => `${slot.startTime}-${slot.endTime}`))
  const found = candidates.find(([start, end]) => !existing.has(`${start}-${end}`))
  return found ?? ['20:00', '21:00']
}

export function WeeklyAvailabilityEditor({ slots, onChange, idPrefix = 'weekly' }) {
  function getDaySlots(weekday) {
    return slots
      .map((slot, index) => ({ ...slot, index }))
      .filter((slot) => slot.weekday === weekday)
  }

  function toggleDay(weekday) {
    const daySlots = getDaySlots(weekday)
    if (daySlots.length) {
      onChange(slots.filter((slot) => slot.weekday !== weekday))
      return
    }
    onChange([...slots, emptyWeeklySlot(weekday)])
  }

  function updateSlot(index, field, value) {
    onChange(slots.map((slot, slotIndex) => (
      slotIndex === index ? { ...slot, [field]: value } : slot
    )))
  }

  function addSlot(weekday, daySlots) {
    const [startTime, endTime] = extraSlotForDay(daySlots)
    onChange([...slots, { weekday, startTime, endTime }])
  }

  function removeSlot(index) {
    onChange(slots.filter((_, slotIndex) => slotIndex !== index))
  }

  return (
    <div className="weekly-editor">
      {WEEKDAYS.map((day) => {
        const daySlots = getDaySlots(day.value)
        const enabled = daySlots.length > 0
        return (
          <div className={`weekly-day ${enabled ? 'is-enabled' : ''}`} key={day.value}>
            <label className="weekly-day-toggle">
              <input
                type="checkbox"
                checked={enabled}
                onChange={() => toggleDay(day.value)}
                aria-label={`Study on ${day.label}`}
              />
              <span className="checkbox-mark" aria-hidden="true">
                {enabled && <Icon name="check" size={13} />}
              </span>
              <span className="weekly-day-name">{day.label}</span>
            </label>
            {enabled ? (
              <div className="weekly-day-slots">
                {daySlots.map((slot, slotNumber) => {
                  const invalid = timeToMinutes(slot.endTime) <= timeToMinutes(slot.startTime)
                  return (
                    <div className="weekly-slot" key={`${day.value}-${slot.index}`}>
                      <div className="weekly-slot-times">
                        <label className="sr-only" htmlFor={`${idPrefix}-${day.value}-${slotNumber}-start`}>
                          {day.label} start time {slotNumber + 1}
                        </label>
                        <input
                          id={`${idPrefix}-${day.value}-${slotNumber}-start`}
                          type="time"
                          value={slot.startTime}
                          onChange={(event) => updateSlot(slot.index, 'startTime', event.target.value)}
                        />
                        <span aria-hidden="true">to</span>
                        <label className="sr-only" htmlFor={`${idPrefix}-${day.value}-${slotNumber}-end`}>
                          {day.label} end time {slotNumber + 1}
                        </label>
                        <input
                          id={`${idPrefix}-${day.value}-${slotNumber}-end`}
                          type="time"
                          value={slot.endTime}
                          onChange={(event) => updateSlot(slot.index, 'endTime', event.target.value)}
                        />
                      </div>
                      {daySlots.length > 1 ? (
                        <button
                          type="button"
                          className="icon-button subtle"
                          onClick={() => removeSlot(slot.index)}
                          aria-label={`Remove ${day.label} time range ${slotNumber + 1}`}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      ) : null}
                      {invalid ? <span className="field-error">End time needs to be after start time.</span> : null}
                    </div>
                  )
                })}
                <button type="button" className="text-action" onClick={() => addSlot(day.value, daySlots)}>
                  <Icon name="plus" size={14} /> Add another time
                </button>
              </div>
            ) : (
              <span className="weekly-day-rest">Rest day</span>
            )}
          </div>
        )
      })}
    </div>
  )
}
