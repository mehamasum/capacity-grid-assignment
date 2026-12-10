import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import { ApiError, fetchCapacity, updatePersonWeeklyHours } from './api'
import { formatWeekRangeLabel, shiftIsoDate } from './dateUtils'
import { PersonRow } from './PersonRow'
import type { CapacityResponse } from './types'

const WEEK_STEP_DAYS = 7
const DEFAULT_ROWS_PER_PAGE = 25
const RANGE_PRESET_WEEKS = [3, 6, 12] as const

const TOOLBAR_CONTROL_SX = {
  height: 36,
  '& .MuiInputBase-root': {
    height: 36,
    fontSize: '0.875rem',
  },
} as const

type Props = {
  from: string
  to: string
  onRangeChange?: (nextFrom: string, nextTo: string) => void
}

export function CapacityGrid({ from, to, onRangeChange }: Props) {
  const initialRangeRef = useRef({ from, to })
  const [activeRange, setActiveRange] = useState({ from, to })
  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const [rangeError, setRangeError] = useState<string | null>(null)

  const [data, setData] = useState<CapacityResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [overAllocatedOnly, setOverAllocatedOnly] = useState(false)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS_PER_PAGE)
  const [serverQuery, setServerQuery] = useState({
    page: 0,
    rowsPerPage: DEFAULT_ROWS_PER_PAGE,
    q: '',
    overAllocatedOnly: false,
  })

  const [editingPersonId, setEditingPersonId] = useState<number | null>(null)
  const [savingPersonId, setSavingPersonId] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveConflict, setSaveConflict] = useState(false)
  const patchSeqRef = useRef(0)
  const patchOverridesRef = useRef(new Map<number, { weeklyHours: number; patchSeq: number }>())
  const serverPaginatedRef = useRef(false)

  const isServerPaginated = data?.filteredPeople !== undefined

  useEffect(() => {
    setActiveRange({ from, to })
    setDraftFrom(from)
    setDraftTo(to)
    setRangeError(null)
  }, [from, to])

  useEffect(() => {
    if (!isServerPaginated) {
      setDebouncedQuery(searchQuery)
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery)
    }, 150)
    return () => window.clearTimeout(timer)
  }, [searchQuery, isServerPaginated])

  useEffect(() => {
    if (!serverPaginatedRef.current) {
      return
    }
    setServerQuery((current) => {
      if (
        current.page === page &&
        current.rowsPerPage === rowsPerPage &&
        current.q === debouncedQuery &&
        current.overAllocatedOnly === overAllocatedOnly
      ) {
        return current
      }
      return { page, rowsPerPage, q: debouncedQuery, overAllocatedOnly }
    })
  }, [page, rowsPerPage, debouncedQuery, overAllocatedOnly])

  const commitRange = useCallback(
    (nextFrom: string, nextTo: string) => {
      setActiveRange({ from: nextFrom, to: nextTo })
      setDraftFrom(nextFrom)
      setDraftTo(nextTo)
      setRangeError(null)
      setPage(0)
      if (serverPaginatedRef.current) {
        setServerQuery((current) => (current.page === 0 ? current : { ...current, page: 0 }))
      }
      onRangeChange?.(nextFrom, nextTo)
    },
    [onRangeChange],
  )

  useEffect(() => {
    const controller = new AbortController()
    const fetchStartPatchSeq = patchSeqRef.current
    setLoading(true)
    setLoadError(null)

    fetchCapacity(activeRange.from, activeRange.to, {
      signal: controller.signal,
      limit: serverQuery.rowsPerPage,
      offset: serverQuery.page * serverQuery.rowsPerPage,
      q: serverQuery.q || undefined,
      overAllocatedOnly: serverQuery.overAllocatedOnly || undefined,
    })
      .then((response) => {
        serverPaginatedRef.current = response.filteredPeople !== undefined
        // Re-apply any PATCH that committed while this GET was already in flight so
        // navigating weeks mid-save cannot overwrite newer capacity with a stale snapshot.
        const newerOverrides = new Map<number, number>()
        for (const [id, entry] of patchOverridesRef.current.entries()) {
          if (entry.patchSeq > fetchStartPatchSeq) {
            newerOverrides.set(id, entry.weeklyHours)
          }
        }
        const reconciled =
          newerOverrides.size === 0
            ? response
            : {
                ...response,
                people: response.people.map((person) => {
                  const patchedHours = newerOverrides.get(person.id)
                  return patchedHours !== undefined
                    ? { ...person, weeklyHours: patchedHours }
                    : person
                }),
              }
        setData(reconciled)
        setLoading(false)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        const message = error instanceof Error ? error.message : 'Failed to load capacity'
        setLoadError(message)
        setLoading(false)
      })

    return () => controller.abort()
  }, [activeRange.from, activeRange.to, reloadToken, serverQuery])

  const handleShiftWeeks = (deltaWeeks: number) => {
    const deltaDays = deltaWeeks * WEEK_STEP_DAYS
    commitRange(
      shiftIsoDate(activeRange.from, deltaDays),
      shiftIsoDate(activeRange.to, deltaDays),
    )
  }

  const handleSelectPresetWeeks = (weekCount: number) => {
    commitRange(activeRange.from, shiftIsoDate(activeRange.from, weekCount * WEEK_STEP_DAYS - 1))
  }

  const handleResetRange = () => {
    commitRange(initialRangeRef.current.from, initialRangeRef.current.to)
  }

  const handleDateInputChange = (nextFrom: string, nextTo: string) => {
    setDraftFrom(nextFrom)
    setDraftTo(nextTo)

    if (!nextFrom || !nextTo) {
      setRangeError('Select both start and end dates.')
      return
    }
    if (nextFrom > nextTo) {
      setRangeError('Start date must be on or before end date.')
      return
    }
    commitRange(nextFrom, nextTo)
  }

  const handleStartEdit = useCallback((personId: number) => {
    setEditingPersonId(personId)
    setSaveError(null)
    setSaveConflict(false)
  }, [])

  const handleCancelEdit = useCallback(() => {
    setEditingPersonId(null)
    setSaveError(null)
    setSaveConflict(false)
  }, [])

  const handleSaveWeeklyHours = useCallback(
    async (personId: number, weeklyHours: number) => {
      setSavingPersonId(personId)
      setSaveError(null)
      setSaveConflict(false)

      const currentPerson = data?.people.find((person) => person.id === personId)

      try {
        const updated = await updatePersonWeeklyHours(
          personId,
          weeklyHours,
          currentPerson?.weeklyHours,
        )
        patchSeqRef.current += 1
        patchOverridesRef.current.set(updated.id, {
          weeklyHours: updated.weeklyHours,
          patchSeq: patchSeqRef.current,
        })
        // Patch local row state from the authoritative PATCH response rather than
        // refetching all rows; allocations do not depend on weeklyHours.
        setData((current) => {
          if (!current) return current
          let overDelta = 0
          const updatedPeople = current.people.map((person) => {
            if (person.id !== updated.id) return person
            const wasOver = person.allocatedHours.some((hours) => hours > person.weeklyHours)
            const isNowOver = person.allocatedHours.some((hours) => hours > updated.weeklyHours)
            overDelta = (isNowOver ? 1 : 0) - (wasOver ? 1 : 0)
            return { ...person, weeklyHours: updated.weeklyHours }
          })
          return {
            ...current,
            overAllocatedPeople:
              current.overAllocatedPeople !== undefined
                ? Math.max(0, current.overAllocatedPeople + overDelta)
                : undefined,
            people: updatedPeople,
          }
        })
        setEditingPersonId(null)
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to update weekly hours'
        setSaveError(message)
        setSaveConflict(error instanceof ApiError && error.status === 409)
      } finally {
        setSavingPersonId(null)
      }
    },
    [data?.people],
  )

  const overAllocatedIds = useMemo(() => {
    const ids = new Set<number>()
    if (!data) return ids
    for (const person of data.people) {
      if (person.allocatedHours.some((allocated) => allocated > person.weeklyHours)) {
        ids.add(person.id)
      }
    }
    return ids
  }, [data])

  const filteredPeople = useMemo(() => {
    if (!data) return []
    if (isServerPaginated) return data.people

    const normalizedQuery = searchQuery.trim().toLowerCase()
    return data.people.filter((person) => {
      if (normalizedQuery && !person.name.toLowerCase().includes(normalizedQuery)) {
        return false
      }
      if (overAllocatedOnly && !overAllocatedIds.has(person.id)) {
        return false
      }
      return true
    })
  }, [data, isServerPaginated, searchQuery, overAllocatedOnly, overAllocatedIds])

  const paginatedPeople = useMemo(() => {
    if (isServerPaginated) return filteredPeople
    const startIndex = page * rowsPerPage
    return filteredPeople.slice(startIndex, startIndex + rowsPerPage)
  }, [isServerPaginated, filteredPeople, page, rowsPerPage])

  const totalPeopleCount = data?.totalPeople ?? data?.people.length ?? 0
  const filteredPeopleCount = data?.filteredPeople ?? filteredPeople.length
  const overAllocatedCount = data?.overAllocatedPeople ?? overAllocatedIds.size

  const isDefaultRange =
    activeRange.from === initialRangeRef.current.from &&
    activeRange.to === initialRangeRef.current.to

  return (
    <Stack spacing={2}>
      <Paper
        component="section"
        aria-label="Capacity filters and week navigation"
        variant="outlined"
        sx={{ p: 2 }}
      >
        <Stack
          direction={{ xs: 'column', lg: 'row' }}
          spacing={1.5}
          sx={{
            alignItems: { xs: 'stretch', lg: 'center' },
            justifyContent: 'space-between',
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <ButtonGroup
              size="small"
              variant="outlined"
              aria-label="Week navigation"
              sx={{ '& .MuiButton-root': { height: 36, fontSize: '0.875rem', px: 1.5 } }}
            >
              <Button onClick={() => handleShiftWeeks(-1)}>Prev week</Button>
              <Button onClick={() => handleShiftWeeks(1)}>Next week</Button>
            </ButtonGroup>

            <ButtonGroup
              size="small"
              variant="outlined"
              aria-label="Range length presets"
              sx={{ '& .MuiButton-root': { height: 36, fontSize: '0.875rem', px: 1.25 } }}
            >
              {RANGE_PRESET_WEEKS.map((weeks) => (
                <Button
                  key={weeks}
                  variant={data?.weeks.length === weeks ? 'contained' : 'outlined'}
                  onClick={() => handleSelectPresetWeeks(weeks)}
                >
                  {weeks}w
                </Button>
              ))}
            </ButtonGroup>

            <TextField
              label="From"
              type="date"
              size="small"
              value={draftFrom}
              onChange={(event) => handleDateInputChange(event.target.value, draftTo)}
              slotProps={{
                inputLabel: { shrink: true },
                htmlInput: { 'aria-describedby': rangeError ? 'capacity-range-error' : undefined },
              }}
              sx={TOOLBAR_CONTROL_SX}
            />
            <TextField
              label="To"
              type="date"
              size="small"
              value={draftTo}
              onChange={(event) => handleDateInputChange(draftFrom, event.target.value)}
              slotProps={{
                inputLabel: { shrink: true },
                htmlInput: { 'aria-describedby': rangeError ? 'capacity-range-error' : undefined },
              }}
              sx={TOOLBAR_CONTROL_SX}
            />

            <Button
              size="small"
              variant="text"
              disabled={isDefaultRange}
              onClick={handleResetRange}
              sx={{ height: 36, fontSize: '0.875rem', px: 1.25 }}
            >
              Reset
            </Button>
          </Stack>

          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <TextField
              label="Filter people"
              size="small"
              placeholder="Search name…"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                setPage(0)
              }}
              sx={TOOLBAR_CONTROL_SX}
            />
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  checked={overAllocatedOnly}
                  onChange={(event) => {
                    setOverAllocatedOnly(event.target.checked)
                    setPage(0)
                  }}
                />
              }
              label="Over-allocated only"
              slotProps={{ typography: { variant: 'body2' } }}
              sx={{ ml: 0 }}
            />
          </Stack>
        </Stack>

        {rangeError && (
          <Alert id="capacity-range-error" severity="warning" sx={{ mt: 1.5 }}>
            {rangeError}
          </Alert>
        )}

        {saveConflict && (
          <Alert
            severity="warning"
            sx={{ mt: 1.5 }}
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  setSaveConflict(false)
                  setSaveError(null)
                  setEditingPersonId(null)
                  setReloadToken((count) => count + 1)
                }}
              >
                Refresh
              </Button>
            }
          >
            Another manager updated this person&apos;s hours. Refresh to load the latest capacity.
          </Alert>
        )}

        {data && (
          <Typography
            variant="body2"
            color="text.secondary"
            aria-live="polite"
            aria-atomic="true"
            sx={{ mt: 1.5 }}
          >
            Showing {data.weeks.length} {data.weeks.length === 1 ? 'week' : 'weeks'} ({data.from} to{' '}
            {data.to}) · {filteredPeopleCount} of {totalPeopleCount} people ·{' '}
            <Box
              component="span"
              sx={{
                color: overAllocatedCount > 0 ? 'error.main' : 'text.secondary',
                fontWeight: overAllocatedCount > 0 ? 600 : 400,
              }}
            >
              {overAllocatedCount} over-allocated
            </Box>
          </Typography>
        )}
      </Paper>

      {loadError && (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => setReloadToken((count) => count + 1)}
            >
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {loading && !data ? (
        <Stack
          direction="row"
          spacing={1.5}
          role="status"
          aria-live="polite"
          sx={{ py: 4, alignItems: 'center' }}
        >
          <CircularProgress size={20} aria-hidden="true" />
          <Typography variant="body2" color="text.secondary">
            Loading capacity…
          </Typography>
        </Stack>
      ) : data && paginatedPeople.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="body2" color="text.secondary">
            No people match the current filter.
          </Typography>
        </Paper>
      ) : data ? (
        <Paper variant="outlined">
          <TableContainer
            tabIndex={0}
            aria-label="Team capacity table"
            aria-busy={loading}
            sx={{ maxHeight: '70vh', opacity: loading ? 0.65 : 1 }}
          >
            <Table size="small" stickyHeader aria-label="Team capacity grid">
              <TableHead>
                <TableRow>
                  <TableCell
                    component="th"
                    scope="col"
                    sx={{
                      position: 'sticky',
                      left: 0,
                      zIndex: 3,
                      bgcolor: 'background.paper',
                      borderRight: '1px solid',
                      borderColor: 'divider',
                      fontWeight: 700,
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      Person
                    </Typography>
                  </TableCell>
                  {data.weeks.map((week) => (
                    <TableCell
                      key={week.start}
                      component="th"
                      scope="col"
                      sx={{ whiteSpace: 'nowrap' }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {formatWeekRangeLabel(week.start, week.end)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {week.start}
                      </Typography>
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {paginatedPeople.map((person) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    isEditing={editingPersonId === person.id}
                    isSaving={savingPersonId === person.id}
                    saveError={editingPersonId === person.id ? saveError : null}
                    onStartEdit={handleStartEdit}
                    onCancelEdit={handleCancelEdit}
                    onSaveWeeklyHours={handleSaveWeeklyHours}
                  />
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          <TablePagination
            component="div"
            count={filteredPeopleCount}
            page={page}
            rowsPerPage={rowsPerPage}
            rowsPerPageOptions={[25, 50, 100]}
            onPageChange={(_event, nextPage) => setPage(nextPage)}
            onRowsPerPageChange={(event) => {
              setRowsPerPage(Number(event.target.value))
              setPage(0)
            }}
            sx={{
              borderTop: '1px solid',
              borderColor: 'divider',
              '& .MuiTablePagination-selectLabel, & .MuiTablePagination-displayedRows': {
                fontSize: '0.875rem',
              },
            }}
          />
        </Paper>
      ) : null}
    </Stack>
  )
}
