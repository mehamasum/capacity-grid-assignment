import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CapacityGrid } from '../CapacityGrid'
import { shiftIsoDate } from '../dateUtils'
import type { CapacityResponse } from '../types'

function buildLargeCapacityDataset(personCount: number, weekCount: number): CapacityResponse {
  const startDate = '2025-06-02'
  const weeks = Array.from({ length: weekCount }, (_, weekIndex) => {
    const start = shiftIsoDate(startDate, weekIndex * 7)
    const end = shiftIsoDate(start, 6)
    return { start, end }
  })

  const people = Array.from({ length: personCount }, (_, personIndex) => {
    const id = personIndex + 1
    const isOver = id % 10 === 0
    const allocatedHours = Array.from({ length: weekCount }, (_, weekIndex) =>
      isOver && weekIndex === 0 ? 48 : 32,
    )
    return {
      id,
      name: `Scale Person ${id}`,
      weeklyHours: 40,
      allocatedHours,
    }
  })

  return {
    from: weeks[0].start,
    to: weeks[weeks.length - 1].end,
    weeks,
    people,
  }
}

describe('CapacityGrid scale', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders, filters, and updates a 3000-person x 104-week (312k cell) dataset responsively', async () => {
    const largeDataset = buildLargeCapacityDataset(3000, 104)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(largeDataset), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 2999, name: 'Scale Person 2999', weeklyHours: 24 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const startTime = performance.now()
    render(<CapacityGrid from="2025-06-02" to="2027-05-24" />)

    expect(await screen.findByText('Scale Person 1')).toBeInTheDocument()
    const renderElapsedMs = performance.now() - startTime
    expect(renderElapsedMs).toBeLessThan(5000)

    // Pagination caps rendered DOM rows to 25 while tracking all 3,000 people and 300 over-allocated.
    expect(screen.getByText(/Showing 104 weeks/i)).toHaveTextContent(
      '3,000 of 3,000 people · 300 over-allocated',
    )
    expect(screen.queryByText('Scale Person 26')).not.toBeInTheDocument()

    // Filter across 3,000 people to jump to row #2999 and lower their capacity below 32h.
    fireEvent.change(screen.getByLabelText('Filter people'), {
      target: { value: 'Scale Person 2999' },
    })
    expect(await screen.findByText('Scale Person 2999')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: /edit weekly hours for scale person 2999/i }),
    )
    fireEvent.change(screen.getByLabelText('Weekly hours for Scale Person 2999'), {
      target: { value: '24' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(screen.getByText(/Showing 104 weeks/i)).toHaveTextContent('301 over-allocated')
    })
  })
})
