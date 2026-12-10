import type { CapacityResponse, PersonResponse } from './types'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export type FetchCapacityOptions = {
  signal?: AbortSignal
  q?: string
  overAllocatedOnly?: boolean
  limit?: number
  offset?: number
}

async function extractErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.trim().length > 0) {
      return body.error
    }
  } catch {
    // Ignore non-JSON error payloads and fall back to status text.
  }
  return response.statusText ? `${fallback} (${response.statusText})` : fallback
}

export async function fetchCapacity(
  from: string,
  to: string,
  options: FetchCapacityOptions = {},
): Promise<CapacityResponse> {
  const params = new URLSearchParams({ from, to })
  if (options.q && options.q.trim().length > 0) {
    params.set('q', options.q.trim())
  }
  if (options.overAllocatedOnly) {
    params.set('overAllocatedOnly', 'true')
  }
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit))
  }
  if (options.offset !== undefined) {
    params.set('offset', String(options.offset))
  }

  const response = await fetch(`/api/capacity?${params.toString()}`, {
    signal: options.signal,
  })
  if (!response.ok) {
    throw new ApiError(
      await extractErrorMessage(response, 'Failed to load capacity'),
      response.status,
    )
  }
  return (await response.json()) as CapacityResponse
}

export async function updatePersonWeeklyHours(
  personId: number,
  weeklyHours: number,
  expectedWeeklyHours?: number,
): Promise<PersonResponse> {
  const payload =
    expectedWeeklyHours !== undefined
      ? { weeklyHours, expectedWeeklyHours }
      : { weeklyHours }

  const response = await fetch(`/api/people/${personId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    throw new ApiError(
      await extractErrorMessage(response, 'Failed to update weekly hours'),
      response.status,
    )
  }
  return (await response.json()) as PersonResponse
}
