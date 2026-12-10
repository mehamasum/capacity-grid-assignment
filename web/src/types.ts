export type WeekSummary = {
  start: string
  end: string
}

export type PersonCapacity = {
  id: number
  name: string
  weeklyHours: number
  allocatedHours: number[]
}

export type CapacityResponse = {
  from: string
  to: string
  totalPeople?: number
  filteredPeople?: number
  overAllocatedPeople?: number
  weeks: WeekSummary[]
  people: PersonCapacity[]
}

export type PersonResponse = {
  id: number
  name: string
  weeklyHours: number
}

export type CellCapacityStatus = {
  isOverAllocated: boolean
  overByHours: number
  utilizationPercent: number | null
}
