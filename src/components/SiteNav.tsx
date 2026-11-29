import { t, type Lang } from '../lib/i18n'
import { hasTraitLadder } from '../lib/ladder'

/** 構成一覧（/）・統計（/stats.html）・特性ラダー（/ladder.html）の行き来。見た目は SegmentedControl に揃える。 */
/** setNumber が分かっていて特性ラダーの無いセットなら、ラダーへのリンクを出さない（読み込み前は出す）。 */
export function SiteNav({
  current,
  lang,
  setNumber,
}: {
  current: 'comps' | 'stats' | 'ladder'
  lang: Lang
  setNumber?: number
}) {
  const links = [
    { key: 'comps', href: '/', label: t(lang, 'navComps') },
    { key: 'stats', href: '/stats.html', label: t(lang, 'navStats') },
    { key: 'ladder', href: '/ladder.html', label: t(lang, 'navLadder') },
  ].filter((l) => l.key !== 'ladder' || current === 'ladder' || hasTraitLadder(setNumber))
  return (
    <nav className="inline-flex overflow-hidden rounded-md border border-line bg-surface-2 p-0.5">
      {links.map(({ key, href, label }) => {
        const active = key === current
        return (
          <a
            key={key}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`rounded px-3 py-1 text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 ${
              active ? 'bg-gold text-base shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </a>
        )
      })}
    </nav>
  )
}
