// アンロック制チャンピオンの解放条件を、ゲームデータ（map22.bin）と TFT 文字列表から取り出す。
//
// CDragon の `cdragon/tft/*.json` には解放条件が載らないので、ビンの生データを読む。
// 2026-11-29 時点の構造（セット16 で確認）:
//
//   TFTSetData（name = "TFTSet16"）
//     └ 名前が未解決のフィールド（"{22cc712f}"）が、トップレベルの入れ物のキーを指す
//   入れ物
//     └ "{789ea797}": { <ハッシュ>: TftUnlockableChampionData, ... }
//   TftUnlockableChampionData
//     CharacterRecord: "Characters/TFT16_Ziggs/CharacterRecords/Root"
//     "{86c68b6d}": 9                                   … 必要なプレイヤーレベル
//     "{d219bca8}": [ { DescriptionTra: "Condition_TFT16_Ziggs", RequiredValue: 2, ... } ]
//
// ハッシュ名のフィールドは CDragon が名前を解決すると改名されるので、**キー名に頼らず形で探す**:
// 条件の配列は「DescriptionTra を持つオブジェクトの配列」、入れ物は「TftUnlockableChampionData を
// 含むトップレベル値」。ユニット名もハードコードしない。

/** 1体分の解放条件。文は表示用に整形済み（アイコン記法・タグは除去）。 */
export interface UnlockInfo {
  /** 必要なプレイヤーレベル（無ければ undefined）。 */
  level?: number
  /** 条件文（en）。複数あるときは並べて出す（AND/OR はデータから読めないので文のまま見せる）。 */
  en: string[]
  /** 条件文（ja）。ja が引けない文は en を入れる。 */
  ja: string[]
}

type Json = unknown
type Obj = Record<string, Json>

const isObj = (v: Json): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

const UNLOCK_TYPE = 'TftUnlockableChampionData'
/** 必要レベルのフィールド。2026-11 時点は未解決ハッシュ。改名後の名前も拾えるようにしておく。 */
const LEVEL_KEYS = ['{86c68b6d}', 'RequiredPlayerLevel', 'PlayerLevel', 'RequiredLevel']

function containsUnlock(v: Json, depth = 0): boolean {
  if (depth > 4) return false
  if (Array.isArray(v)) return v.some((x) => containsUnlock(x, depth + 1))
  if (!isObj(v)) return false
  if (v.__type === UNLOCK_TYPE) return true
  return Object.values(v).some((x) => containsUnlock(x, depth + 1))
}

function collectUnlocks(v: Json, out: Obj[], depth = 0): void {
  if (depth > 6) return
  if (Array.isArray(v)) {
    for (const x of v) collectUnlocks(x, out, depth + 1)
  } else if (isObj(v)) {
    if (v.__type === UNLOCK_TYPE) {
      out.push(v)
      return
    }
    for (const x of Object.values(v)) collectUnlocks(x, out, depth + 1)
  }
}

/** ランク戦の TFTSetData を探す（name が "TFTSet{n}" ちょうど。PvE・ダブルアップ等の変種は除く）。 */
function findRankedSetData(bin: Obj, setNumber: number): Obj | undefined {
  const want = `TFTSet${setNumber}`
  for (const v of Object.values(bin)) {
    if (isObj(v) && v.__type === 'TFTSetData' && v.name === want) return v
  }
  return undefined
}

/** 条件文の数値。RequiredValue が無い型（特性の数など）は、名前の付いていない数値フィールドを使う。 */
function conditionValue(c: Obj): number | undefined {
  if (typeof c.RequiredValue === 'number') return c.RequiredValue
  if (typeof c.RequiredLevel === 'number') return c.RequiredLevel
  const nums = Object.entries(c).filter(([k, v]) => k !== '__type' && typeof v === 'number') as [string, number][]
  if (nums.length === 1) return nums[0][1]
  // 段階（マイルストーン）の配列しか無ければ最後の段が到達値。
  for (const v of Object.values(c)) {
    if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number')) return v[v.length - 1] as number
  }
  return undefined
}

/** ゲーム内の書式を平文にする。%i:xxx% はアイコン、<rules> は注記。 */
export function cleanText(s: string): string {
  return s
    .replace(/%i:[^%]+%/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([、。,.!?）)」])/g, '$1')
    .trim()
}

function render(template: string, c: Obj): string {
  const value = conditionValue(c)
  const filled = template.replace(/@([A-Za-z0-9_*.]+)@/g, (_m, name: string) => {
    const direct = c[name]
    if (typeof direct === 'number') return String(direct)
    if (name === 'RequiredValue' && value !== undefined) return String(value)
    return '?'
  })
  return cleanText(filled)
}

/** 文字列表は { entries: { key(小文字): text } }。 */
export type StringTable = Record<string, string>

export function stringEntries(raw: Json): StringTable {
  if (isObj(raw) && isObj(raw.entries)) return raw.entries as StringTable
  return isObj(raw) ? (raw as StringTable) : {}
}

/**
 * セット番号のランク戦で解放が必要なチャンピオン → 解放条件。
 * 見つからない（そのセットに解放機構が無い・構造が変わった）ときは空の Map と警告。
 */
export function extractUnlocks(
  bin: Json,
  en: StringTable,
  ja: StringTable,
  setNumber: number,
): { unlocks: Map<string, UnlockInfo>; warnings: string[] } {
  const unlocks = new Map<string, UnlockInfo>()
  const warnings: string[] = []
  if (!isObj(bin)) return { unlocks, warnings: ['map22.bin が読めない'] }

  const setData = findRankedSetData(bin, setNumber)
  if (!setData) return { unlocks, warnings }

  // TFTSetData の文字列値のうち、解放データの入れ物を指すもの。
  let container: Json
  for (const v of Object.values(setData)) {
    if (typeof v === 'string' && v in bin && containsUnlock(bin[v])) {
      container = bin[v]
      break
    }
  }
  if (container === undefined) return { unlocks, warnings }

  const records: Obj[] = []
  collectUnlocks(container, records)
  let missingText = 0
  for (const r of records) {
    const m = typeof r.CharacterRecord === 'string' ? /^Characters\/([^/]+)\//.exec(r.CharacterRecord) : null
    if (!m) continue
    const api = m[1]
    const conds = Object.values(r).find(
      (v): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj) && v.some((c) => 'DescriptionTra' in c),
    )
    const info: UnlockInfo = { en: [], ja: [] }
    for (const key of LEVEL_KEYS) {
      if (typeof r[key] === 'number' && (r[key] as number) > 0) {
        info.level = r[key] as number
        break
      }
    }
    for (const c of conds ?? []) {
      const key = typeof c.DescriptionTra === 'string' ? c.DescriptionTra.toLowerCase() : ''
      const tEn = en[key]
      if (!tEn) {
        missingText++
        continue
      }
      const sEn = render(tEn, c)
      const sJa = ja[key] ? render(ja[key], c) : undefined
      info.en.push(sEn)
      info.ja.push(sJa ?? sEn)
    }
    if (info.en.length === 0 && info.level === undefined) continue
    unlocks.set(api, info)
  }
  if (missingText > 0) warnings.push(`解放条件の文が文字列表に無い条件 ${missingText} 件（その条件は表示しない）`)
  return { unlocks, warnings }
}
