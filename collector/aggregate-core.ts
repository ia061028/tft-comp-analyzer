// aggregate.ts の集計ロジック本体を純関数として分離したモジュール。
// ここには fs / fetch / process / console への依存を持ち込まない（テスト可能に保つ）。

import type { StaticData } from './cdragon.ts'
import type {
  ParticipantRecord,
  WireStatsFile,
  WireComp,
  TraitInfo,
  EmblemInfo,
  UnitInfo,
  ItemInfo,
  TraitGranter,
} from '../shared/types.ts'

// 召喚・非ショップユニット（apiName が _Summon で終わる／Minion・PVE・Enemy_・TrainingDummy を含む）は
// 導き手等で盤面にレベル+1で出現するため構成ユニットから除外（レベルと整合）。
// 命名規約に依存するためセット固有の実体は書かない。新セットでは診断の未解決ユニット警告と
// 盤面ユニット数で取りこぼしを確認すること。
export const NON_BOARD_UNIT_RE = /_Summon$|Minion|PVE|Enemy_|TrainingDummy/

// 集計定数。
/** 出力対象とする構成の総レコード数の下限。 */
export const MIN_OUTPUT_N = 3
/** 推奨アイテムを収集する上位ユニット数（保持総数順）。 */
export const CARRY_UNITS = 4
/** ユニットごとに表示する推奨アイテム数。 */
export const ITEMS_PER_UNIT = 3
/** 紋章ごとに表示する装備者数。 */
export const HOLDERS_PER_EMBLEM = 3
/** 装備者採用の最小シェア（先頭は無条件採用）。 */
export const HOLDER_MIN_SHARE = 0.2
/** 上乗せ特性を構成に載せる最小シェア。これ未満は「たまたまその選択だった」ノイズ。 */
export const GRANT_MIN_SHARE = 0.15
/** 1構成あたりに出力する上乗せ特性の上限（ファイルサイズの歯止め）。 */
export const GRANTS_PER_COMP = 8
/**
 * 付与元ユニットと認めるカバレッジ下限。
 * 「トレイト t が delta だけ上乗せされたレコードのうち、ユニット u が盤面に居た割合」。
 * 同じ上乗せ数を複数の経路が作るセット（ユニット以外の由来を含む）では
 * どのユニットも閾値に届かず、付与元なし（＝数は正しいが誰の分か出さない）に自然に縮退する。
 * 実データ（セット18）では魔女とソーラーの +2 がこれに当たり、ラックス以外の経路が混じる。
 */
export const GRANTER_MIN_COVERAGE = 0.9
/**
 * 付与元を推定するのに必要なレコード数の下限。
 *
 * 上乗せ数ごとに分けて数えると、たまたま数件しか出ない組（同時に2経路が乗った等）ができる。
 * 件数が少ないと、単に人気なだけのユニットが偶然カバレッジ100%になり、
 * そのユニットの仕業だと誤って表示してしまう。実データ（asia 1シャード）では
 * 本物の付与元は 279 件以上、偶然の一致は 13 件以下で、その間に大きな隙間がある。
 * 届かない組は付与元なし（＝数は正しいが誰の分か出さない）に縮退する。
 */
export const GRANTER_MIN_RECORDS = 100
/** 追加盤面枠の上限（レベルとユニット数のズレはノイズも含むのでクランプする）。 */
export const MAX_SLOT_EXTRA = 2

export interface LoadedRecord {
  rec: ParticipantRecord
  route: string
}

/** 値→件数の Map から最頻値（同数なら大きい方）。空なら undefined。 */
export function modeMaxFromCounts(counts: Map<number, number>): number | undefined {
  let best: number | undefined
  let bestCount = -1
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== undefined && v > best)) {
      bestCount = c
      best = v
    }
  }
  return best
}

/** 最頻値（同数なら大きい方）。空なら undefined。 */
export function modeMaxNumber(values: number[]): number | undefined {
  const counts = new Map<number, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return modeMaxFromCounts(counts)
}

/**
 * セット番号ごとの件数から集計対象のセット番号を選ぶ（最頻値・同数なら大きい方）。
 * s を持つレコードが1件も無ければ null（＝セット絞り込みをしない）。
 * 同一 game_version 内でセットが切り替わる場合にパッチ選定だけでは分離できないため、
 * tft_set_number を一次情報として使う。
 */
export function pickTargetSetFromCounts(counts: Map<number, number>): number | null {
  return modeMaxFromCounts(counts) ?? null
}

/** 配列版（テスト・小規模用）。ストリーミング集計は pickTargetSetFromCounts を使う。 */
export function pickTargetSet(records: LoadedRecord[]): number | null {
  const counts = new Map<number, number>()
  for (const lr of records) {
    if (typeof lr.rec.s === 'number') counts.set(lr.rec.s, (counts.get(lr.rec.s) ?? 0) + 1)
  }
  return pickTargetSetFromCounts(counts)
}

export interface SplitBoardResult {
  /** 盤面ユニット apiName（昇順・構成キー用）。 */
  boardApis: string[]
  /** 盤面ユニット集合（表示用収集のメンバシップ判定に使用）。 */
  boardSet: Set<string>
  /** 静的データに解決できなかったユニット apiName（診断用・重複含む）。 */
  unresolvedUnits: string[]
}

