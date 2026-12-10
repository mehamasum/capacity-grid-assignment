import { useState } from 'react'
import { Box, Container, CssBaseline, ThemeProvider, Typography, createTheme } from '@mui/material'
import { CapacityGrid } from './CapacityGrid'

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

export function App() {
  const [range, setRange] = useState({ from: INITIAL_FROM, to: INITIAL_TO })

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Container component="main" maxWidth="xl" sx={{ py: 4 }}>
        <Box component="header" sx={{ mb: 2 }}>
          <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>
            Team capacity
          </Typography>
          <Typography variant="body2" color="text.secondary" className="range">
            {range.from} to {range.to}
          </Typography>
        </Box>
        <CapacityGrid
          from={range.from}
          to={range.to}
          onRangeChange={(from, to) => setRange({ from, to })}
        />
      </Container>
    </ThemeProvider>
  )
}
