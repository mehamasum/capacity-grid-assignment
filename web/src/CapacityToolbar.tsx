import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useTranslation } from './i18n'

const RANGE_PRESET_WEEKS = [3, 6, 12] as const

const TOOLBAR_CONTROL_SX = {
  height: 36,
  '& .MuiInputBase-root': {
    height: 36,
    fontSize: '0.875rem',
  },
} as const

type Props = {
  draftFrom: string
  draftTo: string
  activeWeekCount: number | undefined
  isDefaultRange: boolean
  rangeError: string | null
  saveConflict: boolean
  searchQuery: string
  overAllocatedOnly: boolean
  summary: {
    weekCount: number
    from: string
    to: string
    filteredPeopleCount: number
    totalPeopleCount: number
    overAllocatedCount: number
  } | null
  onShiftWeeks: (deltaWeeks: number) => void
  onSelectPresetWeeks: (weeks: number) => void
  onDateInputChange: (nextFrom: string, nextTo: string) => void
  onResetRange: () => void
  onSearchChange: (nextQuery: string) => void
  onOverAllocatedToggle: (checked: boolean) => void
  onRefreshConflict: () => void
}

export function CapacityToolbar({
  draftFrom,
  draftTo,
  activeWeekCount,
  isDefaultRange,
  rangeError,
  saveConflict,
  searchQuery,
  overAllocatedOnly,
  summary,
  onShiftWeeks,
  onSelectPresetWeeks,
  onDateInputChange,
  onResetRange,
  onSearchChange,
  onOverAllocatedToggle,
  onRefreshConflict,
}: Props) {
  const { locale, t } = useTranslation()
  const numberFormatter = new Intl.NumberFormat(locale)

  return (
    <Paper
      component="section"
      aria-label={t('toolbar.sectionLabel')}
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
            aria-label={t('toolbar.weekNavigationLabel')}
            sx={{ '& .MuiButton-root': { height: 36, fontSize: '0.875rem', px: 1.5 } }}
          >
            <Button onClick={() => onShiftWeeks(-1)}>{t('toolbar.prevWeek')}</Button>
            <Button onClick={() => onShiftWeeks(1)}>{t('toolbar.nextWeek')}</Button>
          </ButtonGroup>

          <ButtonGroup
            size="small"
            variant="outlined"
            aria-label={t('toolbar.presetsLabel')}
            sx={{ '& .MuiButton-root': { height: 36, fontSize: '0.875rem', px: 1.25 } }}
          >
            {RANGE_PRESET_WEEKS.map((weeks) => (
              <Button
                key={weeks}
                variant={activeWeekCount === weeks ? 'contained' : 'outlined'}
                onClick={() => onSelectPresetWeeks(weeks)}
              >
                {t('toolbar.presetWeeks', { weeks })}
              </Button>
            ))}
          </ButtonGroup>

          <TextField
            label={t('toolbar.fromLabel')}
            type="date"
            size="small"
            value={draftFrom}
            onChange={(event) => onDateInputChange(event.target.value, draftTo)}
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput: { 'aria-describedby': rangeError ? 'capacity-range-error' : undefined },
            }}
            sx={TOOLBAR_CONTROL_SX}
          />
          <TextField
            label={t('toolbar.toLabel')}
            type="date"
            size="small"
            value={draftTo}
            onChange={(event) => onDateInputChange(draftFrom, event.target.value)}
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
            onClick={onResetRange}
            sx={{ height: 36, fontSize: '0.875rem', px: 1.25 }}
          >
            {t('toolbar.reset')}
          </Button>
        </Stack>

        <Stack
          direction="row"
          spacing={1.5}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <TextField
            label={t('toolbar.filterPeopleLabel')}
            size="small"
            placeholder={t('toolbar.filterPeoplePlaceholder')}
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            sx={TOOLBAR_CONTROL_SX}
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={overAllocatedOnly}
                onChange={(event) => onOverAllocatedToggle(event.target.checked)}
              />
            }
            label={t('toolbar.overAllocatedOnly')}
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
            <Button color="inherit" size="small" onClick={onRefreshConflict}>
              {t('toolbar.refresh')}
            </Button>
          }
        >
          {t('toolbar.conflictMessage')}
        </Alert>
      )}

      {summary && (
        <Typography
          variant="body2"
          color="text.secondary"
          aria-live="polite"
          aria-atomic="true"
          sx={{ mt: 1.5 }}
        >
          {t(
            summary.weekCount === 1 ? 'summary.showingOneWeek' : 'summary.showingManyWeeks',
            {
              count: summary.weekCount,
              from: summary.from,
              to: summary.to,
              filtered: numberFormatter.format(summary.filteredPeopleCount),
              total: numberFormatter.format(summary.totalPeopleCount),
            },
          )}
          <Box
            component="span"
            sx={{
              color: summary.overAllocatedCount > 0 ? 'error.main' : 'text.secondary',
              fontWeight: summary.overAllocatedCount > 0 ? 600 : 400,
            }}
          >
            {t('summary.overAllocatedCount', {
              count: numberFormatter.format(summary.overAllocatedCount),
            })}
          </Box>
        </Typography>
      )}
    </Paper>
  )
}