/** 盤面ユニット集合を構築する（召喚・非ショップ除外、コスト1-5、重複除去）。 */
export function splitBoardUnits(rec: ParticipantRecord, staticData: StaticData): SplitBoardResult {
  const boardSet = new Set<string>()
  const unresolvedUnits: string[] = []
  for (const uApi of rec.u) {
    const uInfo = staticData.units.get(uApi)
    if (!uInfo) {
      unresolvedUnits.push(uApi)
      continue
    }
    if (uInfo.cost < 1 || uInfo.cost > 5 || NON_BOARD_UNIT_RE.test(uApi)) continue
    boardSet.add(uApi)
  }
  return { boardApis: [...boardSet].sort(), boardSet, unresolvedUnits }
}

export interface ClassifyEmblemsResult {
  /** 活用された紋章の apiName（rec.e の並び順＝多重度を保持）。 */
  active: string[]
  /** 同上の集合。装備者収集のゲートに使う。 */
  activeEmblemApis: Set<string>
  /** 静的データに解決できなかった紋章 apiName（診断用・重複含む）。 */
  unresolvedEmblems: string[]
}

/** 発動数 count で到達する発動段（tiers は [minUnits, style] 昇順。0 = 未発動）。 */
export function tierOfCount(tiers: readonly (readonly [number, number])[], count: number): number {
  let tier = 0
  for (const [min] of tiers) if (count >= min) tier++
  return tier
}

/**
 * 装備紋章のうち「活用された」ものを抽出する。
 *
 * 活用の定義: 装備している AND その紋章が**発動段を上げている**。
 * 付与トレイトの発動数 `rec.tc`（紋章の付与分を含む）から、同じ紋章の枚数ぶんを引いて
 * 発動段が下がるなら、その紋章が段を上げている。段が変わらない紋章（例: エルダーウッド
 * 3体の盤面に紋章1枚で 4 → 発動段は 3 のまま）は装備していても活用に数えない。
 *
 * 同一紋章を複数装備した場合は「段の維持に要る枚数」だけを活用に数える。
 * 現在の発動数から現段の下限までの余り（surplus）ぶんは外しても段が変わらないので、
 * 活用枚数 = 枚数 − min(枚数, surplus)。例: ブローラー [2,4,6] で 5 体・紋章2枚なら
 * 1枚外しても 4 体で段は同じ → 活用 1枚。並びは rec.e の順を保つ。
 *
 * 旧定義（装備 AND 付与トレイトが発動している）では、段を上げない紋章の行が
 * 盤面×紋章組の 16.6%（アジア片実測）を占め、「紋章を付けても意味が無い構成」が
 * 選択肢として出ていた。2026-09-22 に IPPEI の判断で段が上がる行だけに絞った。
 *
 * `rec.tc` を持たない旧レコードは発動数が分からないので旧定義（発動していれば活用）に
 * 縮退する。変種トレイトを持つ紋章は `rec.tc` に載っている変種で数える。
 * apiName は staticData.emblemAliases で canonical に正規化してから解決する。
 */
export function classifyEmblems(
  rec: ParticipantRecord,
  staticData: StaticData,
): ClassifyEmblemsResult {
  const active: string[] = []
  const unresolvedEmblems: string[] = []
  // canonical 紋章 apiName → 装備枚数（活用枚数の上限）。
  const copies = new Map<string, number>()
  const resolved: (string | undefined)[] = []
  for (const rawApi of rec.e) {
    // 同一トレイトを付与する重複紋章は canonical に正規化してから辞書を引く。
    const eApi = staticData.emblemAliases.get(rawApi) ?? rawApi
    if (!staticData.emblems.has(eApi)) {
      unresolvedEmblems.push(rawApi)
      resolved.push(undefined)
      continue
    }
    resolved.push(eApi)
    copies.set(eApi, (copies.get(eApi) ?? 0) + 1)
  }
  // canonical 紋章 apiName → 活用に数える残り枚数。
  const budget = new Map<string, number>()
  for (const [eApi, k] of copies) budget.set(eApi, usedEmblemCopies(rec, staticData, eApi, k))
  for (const eApi of resolved) {
    if (!eApi) continue
    const left = budget.get(eApi) ?? 0
    if (left <= 0) continue
    budget.set(eApi, left - 1)
    active.push(eApi)
  }
  return { active, activeEmblemApis: new Set(active), unresolvedEmblems }
}

/** 紋章 eApi を k 枚装備したレコードで、発動段の維持に要る枚数（0 = 活用なし）。 */
function usedEmblemCopies(
  rec: ParticipantRecord,
  staticData: StaticData,
  eApi: string,
  k: number,
): number {
  const emb = staticData.emblems.get(eApi)
  if (!emb) return 0
  const tApi = emb.traitApis.find((a) => a in rec.t)
  if (tApi === undefined) return 0
  const count = rec.tc?.[tApi]
  const tiers = staticData.traits.get(tApi)?.tiers
  if (count === undefined || !tiers) return k // 発動数が分からない旧レコードは旧定義に縮退
  const tier = tierOfCount(tiers, count)
  if (tier === 0) return 0
  const surplus = count - tiers[tier - 1][0]
  return k - Math.min(k, surplus)
}

/**
 * 静的データから期待されるトレイト発動数（トレイト apiName → ユニット数）。
 *
 * 盤面ユニットの所持トレイト ＋ 装備紋章の付与分。紋章は装備者が既に持つトレイトには
 * 装備できない（incompatibleTraits）ので、枚数ぶんそのまま +1 して良い。
 */
