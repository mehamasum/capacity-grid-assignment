import type { CellCapacityStatus } from './types'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Parses a YYYY-MM-DD calendar date into a UTC Date without local timezone shift.
 */
export function parseIsoDateUtc(isoDate: string): Date {
  if (!ISO_DATE_RE.test(isoDate)) {
    throw new Error(`Invalid ISO date: ${isoDate}`)
  }
  const [year, month, day] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCFullYear(year)
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${isoDate}`)
  }
  return date
}

/**
 * Formats a UTC Date back into YYYY-MM-DD.
 */
export function formatIsoDateUtc(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * Shifts a YYYY-MM-DD date by a whole number of calendar days using UTC math.
 */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const date = parseIsoDateUtc(isoDate)
  date.setUTCDate(date.getUTCDate() + deltaDays)
  return formatIsoDateUtc(date)
}

/**
 * Formats a Monday-Sunday week column header using Intl.DateTimeFormat in UTC.
 */
export function formatWeekRangeLabel(
  startIso: string,
  endIso: string,
  locale = 'en',
): string {
  const start = parseIsoDateUtc(startIso)
  const end = parseIsoDateUtc(endIso)
  const monthDayFormatter = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
  const dayFormatter = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    timeZone: 'UTC',
  })

  const startLabel = monthDayFormatter.format(start)
  const endLabel =
    start.getUTCMonth() === end.getUTCMonth()
      ? dayFormatter.format(end)
      : monthDayFormatter.format(end)
  return `${startLabel} – ${endLabel}`
}

/**
 * Formats fractional or integer hours without trailing ".00" noise.
 */
export function formatHours(hours: number): string {
  const rounded = Math.round(hours * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '')
}

/**
 * Evaluates whether a cell is over-allocated, guarding against zero weekly capacity.
 */
export function getCellCapacityStatus(
  allocatedHours: number,
  weeklyHours: number,
): CellCapacityStatus {
  const overByHours = Math.max(0, Math.round((allocatedHours - weeklyHours) * 100) / 100)
  const isOverAllocated = allocatedHours > weeklyHours
  const utilizationPercent =
    weeklyHours > 0 ? Math.round((allocatedHours / weeklyHours) * 100) : null

  return {
    isOverAllocated,
    overByHours,
    utilizationPercent,
  }
}
