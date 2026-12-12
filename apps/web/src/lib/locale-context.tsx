import { createContext, useContext } from 'react'
import type { Locale } from './i18n'

export const LocaleContext = createContext<Locale>('zh')

export function useLocale(): Locale {
  return useContext(LocaleContext)
}