export function expectedTraitCounts(
  rec: ParticipantRecord,
  staticData: StaticData,
  boardSet: ReadonlySet<string>,
): Map<string, number> {
  const exp = new Map<string, number>()
  const bump = (tApi: string): void => {
    exp.set(tApi, (exp.get(tApi) ?? 0) + 1)
  }
  for (const uApi of boardSet) {
    for (const tApi of staticData.units.get(uApi)?.traits ?? []) bump(tApi)
  }
  for (const rawApi of rec.e) {
    const eApi = staticData.emblemAliases.get(rawApi) ?? rawApi
    const emb = staticData.emblems.get(eApi)
    if (emb) bump(emb.traitApi)
  }
  return exp
}

/**
 * 静的データ・紋章では説明できない特性の上乗せを逆算する（トレイト apiName → 上乗せ数）。
 *
 * セット18 では ラックス（選択特性が2体分）・カ＝ジックス（進化で最大4特性）・
 * エルダードラゴン（リフトビースト2体分）がこれに当たる。ユニット名を決め打ちせず、
 * 実レコードの num_units と期待値の差だけで拾うので、同種の機構が増えても追従する。
 *
 * **限界**: rec.tc は発動済みトレイト（tier_current>=1）しか持たないので、
 * 発動していない付与は見えない。上乗せは常に過小評価になる。
 */
export function inferTraitGrants(
  rec: ParticipantRecord,
  staticData: StaticData,
  boardSet: ReadonlySet<string>,
): Map<string, number> {
  const grants = new Map<string, number>()
  if (!rec.tc) return grants
  const exp = expectedTraitCounts(rec, staticData, boardSet)
  for (const [tApi, actual] of Object.entries(rec.tc)) {
    if (!staticData.traits.has(tApi)) continue
    const delta = actual - (exp.get(tApi) ?? 0)
    if (delta > 0) grants.set(tApi, delta)
  }
  return grants
}

/**
 * 盤面ユニット数に対する追加の盤面枠。
 * エルダードラゴンのように1体で2枠使うユニットが居ると、プレイヤーレベルより
 * 盤面ユニット数が少なくなる。レベル未記録・想定外の値は 0 に落とす。
 */
export function slotExtraOf(rec: ParticipantRecord, boardCount: number): number {
  if (!rec.lv || boardCount <= 0) return 0
  const extra = rec.lv - boardCount
  if (extra <= 0) return 0
  return Math.min(extra, MAX_SLOT_EXTRA)
}

/**
 * 付与元推定の集計キー。トレイト apiName と上乗せ数の組。
 * トレイト apiName に区切り文字は現れないので単純連結で衝突しない。
 */
export function granterKey(traitApi: string, delta: number): string {
  return `${traitApi}|${delta}`
}

/** granterKey の逆変換。壊れたキーは null。 */
export function parseGranterKey(key: string): { traitApi: string; delta: number } | null {
  const i = key.lastIndexOf('|')
  if (i <= 0) return null
  const delta = Number(key.slice(i + 1))
  if (!Number.isFinite(delta)) return null
  return { traitApi: key.slice(0, i), delta }
}

/**
 * 付与元の推定結果。「トレイト＋上乗せ数」ごとに、同席していた割合が最も高いユニット。
 * ただし付与元と言い切れる特性が2つ以上あるユニット（選択駒）が閾値を満たすなら、そちらを採る。
 */
export interface GranterGuess {
  traitApi: string
  delta: number
  unitApi: string
  /** その上乗せが観測されたレコード数。 */
  total: number
  /** GRANTER_MIN_RECORDS と GRANTER_MIN_COVERAGE を満たし、付与元と言い切れる。 */
  confident: boolean
}

export interface GranterCounter {
  /** 1レコード分。grants は inferTraitGrants の結果。 */
  add(grants: ReadonlyMap<string, number>, boardSet: ReadonlySet<string>): void
  /** 件数が GRANTER_MIN_RECORDS 未満の組は出さない。 */
  finish(): GranterGuess[]
}

/**
 * 付与元ユニットの推定器。上乗せと同時に盤面に居たユニットを数える。
 * キーは「トレイト＋上乗せ数」。同じトレイトでも由来ごとに上乗せ数が違うので、
 * 混ぜると本来の付与元の同席率が薄まる（granterKey のコメント参照）。
 */
export function createGranterCounter(): GranterCounter {
  // granterKey → ユニット apiName → 同時出現数
  const co = new Map<string, Map<string, number>>()
  // granterKey → その上乗せが観測されたレコード数（co の分母）
  const totals = new Map<string, number>()
  return {
    add(grants, boardSet) {
      for (const [tApi, delta] of grants) {
        const gKey = granterKey(tApi, delta)
        totals.set(gKey, (totals.get(gKey) ?? 0) + 1)
        let c = co.get(gKey)
        if (!c) co.set(gKey, (c = new Map()))
        for (const uApi of boardSet) c.set(uApi, (c.get(uApi) ?? 0) + 1)
      }
    },
    finish() {
      // 1回目: 組ごとに同席率が最大のユニット（同数なら apiName 昇順）。
      type Pick = GranterGuess & { cands: Map<string, number> }
      const picks: Pick[] = []
      for (const [gKey, c] of co) {
        const parsed = parseGranterKey(gKey)
        if (!parsed) continue
        const total = totals.get(gKey) ?? 0
        if (total < GRANTER_MIN_RECORDS) continue
        let bestApi: string | undefined
        let bestCo = -1
        for (const [uApi, n] of c) {
          if (n > bestCo || (n === bestCo && bestApi !== undefined && uApi < bestApi)) {
            bestCo = n
            bestApi = uApi
          }
        }
        if (bestApi === undefined) continue
        picks.push({ ...parsed, unitApi: bestApi, total, confident: bestCo / total >= GRANTER_MIN_COVERAGE, cands: c })
      }
      // 2回目: 付与元と言い切れる特性が2つ以上あるユニット（選択駒）は、閾値を満たす別の組でも本命とみなす。
      // 選択駒の選択肢のうち1つが元からその特性を持つ別のユニットと同席率で同点になると、
      // 1回目はそのユニット（特性が発動している盤面に当然居る）を選んでしまう。
      // 実データ（セット18）: ラヴィジャー +1 はカ＝ジックスとダイアナが共に 96% で同点だった。
      const multi = new Map<string, Set<string>>()
      for (const p of picks) {
        if (!p.confident) continue
        let set = multi.get(p.unitApi)
        if (!set) multi.set(p.unitApi, (set = new Set()))
        set.add(p.traitApi)
      }
      const choosers = new Set([...multi].filter(([, traits]) => traits.size >= 2).map(([api]) => api))
      const out: GranterGuess[] = []
      for (const { cands, ...p } of picks) {
        if (!choosers.has(p.unitApi)) {
          let bestApi: string | undefined
          let bestCo = -1
          for (const api of choosers) {
            const n = cands.get(api) ?? 0
            if (n / p.total < GRANTER_MIN_COVERAGE) continue
            if (n > bestCo || (n === bestCo && bestApi !== undefined && api < bestApi)) {
              bestCo = n
              bestApi = api
            }
          }
          if (bestApi !== undefined) {
            out.push({ ...p, unitApi: bestApi, confident: true })
            continue
          }
        }
        out.push(p)
      }
      return out
    },
  }
}

