import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '../ErrorBoundary'
import { I18nProvider, resolveLocale, translate, useTranslation } from '../i18n'

function LocaleProbe() {
  const { locale, t } = useTranslation()
  return (
    <div data-locale={locale}>
      {t('row.cellHours', { allocated: 40, capacity: 35 })}
    </div>
  )
}

function ExplodingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('render boom')
  }
  return <div>Healthy child</div>
}

describe('i18n and ErrorBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('resolves supported locales with fallback to en and interpolates placeholders', () => {
    expect(resolveLocale('en-US')).toBe('en')
    expect(resolveLocale('fr-FR')).toBe('en')
    expect(resolveLocale(undefined)).toBe('en')

    expect(translate('en', 'range.invalidOrder')).toBe(
      'Start date must be on or before end date.',
    )
    expect(
      translate('en', 'row.overDetail', { over: 5, percent: 114 }),
    ).toBe('+5h over (114%)')
  })

  it('provides locale context and sets document lang', () => {
    render(
      <I18nProvider locale="en-GB">
        <LocaleProbe />
      </I18nProvider>,
    )

    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByText('40h / 35h')).toHaveAttribute('data-locale', 'en')
  })

  it('catches rendering errors in ErrorBoundary with a translated fallback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    render(
      <ErrorBoundary locale="en">
        <ExplodingChild shouldThrow />
      </ErrorBoundary>,
    )

    expect(
      screen.getByText('Something went wrong while rendering the capacity grid.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })
})
