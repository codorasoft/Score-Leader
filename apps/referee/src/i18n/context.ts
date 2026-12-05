import { createContext, use } from 'react'
import { translate, type Language, type Translate } from './translate.ts'

export interface Localization {
  language: Language
  t: Translate
  toggle: () => void
}

export const LocalizationContext = createContext<Localization>({
  language: 'ar',
  t: (key, params) => translate('ar', key, params),
  toggle: () => {},
})

export const useLocalization = (): Localization => use(LocalizationContext)
