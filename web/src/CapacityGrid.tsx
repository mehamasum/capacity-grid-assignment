import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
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
import { fetchCapacity, updatePersonWeeklyHours } from './api'
import { formatWeekRangeLabel, shiftIsoDate } from './dateUtils'
import { PersonRow } from './PersonRow'
import type { CapacityResponse } from './types'

const WEEK_STEP_DAYS = 7
const DEFAULT_ROWS_PER_PAGE = 25

type Props = {
  from: string
  to: string
  onRangeChange?: (nextFrom: string, nextTo: string) => void
}

export function CapacityGrid({ from, to, onRangeChange }: Props) {
  const [activeRange, setActiveRange] = useState({ from, to })
  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const [rangeError, setRangeError] = useState<string | null>(null)

  const [data, setData] = useState<CapacityResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const [searchQuery, setSearchQuery] = useState('')
  const [overAllocatedOnly, setOverAllocatedOnly] = useState(false)
  const [page, setPage] = useState(0)
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS_PER_PAGE)

  const [editingPersonId, setEditingPersonId] = useState<number | null>(null)
  const [savingPersonId, setSavingPersonId] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    setActiveRange({ from, to })
    setDraftFrom(from)
    setDraftTo(to)
    setRangeError(null)
  }, [from, to])

  const commitRange = useCallback(
    (nextFrom: string, nextTo: string) => {
      setActiveRange({ from: nextFrom, to: nextTo })
      setDraftFrom(nextFrom)
      setDraftTo(nextTo)
      setRangeError(null)
      setPage(0)
      onRangeChange?.(nextFrom, nextTo)
    },
    [onRangeChange],
  )

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)

    fetchCapacity(activeRange.from, activeRange.to, controller.signal)
      .then((response) => {
        setData(response)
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
  }, [activeRange.from, activeRange.to, reloadToken])

  const handleShiftWeeks = (deltaWeeks: number) => {
    const deltaDays = deltaWeeks * WEEK_STEP_DAYS
    commitRange(
      shiftIsoDate(activeRange.from, deltaDays),
      shiftIsoDate(activeRange.to, deltaDays),
    )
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

  const handleStartEdit = (personId: number) => {
    setEditingPersonId(personId)
    setSaveError(null)
  }

  const handleCancelEdit = () => {
    setEditingPersonId(null)
    setSaveError(null)
  }

  const handleSaveWeeklyHours = async (personId: number, weeklyHours: number) => {
    setSavingPersonId(personId)
    setSaveError(null)

    try {
      const updated = await updatePersonWeeklyHours(personId, weeklyHours)
      // Patch local row state from the authoritative PATCH response rather than
      // refetching all 500+ rows; allocations do not depend on weeklyHours.
      setData((current) => {
        if (!current) return current
        return {
          ...current,
          people: current.people.map((person) =>
            person.id === updated.id ? { ...person, weeklyHours: updated.weeklyHours } : person,
          ),
        }
      })
      setEditingPersonId(null)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update weekly hours'
      setSaveError(message)
    } finally {
      setSavingPersonId(null)
    }
  }

  const overAllocatedCount = useMemo(() => {
    if (!data) return 0
    return data.people.filter((person) =>
      person.allocatedHours.some((allocated) => allocated > person.weeklyHours),
    ).length
  }, [data])

  const filteredPeople = useMemo(() => {
    if (!data) return []
    const normalizedQuery = searchQuery.trim().toLowerCase()
    return data.people.filter((person) => {
      if (normalizedQuery && !person.name.toLowerCase().includes(normalizedQuery)) {
        return false
      }
      if (
        overAllocatedOnly &&
        !person.allocatedHours.some((allocated) => allocated > person.weeklyHours)
      ) {
        return false
      }
      return true
    })
  }, [data, searchQuery, overAllocatedOnly])

  const paginatedPeople = useMemo(() => {
    const startIndex = page * rowsPerPage
    return filteredPeople.slice(startIndex, startIndex + rowsPerPage)
  }, [filteredPeople, page, rowsPerPage])

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1.5}
          sx={{
            alignItems: { xs: 'stretch', md: 'center' },
            justifyContent: 'space-between',
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <Button variant="outlined" size="small" onClick={() => handleShiftWeeks(-1)}>
              Prev week
            </Button>
            <Button variant="outlined" size="small" onClick={() => handleShiftWeeks(1)}>
              Next week
            </Button>
            <TextField
              label="From"
              type="date"
              size="small"
              value={draftFrom}
              onChange={(event) => handleDateInputChange(event.target.value, draftTo)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label="To"
              type="date"
              size="small"
              value={draftTo}
              onChange={(event) => handleDateInputChange(draftFrom, event.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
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
            />
          </Stack>
        </Stack>

        {rangeError && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            {rangeError}
          </Alert>
        )}

        {data && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            Showing {data.weeks.length} {data.weeks.length === 1 ? 'week' : 'weeks'} ({data.from} to{' '}
            {data.to}) · {filteredPeople.length} of {data.people.length} people ·{' '}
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
            <Button color="inherit" size="small" onClick={() => setReloadToken((count) => count + 1)}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {loading && !data ? (
        <Stack direction="row" spacing={1.5} role="status" sx={{ py: 4, alignItems: 'center' }}>
          <CircularProgress size={20} />
          <Typography variant="body2" color="text.secondary">
            Loading capacity…
          </Typography>
        </Stack>
      ) : data && filteredPeople.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="body2" color="text.secondary">
            No people match the current filter.
          </Typography>
        </Paper>
      ) : data ? (
        <Paper variant="outlined">
          <TableContainer sx={{ maxHeight: '70vh', opacity: loading ? 0.65 : 1 }}>
            <Table size="small" stickyHeader aria-label="Team capacity grid">
              <TableHead>
                <TableRow>
                  <TableCell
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
                    Person
                  </TableCell>
                  {data.weeks.map((week) => (
                    <TableCell key={week.start} sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>
                      <Box>{formatWeekRangeLabel(week.start, week.end)}</Box>
                      <Typography variant="caption" color="text.secondary">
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
            count={filteredPeople.length}
            page={page}
            rowsPerPage={rowsPerPage}
            rowsPerPageOptions={[25, 50, 100]}
            onPageChange={(_event, nextPage) => setPage(nextPage)}
            onRowsPerPageChange={(event) => {
              setRowsPerPage(Number(event.target.value))
              setPage(0)
            }}
          />
        </Paper>
      ) : null}
    </Stack>
  )
}
