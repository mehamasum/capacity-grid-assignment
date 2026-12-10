import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { en, type TranslationKey } from './en'

const DEFAULT_LOCALE = 'en' as const

const TRANSLATIONS: Record<string, Record<TranslationKey, string>> = {
  en,
}

let currentActiveLocale: string = DEFAULT_LOCALE

export function getActiveLocale(): string {
  return currentActiveLocale
}

export function resolveLocale(preferred?: string): string {
  if (!preferred) return DEFAULT_LOCALE
  const primary = preferred.split('-')[0].toLowerCase()
  return primary in TRANSLATIONS ? primary : DEFAULT_LOCALE
}

export function translate(
  locale: string,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const bundle = TRANSLATIONS[locale] ?? TRANSLATIONS[DEFAULT_LOCALE]
  const template = bundle[key] ?? TRANSLATIONS[DEFAULT_LOCALE][key]
  if (!params) return template

  return template.replace(/\{(\w+)\}/g, (_, token: string) =>
    token in params ? String(params[token]) : `{${token}}`,
  )
}

type I18nContextValue = {
  locale: string
  t: (key: TranslationKey, params?: Record<string, string | number>) => string
}

const I18nContext = createContext<I18nContextValue>({
  locale: DEFAULT_LOCALE,
  t: (key, params) => translate(DEFAULT_LOCALE, key, params),
})

type ProviderProps = {
  locale?: string
  children: ReactNode
}

export function I18nProvider({ locale, children }: ProviderProps) {
  const browserLocale =
    typeof navigator !== 'undefined' ? navigator.language : DEFAULT_LOCALE
  const resolvedLocale = resolveLocale(locale ?? browserLocale)

  useEffect(() => {
    currentActiveLocale = resolvedLocale
    if (typeof document !== 'undefined') {
      document.documentElement.lang = resolvedLocale
    }
  }, [resolvedLocale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: resolvedLocale,
      t: (key, params) => translate(resolvedLocale, key, params),
    }),
    [resolvedLocale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useTranslation(): I18nContextValue {
  return useContext(I18nContext)
}
