import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { UnitInfo } from '../../shared/types'
import { unlockLines } from './unlock'

const base: UnitInfo = { api: 'a', name: 'A', nameJa: 'エー', cost: 4, icon: '', code: 0, traits: [] }

test('unlockLines: 言語で選び、ja が無ければ en', () => {
  assert.deepEqual(unlockLines('ja', base), [])
  const u = { ...base, unlock: { lv: 7, en: ['Reroll 3 times'], ja: ['3回リロール'] } }
  assert.deepEqual(unlockLines('ja', u), ['3回リロール'])
  assert.deepEqual(unlockLines('en', u), ['Reroll 3 times'])
  assert.deepEqual(unlockLines('ja', { ...base, unlock: { en: ['x'], ja: [] } }), ['x'])
})
