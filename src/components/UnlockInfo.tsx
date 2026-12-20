import type { UnitInfo } from '../../shared/types'
import { pickName, t, type Lang } from '../lib/i18n'
import { unitsByCost } from '../lib/unitFilter'
import { unlockLines } from '../lib/unlock'

/** 鍵の印。タイルの角と一覧の見出しで共用する。 */
export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 10 10" aria-hidden className={className}>
      <rect x="2" y="4.5" width="6" height="4.5" rx="1" />
      <path d="M3.4 4.5V3.2a1.6 1.6 0 0 1 3.2 0v1.3" />
    </svg>
  )
}

/** 必要レベルと条件文の本体。吹き出しと一覧で同じ形にする。 */
function UnlockBody({ unit, lang }: { unit: UnitInfo; lang: Lang }) {
  const lv = unit.unlock?.lv
  return (
    <>
      {lv !== undefined && <span className="unlock__lv">{t(lang, 'unlockLevel', { n: lv })}</span>}
      {unlockLines(lang, unit).map((line, i) => (
        <span key={i} className="unlock__line">
          {line}
        </span>
      ))}
    </>
  )
}

/**
 * 駒の吹き出し。名前の下に解放条件を折り返して出す（Tip は既定で折り返さないので、ここで幅を決める）。
 * 解放の要らない駒は名前だけ。
 */
export function UnitTipLabel({ name, unit, lang }: { name: string; unit: UnitInfo; lang: Lang }) {
  if (!unit.unlock) return <>{name}</>
  return (
    <span className="unlock-tip">
      <span>{name}</span>
      <UnlockBody unit={unit} lang={lang} />
    </span>
  )
}

/**
 * 解放が必要な駒の一覧。チャンピオンの選択面の下に出す。
 * スマホでは吹き出しが出ないので、条件はここで読む。解放の要らないセットでは何も出さない。
 */
export function UnlockList({ units, lang }: { units: UnitInfo[]; lang: Lang }) {
  const locked = unitsByCost(units.filter((u) => u.unlock), lang).flat()
  if (locked.length === 0) return null
  return (
    <section className="unlock" aria-label={t(lang, 'unlockHeading')}>
      <h3 className="unlock__head">
        <LockIcon className="unlock__icon" />
        {t(lang, 'unlockHeading')}
      </h3>
      <ul className="unlock__list">
        {locked.map((u) => (
          <li key={u.api} className="unlock__row">
            <img src={u.icon} alt="" loading="lazy" data-cost={u.cost} className="unlock__face" />
            <div className="unlock__text">
              <span className="unlock__name">{pickName(lang, u)}</span>
              <UnlockBody unit={u} lang={lang} />
            </div>
          </li>
        ))}
      </ul>
      <p className="unlock__note">{t(lang, 'unlockNote')}</p>
    </section>
  )
}
