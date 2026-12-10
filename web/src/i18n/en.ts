export const en = {
  'app.title': 'Team capacity',
  'app.range': '{from} to {to}',
  'app.errorBoundaryTitle': 'Something went wrong while rendering the capacity grid.',
  'app.reload': 'Reload',

  'toolbar.sectionLabel': 'Capacity filters and week navigation',
  'toolbar.weekNavigationLabel': 'Week navigation',
  'toolbar.prevWeek': 'Prev week',
  'toolbar.nextWeek': 'Next week',
  'toolbar.presetsLabel': 'Range length presets',
  'toolbar.presetWeeks': '{weeks}w',
  'toolbar.fromLabel': 'From',
  'toolbar.toLabel': 'To',
  'toolbar.reset': 'Reset',
  'toolbar.filterPeopleLabel': 'Filter people',
  'toolbar.filterPeoplePlaceholder': 'Search name…',
  'toolbar.overAllocatedOnly': 'Over-allocated only',
  'toolbar.conflictMessage':
    "Another manager updated this person's hours. Refresh to load the latest capacity.",
  'toolbar.refresh': 'Refresh',

  'summary.showingOneWeek':
    'Showing {count} week ({from} to {to}) · {filtered} of {total} people · ',
  'summary.showingManyWeeks':
    'Showing {count} weeks ({from} to {to}) · {filtered} of {total} people · ',
  'summary.overAllocatedCount': '{count} over-allocated',

  'range.missingDates': 'Select both start and end dates.',
  'range.invalidOrder': 'Start date must be on or before end date.',

  'grid.loading': 'Loading capacity…',
  'grid.empty': 'No people match the current filter.',
  'grid.retry': 'Retry',
  'grid.tableContainerLabel': 'Team capacity table',
  'grid.tableLabel': 'Team capacity grid',
  'grid.personColumn': 'Person',

  'row.overBadge': 'Over',
  'row.hoursPerWeekEdit': '{hours}h / wk · Edit',
  'row.editScreenReader': 'weekly hours for {name}',
  'row.weeklyHoursInputLabel': 'Weekly hours for {name}',
  'row.saving': 'Saving…',
  'row.save': 'Save',
  'row.cancel': 'Cancel',
  'row.validationRange': 'Enter a number between 0 and {max}.',
  'row.cellHours': '{allocated}h / {capacity}h',
  'row.zeroCap': '0h cap',
  'row.overDetail': '+{over}h over ({percent}%)',
  'row.overZeroCapDetail': '+{over}h over (0h cap)',
  'row.utilization': '{percent}%',

  'api.loadFailed': 'Failed to load capacity',
  'api.updateFailed': 'Failed to update weekly hours',
} as const

export type TranslationKey = keyof typeof en