export interface AggregateDiag {
  /** 盤面ユニットが1体も無く除外したレコード数。 */
  noBoard: number
  /** 未解決トレイトを含み除外したレコード数。 */
  excludedUnresolvedTrait: number
  /** accumulate した盤面グループ（構成キー）数。boardFilter で除外した盤面は含まない。 */
  boardGroupCount: number
  /** n は足りていたが紋章シグネチャが1つも無い盤面数（総レコード数の上位に入れば出力する）。 */
  noSigBoards: number
  /** 紋章活用レコード数の上位には入らず、総レコード数の上位として足した盤面数。 */
  popularAdded: number
  /** 未解決トレイト apiName 集合（該当レコード除外）。 */
  unresolvedTraitNames: Set<string>
  /** 未解決ユニット apiName 集合（該当ユニットのみ無視）。 */
  unresolvedUnitNames: Set<string>
  /** 未解決紋章 apiName 集合（該当紋章のみ無視）。 */
  unresolvedEmblemNames: Set<string>
}

export type RecordClass =
  | { kind: 'ok'; boardKey: string; boardApis: string[]; boardSet: Set<string>; unresolvedUnits: string[] }
  | { kind: 'unresolvedTrait'; names: string[] }
  | { kind: 'noBoard'; unresolvedUnits: string[] }

/**
 * レコードを集計上の扱いで分類する。
 * - unresolvedTrait: 未解決トレイトを含む（レコードごと除外。カバレッジ100%なら発生しない）
 * - noBoard: 盤面ユニットが1体も無い（除外）
 * - ok: 構成キー（盤面ユニット apiName 昇順を '|' 連結）付き
 */
export function classifyRecord(rec: ParticipantRecord, staticData: StaticData): RecordClass {
  const names: string[] = []
  for (const tApi of Object.keys(rec.t)) {
    if (!staticData.traits.has(tApi)) names.push(tApi)
  }
  if (names.length > 0) return { kind: 'unresolvedTrait', names }
  const { boardApis, boardSet, unresolvedUnits } = splitBoardUnits(rec, staticData)
  if (boardSet.size === 0) return { kind: 'noBoard', unresolvedUnits }
  return { kind: 'ok', boardKey: boardApis.join('|'), boardApis, boardSet, unresolvedUnits }
}

export interface StatsBuilderOptions {
  targetPatch: string
  tftPatch: string
  generatedAt: string
  /** 出力構成数の上限（n 降順、同数は盤面キー昇順で切る）。0/undefined = 無制限。 */
  maxComps?: number
  /**
   * 2パス集計用の事前フィルタ。false の盤面は totals / 除外カウントには数えるが accumulate しない
   * （最終的に n < MIN_OUTPUT_N で落ちる盤面のアキュムレータを最初から作らないため）。
   */
  boardFilter?: (boardKey: string) => boolean
}

export interface StatsBuilder {
  /** レコードを1件取り込む（同期）。 */
  add(rec: ParticipantRecord, route: string): void
  /** 集計を確定して WireStatsFile と診断を返す。 */
  finish(): { out: WireStatsFile; diag: AggregateDiag }
}

/**
 * ストリーミング集計器。add() でレコードを1件ずつ取り込み、finish() で
 * 出力整形〜インターン〜Wire 圧縮を行う。全レコードをメモリに持たない。
 * generatedAt / targetPatch / tftPatch は副作用（時刻・設定）を排除するため引数注入する。
 */
