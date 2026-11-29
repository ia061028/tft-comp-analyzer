import type { UnitInfo } from '../../shared/types'
import type { Lang } from './i18n'

/** 解放条件の文（言語に応じて。ja が無ければ en）。解放の要らない駒は空。 */
export function unlockLines(lang: Lang, unit: UnitInfo): string[] {
  const u = unit.unlock
  if (!u) return []
  return lang === 'ja' && u.ja.length > 0 ? u.ja : u.en
}
