import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  Stack,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import { formatHours, getCellCapacityStatus } from './dateUtils'
import type { PersonCapacity } from './types'

const MAX_WEEKLY_HOURS = 168

type Props = {
  person: PersonCapacity
  isEditing: boolean
  isSaving: boolean
  saveError: string | null
  onStartEdit: (personId: number) => void
  onCancelEdit: () => void
  onSaveWeeklyHours: (personId: number, weeklyHours: number) => Promise<void>
}

export function PersonRow({
  person,
  isEditing,
  isSaving,
  saveError,
  onStartEdit,
  onCancelEdit,
  onSaveWeeklyHours,
}: Props) {
  const [draftHours, setDraftHours] = useState(String(person.weeklyHours))
  const [validationError, setValidationError] = useState<string | null>(null)
  const editButtonRef = useRef<HTMLButtonElement | null>(null)
  const wasEditingRef = useRef(false)

  useEffect(() => {
    if (isEditing) {
      setDraftHours(String(person.weeklyHours))
      setValidationError(null)
    } else if (wasEditingRef.current) {
      editButtonRef.current?.focus()
    }
    wasEditingRef.current = isEditing
  }, [isEditing, person.weeklyHours])

  const rowHasOverAllocation = person.allocatedHours.some(
    (allocated) => allocated > person.weeklyHours,
  )

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const parsed = Number(draftHours)
    if (
      draftHours.trim() === '' ||
      !Number.isFinite(parsed) ||
      parsed < 0 ||
      parsed > MAX_WEEKLY_HOURS
    ) {
      setValidationError(`Enter a number between 0 and ${MAX_WEEKLY_HOURS}.`)
      return
    }
    setValidationError(null)
    await onSaveWeeklyHours(person.id, parsed)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !isSaving) {
      onCancelEdit()
    }
  }

  const displayedError = validationError ?? saveError
  const errorAlertId = `person-hours-error-${person.id}`

  return (
    <TableRow
      hover
      data-person-id={person.id}
      sx={{
        '& > th, & > td': { verticalAlign: 'top' },
      }}
    >
      <TableCell
        component="th"
        scope="row"
        sx={{
          position: 'sticky',
          left: 0,
          zIndex: 1,
          minWidth: 240,
          bgcolor: 'background.paper',
          borderRight: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Stack spacing={0.75}>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {person.name}
            </Typography>
            {rowHasOverAllocation && (
              <Chip label="Over" color="error" variant="outlined" />
            )}
          </Stack>

          {!isEditing ? (
            <Box>
              <Button
                ref={editButtonRef}
                size="small"
                variant="outlined"
                onClick={() => onStartEdit(person.id)}
                aria-label={`Edit weekly hours for ${person.name}`}
                sx={{
                  height: 24,
                  px: 1,
                  borderRadius: 999,
                  fontSize: '0.75rem',
                  lineHeight: 1,
                  minWidth: 0,
                }}
              >
                {formatHours(person.weeklyHours)}h / wk · Edit
              </Button>
            </Box>
          ) : (
            <Box component="form" onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <TextField
                  size="small"
                  type="number"
                  value={draftHours}
                  disabled={isSaving}
                  autoFocus
                  onChange={(event) => {
                    setDraftHours(event.target.value)
                    if (validationError) setValidationError(null)
                  }}
                  slotProps={{
                    htmlInput: {
                      min: 0,
                      max: MAX_WEEKLY_HOURS,
                      step: 0.5,
                      'aria-label': `Weekly hours for ${person.name}`,
                      'aria-invalid': Boolean(displayedError),
                      'aria-describedby': displayedError ? errorAlertId : undefined,
                    },
                  }}
                  sx={{
                    width: 88,
                    '& .MuiInputBase-root': { height: 30, fontSize: '0.8125rem' },
                  }}
                />
                <Button
                  type="submit"
                  size="small"
                  variant="contained"
                  disabled={isSaving}
                  sx={{ height: 30, fontSize: '0.75rem', px: 1.25, minWidth: 0 }}
                >
                  {isSaving ? 'Saving…' : 'Save'}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={isSaving}
                  onClick={onCancelEdit}
                  sx={{ height: 30, fontSize: '0.75rem', px: 1.25, minWidth: 0 }}
                >
                  Cancel
                </Button>
              </Stack>
              {displayedError && (
                <Alert id={errorAlertId} severity="error" sx={{ mt: 0.75, py: 0, px: 1, fontSize: '0.75rem' }}>
                  {displayedError}
                </Alert>
              )}
            </Box>
          )}
        </Stack>
      </TableCell>

      {person.allocatedHours.map((allocated, weekIndex) => {
        const status = getCellCapacityStatus(allocated, person.weeklyHours)
        const capacityLabel = `${formatHours(person.weeklyHours)}h`
        const allocatedLabel = `${formatHours(allocated)}h`

        let detailLabel = '0h cap'
        if (status.isOverAllocated) {
          detailLabel =
            status.utilizationPercent !== null
              ? `+${formatHours(status.overByHours)}h over (${status.utilizationPercent}%)`
              : `+${formatHours(status.overByHours)}h over (0h cap)`
        } else if (status.utilizationPercent !== null) {
          detailLabel = `${status.utilizationPercent}%`
        }

        return (
          <TableCell
            key={weekIndex}
            data-overallocated={status.isOverAllocated ? 'true' : 'false'}
            sx={{
              minWidth: 130,
              fontVariantNumeric: 'tabular-nums',
              bgcolor: status.isOverAllocated ? 'rgba(211, 47, 47, 0.08)' : 'transparent',
              boxShadow: status.isOverAllocated ? 'inset 3px 0 0 #d32f2f' : 'none',
            }}
          >
            <Typography
              variant="body2"
              color={status.isOverAllocated ? 'error.dark' : 'text.primary'}
              sx={{ fontWeight: status.isOverAllocated ? 700 : 500 }}
            >
              {allocatedLabel} / {capacityLabel}
            </Typography>
            <Typography
              variant="caption"
              color={status.isOverAllocated ? 'error.main' : 'text.secondary'}
              sx={{ display: 'block', fontWeight: status.isOverAllocated ? 600 : 400 }}
            >
              {detailLabel}
            </Typography>
          </TableCell>
        )
      })}
    </TableRow>
  )
}
