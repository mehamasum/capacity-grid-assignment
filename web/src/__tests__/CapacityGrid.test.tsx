import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CapacityGrid } from '../CapacityGrid'
import type { CapacityResponse } from '../types'

const SAMPLE_CAPACITY: CapacityResponse = {
  from: '2025-12-29',
  to: '2026-01-18',
  weeks: [
    { start: '2025-12-29', end: '2026-01-04' },
    { start: '2026-01-05', end: '2026-01-11' },
    { start: '2026-01-12', end: '2026-01-18' },
  ],
  people: [
    { id: 1, name: 'Ana Ferreira', weeklyHours: 40, allocatedHours: [40, 0, 30] },
    { id: 4, name: 'Dee Okafor', weeklyHours: 40, allocatedHours: [0, 45, 40] },
    { id: 5, name: 'Eli Nakamura', weeklyHours: 0, allocatedHours: [0, 20, 0] },
  ],
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('CapacityGrid', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders rows, week headers, and highlights over-allocated cells including 0h capacity', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(SAMPLE_CAPACITY))
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)

    expect(screen.getByRole('status')).toHaveTextContent(/loading capacity/i)
    expect(await screen.findByText('Ana Ferreira')).toBeInTheDocument()

    expect(screen.getByText('Dec 29 – Jan 4')).toBeInTheDocument()
    expect(screen.getByText('Jan 5 – 11')).toBeInTheDocument()

    const anaRow = screen.getByText('Ana Ferreira').closest('tr')!
    const anaCells = within(anaRow).getAllByRole('cell')
    expect(anaCells[0]).toHaveAttribute('data-overallocated', 'false')
    expect(anaCells[0]).toHaveTextContent('40h / 40h')

    const deeRow = screen.getByText('Dee Okafor').closest('tr')!
    const deeCells = within(deeRow).getAllByRole('cell')
    expect(deeCells[1]).toHaveAttribute('data-overallocated', 'true')
    expect(deeCells[1]).toHaveTextContent('+5h over (113%)')

    const eliRow = screen.getByText('Eli Nakamura').closest('tr')!
    const eliCells = within(eliRow).getAllByRole('cell')
    expect(eliCells[1]).toHaveAttribute('data-overallocated', 'true')
    expect(eliCells[1]).toHaveTextContent('+20h over (0h cap)')
    expect(eliRow).not.toHaveTextContent('NaN')
    expect(eliRow).not.toHaveTextContent('Infinity')
  })

  it('navigates backward/forward by week and updates date range inputs', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => jsonResponse(SAMPLE_CAPACITY))
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Ferreira')

    fireEvent.click(screen.getByRole('button', { name: /next week/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/capacity?from=2026-01-05&to=2026-01-23',
        expect.any(Object),
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /prev week/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/capacity?from=2025-12-29&to=2026-01-16',
        expect.any(Object),
      )
    })

    const toInput = screen.getByLabelText('To')
    fireEvent.change(toInput, { target: { value: '2026-01-30' } })
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/capacity?from=2025-12-29&to=2026-01-30',
        expect.any(Object),
      )
    })
  })

  it('updates capacity and recalculates over-allocation after a successful PATCH', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(SAMPLE_CAPACITY))
      .mockResolvedValueOnce(
        jsonResponse({ id: 1, name: 'Ana Ferreira', weeklyHours: 35 }),
      )
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Ferreira')

    fireEvent.click(screen.getByRole('button', { name: /edit weekly hours for ana ferreira/i }))

    const input = screen.getByLabelText('Weekly hours for Ana Ferreira')
    fireEvent.change(input, { target: { value: '35' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/people/1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weeklyHours: 35 }),
      })
    })

    const anaRow = screen.getByText('Ana Ferreira').closest('tr')!
    const anaCells = within(anaRow).getAllByRole('cell')
    expect(anaCells[0]).toHaveAttribute('data-overallocated', 'true')
    expect(anaCells[0]).toHaveTextContent('40h / 35h')
    expect(anaCells[0]).toHaveTextContent('+5h over (114%)')
  })

  it('shows an error and keeps committed numbers honest when PATCH fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(SAMPLE_CAPACITY))
      .mockResolvedValueOnce(
        jsonResponse({ error: 'database unavailable' }, 500),
      )
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Ferreira')

    fireEvent.click(screen.getByRole('button', { name: /edit weekly hours for ana ferreira/i }))
    const input = screen.getByLabelText('Weekly hours for Ana Ferreira')
    fireEvent.change(input, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('database unavailable')

    const anaRow = screen.getByText('Ana Ferreira').closest('tr')!
    const anaCells = within(anaRow).getAllByRole('cell')
    expect(anaCells[0]).toHaveAttribute('data-overallocated', 'false')
    expect(anaCells[0]).toHaveTextContent('40h / 40h')
  })

  it('supports keyboard Escape focus restoration and accessible validation attributes', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(SAMPLE_CAPACITY))
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Ferreira')

    const columnHeaders = screen.getAllByRole('columnheader')
    expect(columnHeaders[0]).toHaveAttribute('scope', 'col')
    expect(screen.getByText('Ana Ferreira').closest('th')).toHaveAttribute('scope', 'row')

    const editButton = screen.getByRole('button', { name: /edit weekly hours for ana ferreira/i })
    fireEvent.click(editButton)

    const input = screen.getByLabelText('Weekly hours for Ana Ferreira')
    fireEvent.change(input, { target: { value: '-5' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Enter a number between 0 and 168.')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', alert.id)

    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByLabelText('Weekly hours for Ana Ferreira')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /edit weekly hours for ana ferreira/i }),
    ).toHaveFocus()
  })

  it('preserves a completed PATCH when an overlapping GET resolves afterward', async () => {
    let resolvePatch!: (value: Response) => void
    let resolveNextGet!: (value: Response) => void

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(SAMPLE_CAPACITY))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolvePatch = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveNextGet = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Ferreira')

    fireEvent.click(screen.getByRole('button', { name: /edit weekly hours for ana ferreira/i }))
    fireEvent.change(screen.getByLabelText('Weekly hours for Ana Ferreira'), {
      target: { value: '35' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    // Navigate while PATCH is still in flight, then resolve PATCH before the stale GET.
    fireEvent.click(screen.getByRole('button', { name: /next week/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))

    resolvePatch(jsonResponse({ id: 1, name: 'Ana Ferreira', weeklyHours: 35 }))
    await waitFor(() => {
      const anaRow = screen.getByText('Ana Ferreira').closest('tr')!
      expect(within(anaRow).getAllByRole('cell')[0]).toHaveTextContent('40h / 35h')
    })

    // Resolve the overlapping GET with stale weeklyHours=40; UI must still reflect 35h.
    resolveNextGet(jsonResponse(SAMPLE_CAPACITY))
    await waitFor(() => {
      const anaRow = screen.getByText('Ana Ferreira').closest('tr')!
      expect(within(anaRow).getAllByRole('cell')[0]).toHaveTextContent('40h / 35h')
    })
  })
})
