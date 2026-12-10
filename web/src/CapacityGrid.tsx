import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  CircularProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Typography,
} from '@mui/material'
import { ApiError, fetchCapacity, updatePersonWeeklyHours } from './api'
import { CapacityToolbar } from './CapacityToolbar'
import { formatWeekRangeLabel, shiftIsoDate } from './dateUtils'
import { useTranslation } from './i18n'
import { PersonRow } from './PersonRow'
import type { CapacityResponse } from './types'

const WEEK_STEP_DAYS = 7
const DEFAULT_ROWS_PER_PAGE = 25
const SEARCH_DEBOUNCE_MS = 250

type PatchOverride = {
  weeklyHours: number
  patchSeq: number
}

type Props = {
  from: string
  to: string
  onRangeChange?: (nextFrom: string, nextTo: string) => void
}

function reconcilePatchedCapacity(
  response: CapacityResponse,
  overridesByPerson: Map<number, PatchOverride>,
  fetchStartPatchSeq: number,
): CapacityResponse {
  const newerOverrides = new Map<number, number>()
  for (const [id, entry] of overridesByPerson.entries()) {
    if (entry.patchSeq > fetchStartPatchSeq) {
      newerOverrides.set(id, entry.weeklyHours)
    }
  }
  if (newerOverrides.size === 0) {
    return response
  }

  let overDelta = 0
  const people = response.people.map((person) => {
    const patchedHours = newerOverrides.get(person.id)
    if (patchedHours === undefined) return person

    const wasOver = person.allocatedHours.some((hours) => hours > person.weeklyHours)
    const isNowOver = person.allocatedHours.some((hours) => hours > patchedHours)
    overDelta += (isNowOver ? 1 : 0) - (wasOver ? 1 : 0)
    return { ...person, weeklyHours: patchedHours }
  })

  return {
    ...response,
    overAllocatedPeople:
      response.overAllocatedPeople !== undefined
        ? Math.max(0, response.overAllocatedPeople + overDelta)
        : undefined,
    people,
  }
}

export function CapacityGrid({ from, to, onRangeChange }: Props) {
  const { locale, t } = useTranslation()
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

  const dataRef = useRef<CapacityResponse | null>(null)
  dataRef.current = data
  const patchSeqRef = useRef(0)
  const patchOverridesRef = useRef(new Map<number, PatchOverride>())

  const isServerPaginated = data?.filteredPeople !== undefined

  useEffect(() => {
    setActiveRange((current) => {
      if (current.from === from && current.to === to) {
        return current
      }
      setPage(0)
      if (dataRef.current?.filteredPeople !== undefined) {
        setServerQuery((prev) => (prev.page === 0 ? prev : { ...prev, page: 0 }))
      }
      return { from, to }
    })
    setDraftFrom(from)
    setDraftTo(to)
    setRangeError(null)
  }, [from, to])

  useEffect(() => {
    if (searchQuery === debouncedQuery) {
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery)
      setPage(0)
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [searchQuery, debouncedQuery])

  useEffect(() => {
    if (!isServerPaginated) {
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
  }, [page, rowsPerPage, debouncedQuery, overAllocatedOnly, isServerPaginated])

  const commitRange = useCallback(
    (nextFrom: string, nextTo: string) => {
      setActiveRange({ from: nextFrom, to: nextTo })
      setDraftFrom(nextFrom)
      setDraftTo(nextTo)
      setRangeError(null)
      setPage(0)
      if (dataRef.current?.filteredPeople !== undefined) {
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
        const reconciled = reconcilePatchedCapacity(
          response,
          patchOverridesRef.current,
          fetchStartPatchSeq,
        )
        setData(reconciled)
        setLoading(false)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        const message = error instanceof Error ? error.message : t('api.loadFailed')
        setLoadError(message)
        setLoading(false)
      })

    return () => controller.abort()
  }, [activeRange.from, activeRange.to, reloadToken, serverQuery, t])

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
      setRangeError(t('range.missingDates'))
      return
    }
    if (nextFrom > nextTo) {
      setRangeError(t('range.invalidOrder'))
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

  const handleSaveWeeklyHours = useCallback(async (personId: number, weeklyHours: number) => {
    setSavingPersonId(personId)
    setSaveError(null)
    setSaveConflict(false)

    const currentPerson = dataRef.current?.people.find((person) => person.id === personId)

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
      const message = error instanceof Error ? error.message : t('api.updateFailed')
      setSaveError(message)
      setSaveConflict(error instanceof ApiError && error.status === 409)
    } finally {
      setSavingPersonId(null)
    }
  }, [t])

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

    const normalizedQuery = debouncedQuery.trim().toLowerCase()
    return data.people.filter((person) => {
      if (normalizedQuery && !person.name.toLowerCase().includes(normalizedQuery)) {
        return false
      }
      if (overAllocatedOnly && !overAllocatedIds.has(person.id)) {
        return false
      }
      return true
    })
  }, [data, isServerPaginated, debouncedQuery, overAllocatedOnly, overAllocatedIds])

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
      <CapacityToolbar
        draftFrom={draftFrom}
        draftTo={draftTo}
        activeWeekCount={data?.weeks.length}
        isDefaultRange={isDefaultRange}
        rangeError={rangeError}
        saveConflict={saveConflict}
        searchQuery={searchQuery}
        overAllocatedOnly={overAllocatedOnly}
        summary={
          data
            ? {
                weekCount: data.weeks.length,
                from: data.from,
                to: data.to,
                filteredPeopleCount,
                totalPeopleCount,
                overAllocatedCount,
              }
            : null
        }
        onShiftWeeks={handleShiftWeeks}
        onSelectPresetWeeks={handleSelectPresetWeeks}
        onDateInputChange={handleDateInputChange}
        onResetRange={handleResetRange}
        onSearchChange={setSearchQuery}
        onOverAllocatedToggle={(checked) => {
          setOverAllocatedOnly(checked)
          setPage(0)
        }}
        onRefreshConflict={() => {
          setSaveConflict(false)
          setSaveError(null)
          setEditingPersonId(null)
          setReloadToken((count) => count + 1)
        }}
      />

      {loadError && (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => setReloadToken((count) => count + 1)}
            >
              {t('grid.retry')}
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
            {t('grid.loading')}
          </Typography>
        </Stack>
      ) : data && paginatedPeople.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="body2" color="text.secondary">
            {t('grid.empty')}
          </Typography>
        </Paper>
      ) : data ? (
        <Paper variant="outlined">
          <TableContainer
            tabIndex={0}
            aria-label={t('grid.tableContainerLabel')}
            aria-busy={loading}
            sx={{ maxHeight: '70vh', opacity: loading ? 0.65 : 1 }}
          >
            <Table size="small" stickyHeader aria-label={t('grid.tableLabel')}>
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
                      {t('grid.personColumn')}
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
                        {formatWeekRangeLabel(week.start, week.end, locale)}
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
