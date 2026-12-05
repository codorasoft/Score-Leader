import type { Settings } from '../ports.ts'
import { ar } from './ar.ts'
import { en } from './en.ts'

export type Language = 'ar' | 'en'
export type Key = keyof typeof en
type PluralForm = 'one' | 'two' | 'few' | 'many' | 'other'

/**
 * The plural rules of the two languages, from Unicode's CLDR. Hermes has no Intl.PluralRules, which i18next needs.
 * Zero is left out: the app says nothing when there is nothing to count.
 */
export function pluralForm(language: Language, count: number): PluralForm {
  if (language === 'en') return count === 1 ? 'one' : 'other'
  if (count === 1) return 'one'
  if (count === 2) return 'two'
  const rest = count % 100
  if (rest >= 3 && rest <= 10) return 'few'
  return rest >= 11 ? 'many' : 'other'
}

export function translate(language: Language, key: Key, params: Readonly<Record<string, string | number>> = {}): string {
  const text = language === 'ar' ? ar[key] : en[key]
  // A name in the other script must not reorder the sentence around it, so each value is isolated.
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => `\u2068${params[name] ?? ''}\u2069`)
}

/** Arabic, unless English was chosen on this phone. */
export const savedLanguage = (settings: Settings): Language => settings.get('language') === 'en' ? 'en' : 'ar'

export type Translate = (key: Key, params?: Readonly<Record<string, string | number>>) => string