export function createStatsBuilder(staticData: StaticData, opts: StatsBuilderOptions): StatsBuilder {
  const unresolvedTraitNames = new Set<string>()
  const unresolvedUnitNames = new Set<string>()
  const unresolvedEmblemNames = new Set<string>()

  // 盤面ユニット集合でグルーピング ＋ 紋章活用シグネチャ集計。
  interface SigAcc {
    e: string[] // 活用紋章 apiName の多重集合（ソート済み）
    n: number
    top4: number
    win: number
    p: number // 順位合計
  }
  interface CompAcc {
    unitApis: string[] // 盤面ユニット apiName（ソート済み・構成キー）
    n: number
    // 紋章の有無を問わない全レコードの成績（チャンピオンだけで絞るときの行になる）
    top4: number
    win: number
    p: number // 順位合計
    // 表示用（スターは件数 Map。レコード数に比例して伸びる配列を持たない）
    unitStarCounts: Map<string, Map<number, number>>
    itemCounts: Map<string, Map<string, number>>
    holderCounts: Map<string, Map<string, number>>
    // 紋章活用シグネチャ
    sigs: Map<string, SigAcc>
    /** トレイト apiName → 上乗せ数 → 件数。 */
    grantCounts: Map<string, Map<number, number>>
    /** 上乗せを逆算できたレコード数（tc を持つレコード）。share の分母。 */
    grantRecords: number
    /** 追加盤面枠 → 件数。 */
    slotExtraCounts: Map<number, number>
  }

  const map = new Map<string, CompAcc>()
  const granterCounter = createGranterCounter()
  let noBoard = 0
  let excludedUnresolvedTrait = 0
  const byRoute: Record<string, number> = {}
  const uniqueMatches = new Set<string>()
  let participants = 0

  function add(rec: ParticipantRecord, route: string): void {
    byRoute[route] = (byRoute[route] ?? 0) + 1
    uniqueMatches.add(rec.m)
    participants++

    const cls = classifyRecord(rec, staticData)
    if (cls.kind === 'unresolvedTrait') {
      for (const n of cls.names) unresolvedTraitNames.add(n)
      excludedUnresolvedTrait++
      return
    }
    for (const u of cls.unresolvedUnits) unresolvedUnitNames.add(u)
    if (cls.kind === 'noBoard') {
      noBoard++
      return
    }
    const { boardKey, boardApis, boardSet } = cls
    if (opts.boardFilter && !opts.boardFilter(boardKey)) return

    let acc = map.get(boardKey)
    if (!acc) {
      acc = {
        unitApis: boardApis,
        n: 0,
        top4: 0,
        win: 0,
        p: 0,
        unitStarCounts: new Map(),
        itemCounts: new Map(),
        holderCounts: new Map(),
        sigs: new Map(),
        grantCounts: new Map(),
        grantRecords: 0,
        slotExtraCounts: new Map(),
      }
      map.set(boardKey, acc)
    }
    acc.n++
    if (rec.p <= 4) acc.top4++
    if (rec.p === 1) acc.win++
    acc.p += rec.p

    // 追加盤面枠（エルダードラゴンのような複数枠ユニットの検出）。
    const slotExtra = slotExtraOf(rec, boardSet.size)
    acc.slotExtraCounts.set(slotExtra, (acc.slotExtraCounts.get(slotExtra) ?? 0) + 1)

    // 静的データ外の特性上乗せ（tc を持つレコードのみ）。
    if (rec.tc) {
      acc.grantRecords++
      const grants = inferTraitGrants(rec, staticData, boardSet)
      granterCounter.add(grants, boardSet)
      for (const [tApi, delta] of grants) {
        let dc = acc.grantCounts.get(tApi)
        if (!dc) {
          dc = new Map()
          acc.grantCounts.set(tApi, dc)
        }
        dc.set(delta, (dc.get(delta) ?? 0) + 1)
      }
    }

    // ユニット別スター・完成アイテム（盤面ユニットのみ）。
    for (let i = 0; i < rec.u.length; i++) {
      const uApi = rec.u[i]
      if (!boardSet.has(uApi)) continue
      const star = rec.us?.[i]
      if (star && star > 0) {
        let sc = acc.unitStarCounts.get(uApi)
        if (!sc) {
          sc = new Map()
          acc.unitStarCounts.set(uApi, sc)
        }
        sc.set(star, (sc.get(star) ?? 0) + 1)
      }
      const unitItemList = rec.ui?.[i]
      if (unitItemList && unitItemList.length) {
        let im = acc.itemCounts.get(uApi)
        if (!im) {
          im = new Map()
          acc.itemCounts.set(uApi, im)
        }
        for (const it of unitItemList) {
          if (staticData.items.has(it)) im.set(it, (im.get(it) ?? 0) + 1)
        }
      }
    }

    // 活用紋章（装備 AND 付与トレイト発動）。
    const { active, activeEmblemApis, unresolvedEmblems } = classifyEmblems(rec, staticData)
    for (const e of unresolvedEmblems) unresolvedEmblemNames.add(e)

    // 装備者（発動ゲート済み・インスタンス単位）。
    for (let k = 0; k < rec.e.length; k++) {
      const eApi = rec.e[k]
      if (!activeEmblemApis.has(eApi)) continue
      const holder = rec.eh?.[k]
      if (holder && staticData.units.has(holder)) {
        let hc = acc.holderCounts.get(eApi)
        if (!hc) {
          hc = new Map()
          acc.holderCounts.set(eApi, hc)
        }
        hc.set(holder, (hc.get(holder) ?? 0) + 1)
      }
    }

    if (active.length === 0) return // 活用紋章なし → シグネチャ対象外

    const emblemApis = active.slice().sort()
    const sigKey = emblemApis.join('|')
    let sig = acc.sigs.get(sigKey)
    if (!sig) {
      sig = { e: emblemApis, n: 0, top4: 0, win: 0, p: 0 }
      acc.sigs.set(sigKey, sig)
    }
    sig.n++
    if (rec.p <= 4) sig.top4++
    if (rec.p === 1) sig.win++
    sig.p += rec.p
  }

  function finish(): { out: WireStatsFile; diag: AggregateDiag } {
    /** この盤面で「紋章を活用した」レコード数（＝フロントで行になりうるレコード数）。 */
    const sigRecordsOf = (acc: CompAcc): number => {
      let total = 0
      for (const sig of acc.sigs.values()) total += sig.n
      return total
    }

    // 出力対象は「総レコード n>=MIN_OUTPUT_N」の盤面のうち、次の2つのランキングの**和集合**。
    //
    // 1. **紋章を活用したレコード数**の上位 maxComps（紋章で探すとき用）。総レコード数で切ると、
    //    紋章を使わない人気構成が上限枠を埋め、紋章を2枚以上使う構成が集まる小さい盤面から
    //    先に落ちる（実データでは n=3〜4 の構成は 18.4% が紋章2枚以上、n>=200 では 5.5%）。
    //    stats.json を上限 12,000 で切る実測で、紋章2枚以上の行の残存率は 86.7% → 96.8%。
    // 2. **総レコード数**の上位 maxComps（紋章を選ばずチャンピオンだけで探すとき用）。
    //    1 だけだと、紋章が一度も使われない人気盤面が丸ごと抜ける（18.2b の実測で 20試合以上の
    //    盤面が 495 個、最大 386 試合）。チャンピオンで探したときに人気盤面が無いと結果を信用できない。
    //
    // 1 を先に並べ、2 で増えた分をその後ろに付ける。18.2b の実測で 2万 → 約2.5万構成。
    // 同数は（それぞれのキーの次に）総レコード数降順 → 盤面キー昇順で決定的に決める。
    let noSigBoards = 0
    const candidates: { key: string; acc: CompAcc; sigRecords: number }[] = []
    for (const [key, acc] of map) {
      if (acc.n < MIN_OUTPUT_N) continue
      const sigRecords = sigRecordsOf(acc)
      if (sigRecords === 0) noSigBoards++
      candidates.push({ key, acc, sigRecords })
    }
    const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    const limit = opts.maxComps && opts.maxComps > 0 ? opts.maxComps : Infinity
    const byEmblem = candidates
      .filter((c) => c.sigRecords > 0)
      .sort((a, b) => b.sigRecords - a.sigRecords || b.acc.n - a.acc.n || byKey(a, b))
      .slice(0, limit)
    const inEmblem = new Set(byEmblem.map((c) => c.key))
    const byTotal = candidates
      .slice()
      .sort((a, b) => b.acc.n - a.acc.n || byKey(a, b))
      .slice(0, limit)
      .filter((c) => !inEmblem.has(c.key))
    const capped = [...byEmblem, ...byTotal]
    const popularAdded = byTotal.length

    const usedTraitApis = new Set<string>()
    const usedUnitApis = new Set<string>()
    const usedEmblemApis = new Set<string>()
    const usedItemApis = new Set<string>()

    interface PreComp {
      unitApis: string[]
      n: number
      total: [number, number, number] // [top4, win, p]
      unitStarByApi: Map<string, number>
      unitItems: [string, string, number][] // [unitApi, itemApi, count]
      holders: [string, string, number][] // [emblemApi, unitApi, count]
      sigs: SigAcc[]
      grants: [string, number, number][] // [traitApi, delta, count]
      slotExtra: number
    }

    const preComps: PreComp[] = []
    for (const { acc } of capped) {
      // 盤面ユニットと、その所持トレイトを used に追加（フロントの発動数算出に使う）。
      for (const u of acc.unitApis) {
        usedUnitApis.add(u)
        for (const tApi of staticData.units.get(u)?.traits ?? []) usedTraitApis.add(tApi)
      }

      // 代表スター。
      const unitStarByApi = new Map<string, number>()
      for (const uApi of acc.unitApis) {
        const sc = acc.unitStarCounts.get(uApi)
        const ms = sc ? modeMaxFromCounts(sc) : undefined
        if (ms) unitStarByApi.set(uApi, ms)
      }

      // 推奨アイテム（保持総数上位 CARRY_UNITS ユニット × 上位 ITEMS_PER_UNIT）。
      const unitItems: [string, string, number][] = []
      const carries = [...acc.itemCounts.entries()]
        .map(([uApi, im]) => ({ uApi, im, total: [...im.values()].reduce((s, x) => s + x, 0) }))
        .sort(
          (a, b) =>
            b.total - a.total ||
            (staticData.units.get(a.uApi)!.name < staticData.units.get(b.uApi)!.name ? -1 : 1),
        )
        .slice(0, CARRY_UNITS)
      for (const { uApi, im } of carries) {
        const topItems = [...im.entries()]
          .sort(
            (a, b) =>
              b[1] - a[1] ||
              (staticData.items.get(a[0])!.name < staticData.items.get(b[0])!.name ? -1 : 1),
          )
          .slice(0, ITEMS_PER_UNIT)
        for (const [itApi, count] of topItems) {
          unitItems.push([uApi, itApi, count])
          usedUnitApis.add(uApi)
          usedItemApis.add(itApi)
        }
      }

      // 装備者。
      const holders: [string, string, number][] = []
      for (const [emblemApi, hc] of acc.holderCounts) {
        const total = [...hc.values()].reduce((s, x) => s + x, 0)
        const sorted = [...hc.entries()].sort((a, b) => {
          if (b[1] !== a[1]) return b[1] - a[1]
          const na = staticData.units.get(a[0])!.name
          const nb = staticData.units.get(b[0])!.name
          return na < nb ? -1 : na > nb ? 1 : a[0] < b[0] ? -1 : 1
        })
        const picked = sorted.filter(([, c], i) => i === 0 || c / total >= HOLDER_MIN_SHARE)
        for (const [unitApi, count] of picked.slice(0, HOLDERS_PER_EMBLEM)) {
          holders.push([emblemApi, unitApi, count])
          usedUnitApis.add(unitApi)
          usedEmblemApis.add(emblemApi)
        }
      }

      // シグネチャ（紋章 idx は後でインターン）。
      const sigs = [...acc.sigs.values()]
      for (const s of sigs) for (const e of s.e) usedEmblemApis.add(e)

      // 上乗せ特性。トレイトごとに最頻の上乗せ数を1件だけ採り、シェアの高い順に並べる。
      // 「最頻」を 0 込みで採らないのは、ラックスのように選択が割れる構成でも
      // 上位の選択肢を出したいため（採用数の少ない選択は GRANT_MIN_SHARE で落ちる）。
      const grants: [string, number, number][] = []
      if (acc.grantRecords > 0) {
        for (const [tApi, dc] of acc.grantCounts) {
          const delta = modeMaxFromCounts(dc)
          if (delta === undefined) continue
          const count = dc.get(delta)!
          if (count / acc.grantRecords < GRANT_MIN_SHARE) continue
          grants.push([tApi, delta, count])
          usedTraitApis.add(tApi)
        }
        grants.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : 1))
        grants.length = Math.min(grants.length, GRANTS_PER_COMP)
      }

      preComps.push({
        unitApis: acc.unitApis,
        n: acc.n,
        total: [acc.top4, acc.win, acc.p],
        unitStarByApi,
        unitItems,
        holders,
        sigs,
        grants,
        slotExtra: modeMaxFromCounts(acc.slotExtraCounts) ?? 0,
      })
    }

    // emblems の traitApi 参照先も used に追加。
    for (const eApi of usedEmblemApis) {
      const emb = staticData.emblems.get(eApi)
      if (emb) usedTraitApis.add(emb.traitApi)
    }

    // インターン配列（決定的順序）。
    const traitApisSorted = [...usedTraitApis].sort((a, b) => {
      const na = staticData.traits.get(a)!.name
      const nb = staticData.traits.get(b)!.name
      return na < nb ? -1 : na > nb ? 1 : a < b ? -1 : a > b ? 1 : 0
    })
    const traitIndex = new Map<string, number>()
    const traitsOut: TraitInfo[] = traitApisSorted.map((api, i) => {
      traitIndex.set(api, i)
      const t = staticData.traits.get(api)!
      return { api, name: t.name, nameJa: t.nameJa, icon: t.icon, tiers: t.tiers }
    })

    const unitApisSorted = [...usedUnitApis].sort((a, b) => {
      const ua = staticData.units.get(a)!
      const ub = staticData.units.get(b)!
      if (ua.cost !== ub.cost) return ua.cost - ub.cost
      return ua.name < ub.name ? -1 : ua.name > ub.name ? 1 : a < b ? -1 : a > b ? 1 : 0
    })
    const unitIndex = new Map<string, number>()
    const unitsOut: UnitInfo[] = unitApisSorted.map((api, i) => {
      unitIndex.set(api, i)
      const u = staticData.units.get(api)!
      // 所持トレイトを traitIdx へ（インターン済みのもののみ）。
      const traitIdxs = u.traits
        .map((t) => traitIndex.get(t))
        .filter((x): x is number => x !== undefined)
      const out: UnitInfo = { api, name: u.name, nameJa: u.nameJa, cost: u.cost, icon: u.icon, code: u.code, traits: traitIdxs }
      if (u.unlock) out.unlock = { ...(u.unlock.level ? { lv: u.unlock.level } : {}), en: u.unlock.en, ja: u.unlock.ja }
      return out
    })

    const emblemApisSorted = [...usedEmblemApis].sort((a, b) => {
      const ea = staticData.emblems.get(a)!
      const eb = staticData.emblems.get(b)!
      return ea.name < eb.name ? -1 : ea.name > eb.name ? 1 : a < b ? -1 : a > b ? 1 : 0
    })
    const emblemIndex = new Map<string, number>()
    const emblemsOut: EmblemInfo[] = emblemApisSorted.map((api, i) => {
      emblemIndex.set(api, i)
      const e = staticData.emblems.get(api)!
      return { api, name: e.name, nameJa: e.nameJa, trait: traitIndex.get(e.traitApi)!, icon: e.icon, base: e.base, recipe: e.recipe }
    })

    const itemApisSorted = [...usedItemApis].sort((a, b) => {
      const ia = staticData.items.get(a)!
      const ib = staticData.items.get(b)!
      return ia.name < ib.name ? -1 : ia.name > ib.name ? 1 : a < b ? -1 : a > b ? 1 : 0
    })
    const itemIndex = new Map<string, number>()
    const itemsOut: ItemInfo[] = itemApisSorted.map((api, i) => {
      itemIndex.set(api, i)
      const it = staticData.items.get(api)!
      return { api, name: it.name, nameJa: it.nameJa, icon: it.icon, recipe: it.recipe }
    })

    // PreComp → WireComp。
    function toWire(pc: PreComp): WireComp {
      const unitIdxs = pc.unitApis
        .map((api) => unitIndex.get(api)!)
        .sort((a, b) => {
          const ua = unitsOut[a]
          const ub = unitsOut[b]
          if (ua.cost !== ub.cost) return ua.cost - ub.cost
          return ua.name < ub.name ? -1 : ua.name > ub.name ? 1 : a - b
        })
      const unitStars = unitIdxs.map((idx) => pc.unitStarByApi.get(unitsOut[idx].api) ?? 0)

      // 回数はフロントで使わない（表示は並び順だけで決まる）ので、配信には載せない。
      // 推奨アイテムはユニットごとに [unitIdx, itemIdx...]（ユニット・アイテムとも idx 昇順）。
      const unitItems = groupFirst(
        pc.unitItems
          .map(([unitApi, itemApi]): [number, number] => [unitIndex.get(unitApi)!, itemIndex.get(itemApi)!])
          .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      )

      // 装備者は紋章ごとに [emblemIdx, unitIdx...]。ユニットは装備回数の多い順（holderMap が先頭から使う）。
      // 紋章 idx だけで安定ソートするので、pc.holders の回数順がそのまま残る。
      const holders = groupFirst(
        pc.holders
          .map(([emblemApi, unitApi]): [number, number] => [emblemIndex.get(emblemApi)!, unitIndex.get(unitApi)!])
          .sort((a, b) => a[0] - b[0]),
      )

      const g: [number[], number, number, number, number][] = pc.sigs
        .map((s): [number[], number, number, number, number] => [
          s.e.map((e) => emblemIndex.get(e)!).sort((x, y) => x - y),
          s.n,
          s.top4,
          s.win,
          s.p,
        ])
        .sort((a, b) => b[1] - a[1])

      const grants: [number, number, number][] = pc.grants
        .map(([traitApi, delta, count]): [number, number, number] => [
          traitIndex.get(traitApi)!,
          delta,
          count,
        ])
        .sort((a, b) => b[2] - a[2] || a[0] - b[0])

      const wire: WireComp = { u: unitIdxs, n: pc.n, a: pc.total, g }
      if (unitStars.some((s) => s > 0)) wire.k = unitStars
      if (unitItems.length) wire.i = unitItems
      if (holders.length) wire.h = holders
      if (grants.length) wire.x = grants
      if (pc.slotExtra > 0) wire.s = pc.slotExtra
      return wire
    }

    // preComps は紋章活用レコード数の上位 → 総レコード数の上位で足した分、の順。
    // フロントは一覧を自前で並べ替えるので、この順序は決定性のためだけのもの。
    const comps: WireComp[] = preComps.map(toWire)

    // 付与元ユニットの推定。「トレイト＋上乗せ数」ごとにカバレッジ最大のユニットを1体だけ採る。
    // 実データ（セット18）ではカ＝ジックス・ラックス・エルダードラゴンがそれぞれ
    // 別のトレイトを付与するので1対1に決まる。決まらないセットでは閾値に届かず空になる。
    const granters: TraitGranter[] = []
    for (const g of granterCounter.finish()) {
      if (!g.confident) continue
      const ti = traitIndex.get(g.traitApi)
      const ui = unitIndex.get(g.unitApi)
      if (ti === undefined || ui === undefined) continue
      granters.push([ui, ti, g.delta])
    }
    granters.sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] ?? 0) - (b[2] ?? 0))

    const out: WireStatsFile = {
      schemaVersion: 8,
      generatedAt: opts.generatedAt,
      patch: opts.targetPatch,
      tftPatch: opts.tftPatch,
      setNumber: staticData.setNumber,
      totals: {
        matches: uniqueMatches.size,
        participants,
        byRoute,
      },
      traits: traitsOut,
      emblems: emblemsOut,
      units: unitsOut,
      items: itemsOut,
      compCount: comps.length,
      granters,
      baseItemIcons: staticData.baseItemIcons,
      comps,
    }

    const diag: AggregateDiag = {
      noBoard,
      excludedUnresolvedTrait,
      boardGroupCount: map.size,
      noSigBoards,
      popularAdded,
      unresolvedTraitNames,
      unresolvedUnitNames,
      unresolvedEmblemNames,
    }

    return { out, diag }
  }

  return { add, finish }
}

