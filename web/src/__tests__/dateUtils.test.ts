import { describe, expect, it } from 'vitest'
import {
  formatHours,
  formatWeekRangeLabel,
  getCellCapacityStatus,
  parseIsoDateUtc,
  shiftIsoDate,
} from '../dateUtils'

describe('dateUtils', () => {
  it('shifts ISO dates across month and year boundaries without timezone drift', () => {
    expect(shiftIsoDate('2025-12-29', 7)).toBe('2026-01-05')
    expect(shiftIsoDate('2026-01-05', -7)).toBe('2025-12-29')
  })

  it('rejects impossible calendar dates and avoids 2-digit year 1900s coercion', () => {
    expect(() => parseIsoDateUtc('2026-02-30')).toThrow()
    expect(parseIsoDateUtc('0002-01-01').getUTCFullYear()).toBe(2)
  })

  it('formats week labels across same-month and cross-month spans', () => {
    expect(formatWeekRangeLabel('2025-12-29', '2026-01-04')).toBe('Dec 29 – Jan 4')
    expect(formatWeekRangeLabel('2026-01-05', '2026-01-11')).toBe('Jan 5 – 11')
  })

  it('formats integer and fractional hours cleanly', () => {
    expect(formatHours(40)).toBe('40')
    expect(formatHours(37.5)).toBe('37.5')
    expect(formatHours(0.25)).toBe('0.25')
  })

  it('guards zero capacity and uses strict greater-than for over-allocation', () => {
    expect(getCellCapacityStatus(40, 40)).toEqual({
      isOverAllocated: false,
      overByHours: 0,
      utilizationPercent: 100,
    })
    expect(getCellCapacityStatus(45, 40)).toEqual({
      isOverAllocated: true,
      overByHours: 5,
      utilizationPercent: 113,
    })
    expect(getCellCapacityStatus(20, 0)).toEqual({
      isOverAllocated: true,
      overByHours: 20,
      utilizationPercent: null,
    })
    expect(getCellCapacityStatus(0, 0)).toEqual({
      isOverAllocated: false,
      overByHours: 0,
      utilizationPercent: null,
    })
  })
})
