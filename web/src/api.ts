import type { CapacityResponse, PersonResponse } from './types'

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
  signal?: AbortSignal,
): Promise<CapacityResponse> {
  const params = new URLSearchParams({ from, to })
  const response = await fetch(`/api/capacity?${params.toString()}`, { signal })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, 'Failed to load capacity'))
  }
  return (await response.json()) as CapacityResponse
}

export async function updatePersonWeeklyHours(
  personId: number,
  weeklyHours: number,
): Promise<PersonResponse> {
  const response = await fetch(`/api/people/${personId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weeklyHours }),
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, 'Failed to update weekly hours'))
  }
  return (await response.json()) as PersonResponse
}
