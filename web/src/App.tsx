import { useState } from 'react'
import { Box, Container, CssBaseline, ThemeProvider, Typography, createTheme } from '@mui/material'
import { CapacityGrid } from './CapacityGrid'
import { ErrorBoundary } from './ErrorBoundary'
import { I18nProvider, useTranslation } from './i18n'

// The default range the grid loads. Widen or shift it from the UI toolbar.
const INITIAL_FROM = '2025-12-29'
const INITIAL_TO = '2026-01-16'

const theme = createTheme({
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontWeight: 500,
        },
      },
    },
    MuiChip: {
      defaultProps: {
        size: 'small',
      },
      styleOverrides: {
        sizeSmall: {
          height: 22,
          fontSize: '0.75rem',
          fontWeight: 600,
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: {
          fontSize: '0.875rem',
        },
      },
    },
  },
})

function TeamCapacityPage() {
  const [range, setRange] = useState({ from: INITIAL_FROM, to: INITIAL_TO })
  const { locale, t } = useTranslation()

  return (
    <Container component="main" maxWidth="xl" sx={{ py: 4 }}>
      <Box component="header" sx={{ mb: 2 }}>
        <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>
          {t('app.title')}
        </Typography>
        <Typography variant="body2" color="text.secondary" className="range">
          {t('app.range', { from: range.from, to: range.to })}
        </Typography>
      </Box>
      <ErrorBoundary locale={locale}>
        <CapacityGrid
          from={range.from}
          to={range.to}
          onRangeChange={(from, to) => setRange({ from, to })}
        />
      </ErrorBoundary>
    </Container>
  )
}

export function App() {
  return (
    <I18nProvider>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <TeamCapacityPage />
      </ThemeProvider>
    </I18nProvider>
  )
}
