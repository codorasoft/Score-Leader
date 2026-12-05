import assert from 'node:assert/strict'
import { it } from 'node:test'
import { ar } from '../src/i18n/ar.ts'
import { en } from '../src/i18n/en.ts'
import { pluralForm, translate } from '../src/i18n/translate.ts'

it('chooses the plural form that Unicode says, in both languages', () => {
  for (const language of ['ar', 'en'] as const) {
    const rules = new Intl.PluralRules(language)
    for (let count = 1; count <= 1200; count++) assert.equal(pluralForm(language, count), rules.select(count), `${language} ${count}`)
  }
})

it('has the same places to fill in, in both languages', () => {
  const places = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const [key, text] of Object.entries(en)) assert.deepEqual(places(ar[key as keyof typeof en]), places(text), key)
})

it('keeps a name in the other script together', () => {
  assert.equal(translate('ar', 'timeline.assist', { name: 'Omar (2)' }), 'تمريرة: ⁨Omar (2)⁩')
})