/**
 * 配列版の集計（テスト・小規模用）。createStatsBuilder を配列で回す薄いラッパ。
 */
export function buildStats(
  target: LoadedRecord[],
  staticData: StaticData,
  opts: StatsBuilderOptions,
): { out: WireStatsFile; diag: AggregateDiag } {
  const builder = createStatsBuilder(staticData, opts)
  for (const lr of target) builder.add(lr.rec, lr.route)
  return builder.finish()
}

/** 先頭要素ごとにまとめる: [[a,x],[a,y],[b,z]] → [[a,x,y],[b,z]]（入力の並びを保つ）。 */
function groupFirst(pairs: [number, number][]): number[][] {
  const out: number[][] = []
  for (const [k, v] of pairs) {
    const last = out[out.length - 1]
    if (last && last[0] === k) last.push(v)
    else out.push([k, v])
  }
  return out
}

/**
 * stats*.json の書き出し形式。中身は普通の JSON（JSON.parse でそのまま読める）だが、
 * フロントが**届いた順に読めるよう**行の置き方を決めている（src/lib/statsStream.ts が読む）。
 *
 *   1行目        comps 以外の全キー。末尾は `"comps":[`
 *   2行目〜      構成を1行に1つ（最後以外は末尾に `,`）
 *   最終行       `]}`
 *
 * 辞書（紋章・ユニット等）が先頭の数KBに収まるので、フロントは構成を待たずに画面を出せる。
 */
export function serializeStatsFile(out: WireStatsFile): string {
  const { comps, ...head } = out
  const top = JSON.stringify(head)
  const lines = comps.map((c) => JSON.stringify(c)).join(',\n')
  return `${top.slice(0, -1)},"comps":[\n${lines ? `${lines}\n` : ''}]}`
}
