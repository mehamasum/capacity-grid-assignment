import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Alert, Button } from '@mui/material'
import { translate } from './i18n'

type Props = {
  locale?: string
  children: ReactNode
}

type State = {
  hasError: boolean
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CapacityGrid render error:', error, info.componentStack)
  }

  render() {
    if (this.state.hasError) {
      const locale = this.props.locale ?? 'en'
      return (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => this.setState({ hasError: false })}
            >
              {translate(locale, 'app.reload')}
            </Button>
          }
        >
          {translate(locale, 'app.errorBoundaryTitle')}
        </Alert>
      )
    }

    return this.props.children
  }
}
