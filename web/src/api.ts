import { getActiveLocale, translate } from './i18n'
import type { CapacityResponse, PersonResponse } from './types'

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export type FetchCapacityOptions = {
  signal?: AbortSignal
  q?: string
  overAllocatedOnly?: boolean
  limit?: number
  offset?: number
}

async function extractErrorDetails(
  response: Response,
  fallback: string,
): Promise<{ message: string; code?: string }> {
  try {
    const body = (await response.json()) as { error?: unknown; code?: unknown }
    const code = typeof body.code === 'string' ? body.code : undefined
    if (typeof body.error === 'string' && body.error.trim().length > 0) {
      return { message: body.error, code }
    }
    return { message: fallback, code }
  } catch {
    // Ignore non-JSON error payloads and fall back to status text.
  }
  return {
    message: response.statusText ? `${fallback} (${response.statusText})` : fallback,
  }
}

export async function fetchCapacity(
  from: string,
  to: string,
  options: FetchCapacityOptions = {},
): Promise<CapacityResponse> {
  const locale = getActiveLocale()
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
    headers: { 'Accept-Language': locale },
  })
  if (!response.ok) {
    const details = await extractErrorDetails(response, translate(locale, 'api.loadFailed'))
    throw new ApiError(details.message, response.status, details.code)
  }
  return (await response.json()) as CapacityResponse
}

export async function updatePersonWeeklyHours(
  personId: number,
  weeklyHours: number,
  expectedWeeklyHours?: number,
): Promise<PersonResponse> {
  const locale = getActiveLocale()
  const payload =
    expectedWeeklyHours !== undefined
      ? { weeklyHours, expectedWeeklyHours }
      : { weeklyHours }

  const response = await fetch(`/api/people/${personId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': locale,
    },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const details = await extractErrorDetails(response, translate(locale, 'api.updateFailed'))
    throw new ApiError(details.message, response.status, details.code)
  }
  return (await response.json()) as PersonResponse
}
