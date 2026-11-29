// 収集側（collector/）とフロントエンド（src/）の両方から参照される型定義

/** data/state/records/{route}.ndjson の1行 ＝ 参加者1人分の収集レコード */
export interface ParticipantRecord {
  /** マッチID（例: "SG2_88412345"） */
  m: string
  /** パッチ（例: "16.11"）。game_version 由来の major.minor。 */
  v: string
  /**
   * TFTセット番号（tft_set_number）。旧レコードは欠落。
   * game_version だけではセット境界を分離できない場合（同一パッチでセットが切り替わる等）に、
   * 集計対象セットを一次情報で絞るために記録する。
   */
  s?: number
  /** 順位 1-8 */
  p: number
  /** 発動トレイト（tier_current>=1）→ style（1=ブロンズ,2=シルバー,3=ゴールド,4=プリズム） */
  t: Record<string, number>
  /**
   * 発動トレイト → ユニット数(num_units)。例: ブローラー2なら2（旧レコードは欠落）。
   * 静的データに出ない特性の上乗せ（ラックスの選択特性・カ＝ジックスの進化・
   * エルダードラゴンのリフトビースト2体分）を逆算する一次情報。aggregate-core の
   * inferTraitGrants が使う。発動済みトレイトしか入らないので、未発動の付与は見えない。
   */
  tc?: Record<string, number>
  /** 装備された紋章アイテムの apiName（重複保持・発動フィルタは集計時に適用） */
  e: string[]
  /** e と同インデックスで対応する装備ユニットの character_id（旧レコードは欠落） */
  eh?: string[]
  /** 盤面ユニットの character_id */
  u: string[]
  /** u と同インデックスで対応する、そのユニットの完成アイテム apiName 群（旧レコードは欠落） */
  ui?: string[][]
  /** u と同インデックスで対応する、そのユニットのスターレベル(1-3)（旧レコードは欠落） */
  us?: number[]
  /** プレイヤーレベル */
  lv: number
  /** game_datetime（epoch秒） */
  ts: number
  /** 選んだオーグメントの apiName（Riot が返した試合だけ。2026-09-24 から記録） */
  a?: string[]
}

export interface TraitInfo {
  api: string
  name: string
  /** 日本語表示名 */
  nameJa: string
  icon: string
  /** 発動ティア [minUnits, style]（昇順）。発動数・配色の算出に使う。 */
  tiers: [number, number][]
  /** 固有特性（その特性を持つチャンピオンが1体だけ）。summary.json だけが持つ（2026-09-24 から）。 */
  unique?: boolean
}

export interface EmblemInfo {
  api: string
  name: string
  /** 日本語表示名 */
  nameJa: string
  /** traits 配列へのインデックス */
  trait: number
  icon: string
  /** 合成素材分類: none=合成不可, spatula=へら系, fryingpan=フライパン系 */
  base: 'none' | 'spatula' | 'fryingpan'
  /** 合成レシピ（コンポーネントのアイコンURL 2つ）。合成不可は undefined */
  recipe?: [string, string]
}

export interface UnitInfo {
  api: string
  name: string
  /** 日本語表示名 */
  nameJa: string
  cost: number
  icon: string
  /** チームプランナーの team_planner_code（CDragon の tftchampions-teamplanner.json）。定義に無い駒は0 */
  code: number
  /** このユニットが所持するトレイト（traits 配列インデックス）。発動数の算出に使う。 */
  traits: number[]
  /**
   * アンロック制チャンピオンの解放条件（ゲームデータ由来。collector/unlocks.ts）。
   * 解放の要らない駒・解放機構の無いセットでは無い。
   * lv = 必要なプレイヤーレベル、en/ja = 条件文（複数あれば並べる）。
   */
  unlock?: { lv?: number; en: string[]; ja: string[] }
}

export interface ItemInfo {
  api: string
  name: string
  /** 日本語表示名 */
  nameJa: string
  icon: string
  /** 合成レシピ（コンポーネントのアイコンURL 2つ） */
  recipe?: [string, string]
}

/**
 * 紋章活用シグネチャ: 「活用された紋章の多重集合」が同一のレコード群。
 *
 * 活用の定義: 装備している AND その紋章が発動段を上げている（枚数ぶん外すと段が下がる）。
 * 段が変わらない紋章は装備していても活用に数えない。同一紋章を複数装備した場合は
 * 段の維持に要る枚数だけを数える。判定は collector の classifyEmblems。
 */
export interface EmblemSig {
  /** 活用された紋章 idx の多重集合（昇順。同一紋章2個なら同じ idx が2つ入る）。 */
  e: number[]
  n: number
  top4: number
  win: number
  /** 順位合計。平均順位 = p / n。 */
  p: number
}

/**
 * ユニットの静的トレイトにも紋章にも現れない特性の上乗せ。
 *
 * セット18 の例: ラックス（選んだ1特性が2体分）、カ＝ジックス（進化で最大4特性を追加取得）、
 * エルダードラゴン（リフトビーストを2体分）。いずれも CDragon の champion.traits には出ない。
 * 実レコードの `traits[].num_units` と静的トレイト＋紋章の期待値との差分から逆算する。
 *
 * 選択制の機構（ラックス・カ＝ジックス）は構成ごとに選択が分かれるので、
 * 構成の中で何割がその選択だったかを share として持つ。
 */
export interface TraitGrant {
  /** traits 配列インデックス。 */
  trait: number
  /** 上乗せ数（ラックスなら2、カ＝ジックス／エルダードラゴンなら1）。 */
  delta: number
  /** この上乗せが観測されたレコード数。 */
  n: number
  /** 逆算できたレコード中でこの上乗せが占める割合(0-1)。選択のばらつきを見せるために持つ。 */
  share: number
}

/**
 * 構成 = 盤面ユニット集合が完全一致するレコード群（召喚除外）。
 * 紋章活用は sigs から、選択紋章に応じてランタイムで算出する。
 */
export interface CompStats {
  /** 盤面ユニット（units 配列インデックス、コスト順）。構成キー兼表示。 */
  units: number[]
  /** この盤面の総レコード数。 */
  n: number
  /** units と同順の代表スターレベル(1-3、不明は0)。 */
  unitStars: number[]
  /** キャリー中心の推奨完成アイテム [unitIdx, itemIdx]（ユニットごとに並ぶ）。 */
  unitItems: [number, number][]
  /** 各紋章を最も多く装備したユニット [emblemIdx, unitIdx]（紋章ごとに装備回数の多い順。発動ゲート済み）。 */
  holders: [number, number][]
  /** 紋章活用シグネチャ群。紋章を使わない人気盤面では空。 */
  sigs: EmblemSig[]
  /**
   * 紋章の有無を問わない全レコードの成績（n は comp.n）。紋章を選ばずチャンピオンだけで
   * 絞るときの行になる。schemaVersion 6 以前のファイルには無い。
   */
  total?: { top4: number; win: number; p: number }
  /** 静的トレイト・紋章の外で加算されていた特性（share 降順）。 */
  grants: TraitGrant[]
  /**
   * 盤面ユニット数に対する追加の盤面枠（最頻値）。
   * エルダードラゴンのように1体で2枠使うユニットが居ると 1 になる。
   * 実効盤面サイズ = units.length + slotExtra。ティアの同体数コホートはこちらで切る。
   */
  slotExtra: number
}

/** オンディスク圧縮形式の構成（stats.json）。data.ts の decodeStats で CompStats へ復元。 */
export interface WireComp {
  /** units */
  u: number[]
  n: number
  /**
   * 紋章の有無を問わない全レコードの成績 [top4, win, p]（n はこの構成の n）。
   * 紋章を選ばずチャンピオンだけで絞るときの行になる。schemaVersion 6 以前のファイルには無い。
   */
  a?: [number, number, number]
  /** unitStars（全0なら省略） */
  k?: number[]
  /**
   * unitItems（空なら省略）。schemaVersion 8 からユニットごとに [unitIdx, itemIdx...]。
   * 7 以前は [unitIdx, itemIdx, 回数] の組（回数はフロントで使っていなかったので 8 で外した）。
   */
  i?: number[][]
  /**
   * holders（空なら省略）。schemaVersion 8 から紋章ごとに [emblemIdx, unitIdx...]（装備回数の多い順）。
   * 7 以前は [emblemIdx, unitIdx, 回数] の組。
   */
  h?: number[][]
  /** sigs: [活用紋章idx[], n, top4, win, p] */
  g: [number[], number, number, number, number][]
  /** grants: [traitIdx, delta, n]（空なら省略）。share は n / comp.n で復元する。 */
  x?: [number, number, number][]
  /** slotExtra（0 なら省略）。 */
  s?: number
}

/**
 * 特性を上乗せするユニットの推定 [unitIdx, traitIdx, delta]。
 *
 * 「この上乗せは誰のものか」をユニット名で決め打ちしないための実測ベースの対応表。
 * 集計時に「トレイト t が delta だけ上乗せされたレコードのうち、ユニット u が盤面に居た割合」が
 * ほぼ 1 のものだけを採用する（GRANTER_MIN_COVERAGE）。
 *
 * **上乗せ数ごとに分けて数える**。同じトレイトでも由来ごとに上乗せ数が違い、
 * 混ぜるとユニットの同席率が薄まって誰も閾値に届かなくなる。実測では
 * フェイの +2 はラックス同席率 100% なのに、+1 を混ぜると 80.7% まで落ちていた。
 * +1 側のようなユニット由来でない上乗せ（セット18 ではウィスプ等の一時効果と見られる）は
 * どのユニットにも寄らないので、閾値に届かず自然に落ちる。
 *
 * delta が欠けている旧ファイル（schemaVersion 5）はトレイトだけで照合する。
 */
export type TraitGranter = [number, number, number] | [number, number]

/**
 * パッチ別集計ファイルの一覧（全ファイルに同じ内容で埋め込む）。
 * フロントはこれをパッチ選択 UI に使い、選択に応じて file を fetch する。
 */
export interface PatchIndexEntry {
  /** 選択キー。"all" は全パッチ合算、"recent{N}d" は直近 N 日、それ以外は TFT パッチ表記（例 "18.2"）。 */
  key: string
  /** 表示ラベル（"all" は "18.1–18.2" のような範囲表記。UI 側で「全体」に置き換える）。 */
  label: string
  /** public/data/ 直下のファイル名（既定ビューは "stats.json"）。 */
  file: string
  /** そのビューのユニークマッチ数。 */
  matches: number
}

/** stats.json 全体のオンディスク圧縮形式。 */
export interface WireStatsFile {
  schemaVersion: 8
  generatedAt: string
  patch: string
  tftPatch: string
  setNumber: number
  totals: {
    matches: number
    participants: number
    byRoute: Record<string, number>
  }
  traits: TraitInfo[]
  emblems: EmblemInfo[]
  units: UnitInfo[]
  items: ItemInfo[]
  /** comps の件数。フロントが構成を読み込み中に進み具合を出すのに使う（旧ファイルは欠落）。 */
  compCount?: number
  /** 書き出しでは最後のキーになる（collector の serializeStatsFile）。 */
  comps: WireComp[]
  /** 特性を上乗せするユニットの推定（旧ファイルは欠落）。 */
  granters?: TraitGranter[]
  baseItemIcons?: { spatula: string; fryingPan: string }
  /** パッチ別ビューの一覧（旧ファイルは欠落＝単一ビュー）。 */
  patches?: PatchIndexEntry[]
}

/** public/data/stats.json をデコードしたフロント内部の表現。 */
export interface StatsFile {
  schemaVersion: number
  generatedAt: string
  /** 内部パッチキー（game_version 由来、例 "16.12"。全パッチ合算ビューは "all"） */
  patch: string
  /** 表示用 TFT バージョン（例 "17.5"。未マップ時は patch にフォールバック。合算ビューは範囲表記） */
  tftPatch: string
  setNumber: number
  totals: {
    matches: number
    participants: number
    byRoute: Record<string, number>
  }
  traits: TraitInfo[]
  emblems: EmblemInfo[]
  units: UnitInfo[]
  items: ItemInfo[]
  comps: CompStats[]
  /** 特性を上乗せするユニットの推定。旧ファイルでは空配列。 */
  granters: TraitGranter[]
  /** 合成素材アイコン（紋章グリッドのカテゴリヘッダ用） */
  baseItemIcons?: { spatula: string; fryingPan: string }
  /** パッチ別ビューの一覧（このファイル自身も含む）。1件以下ならパッチ選択 UI は出さない。 */
  patches: PatchIndexEntry[]
}

/**
 * 成績の集計値 [人数, 順位合計, Top4 数, 1位数, レベル合計]。
 * 平均順位 = [1] / [0]、平均レベル = [4] / [0]。
 */
export type WireRecordStat = [number, number, number, number, number]

/**
 * 統計ページの1ビュー（パッチ、または全パッチ合算）。
 *
 * 構成一覧（WireComp の sig）は紋章を活用した試合しか持たないので、ここは**全参加者**を数える。
 */
export interface WireSummaryView {
  /** PatchIndexEntry.key と同じ（"all" は全パッチ合算）。 */
  key: string
  label: string
  matches: number
  participants: number
  /** 紋章ごとの成績（活用した参加者）。[emblems の idx, 成績] */
  emblems: [number, WireRecordStat][]
  /** 紋章を1枚も活用していない参加者。 */
  noEmblem: WireRecordStat
  /**
   * 特性 × 発動段の成績。[traits の idx, 段の下限体数, 全体, 紋章あり, 紋章なし]
   * 紋章あり ＝ その特性の紋章が段を上げている。紋章なし ＝ その特性の紋章を装備していない。
   * 装備しているが段を上げていない参加者は「全体」にだけ入る。
   */
  traits: [number, number, WireRecordStat, WireRecordStat, WireRecordStat][]
  /** 選択駒が選んだ特性の成績。[choosers の idx, traits の idx, 成績]（2026-09-24 から） */
  picks?: [number, number, WireRecordStat][]
  /** 選択駒の有無の区分ごとの内訳（2026-09-24 から）。1人はどれか1つに入り、画面は条件に合う区分を足す。 */
  cells?: WireSummaryCell[]
}

/**
 * 統計ページの絞り込みの最小区分。選択駒の有無（ビット i ＝ choosers[i] が盤面に居る）。
 * 2026-09-24 の一時期のファイルはレベル区分でも分けていた（lv）。足せば同じなので画面は lv を見ない。
 */
export interface WireSummaryCell {
  lv?: LevelKey
  c: number
  participants: number
  emblems: WireSummaryView['emblems']
  noEmblem: WireRecordStat
  traits: WireSummaryView['traits']
  picks: NonNullable<WireSummaryView['picks']>
}

/**
 * 選択駒: 盤面に置くと、プレイヤーが選んだ特性を上乗せする駒（セット18 ではラックスとカ＝ジックス）。
 * 集計が上乗せの実測から決める。
 */
export interface WireSummaryChooser {
  api: string
  name: string
  nameJa: string
  cost: number
  icon: string
  /** 選べる特性（traits の idx）。 */
  traits: number[]
}

/** 統計ページの平均レベルのふるい分け。"7" は 7.5 未満、"10" は 9.5 以上、他はその値 ±0.5。 */
export type LevelKey = '7' | '8' | '9' | '10'

/** public/data/summary.json（統計ページ用）。 */
export interface WireSummaryFile {
  schemaVersion: 1
  generatedAt: string
  setNumber: number
  /** 既定ビューの key（構成一覧の既定パッチと同じ）。 */
  defaultKey: string
  traits: TraitInfo[]
  emblems: EmblemInfo[]
  /** 選択駒（2026-09-24 から）。無い・空ならラックス等の切り替えは出さない。 */
  choosers?: WireSummaryChooser[]
  views: WireSummaryView[]
}

/**
 * 統計ページの掘り下げ（public/data/drill-<ビュー>.json）。特性の段ごとに、相方特性で分けた「構成の型」。
 * 型ごとの駒: [unitIdx, 採用人数, 星3人数, 星3の順位合計, 星3以外の順位合計]。
 * 星3以外は「採用人数 − 星3人数」人ぶん（星の記録が無い旧レコードもこちらに入る）。
 */
export type WireDrillUnit = [number, number, number, number, number]

export interface WireDrillType {
  /** 相方特性（traits の idx）。他に段のある特性が無い盤面は -1、上限より後ろの型をまとめた行は -2。 */
  p: number
  s: WireRecordStat
  /** 最頻の盤面（units の idx）。まとめ行は空。 */
  b: number[]
  /** その盤面の [人数, 順位合計]（数え始めてからの下限値）。 */
  bs: [number, number]
  /** 旧形式のレベル区分ごとの最頻盤面 [区分, 盤面, 人数, 順位合計]。今は l に置き換わり、書き出さない。 */
  bl?: [LevelKey, number[], number, number][]
  /**
   * プレイヤーレベルの区分ごとの内訳。画面でレベルを選んだときは型の数字・駒・最多の盤面を全部こちらから出す
   * （盤面だけレベル別だと、駒の採用率に別レベルの人が混ざって盤面と食い違う）。
   * ファイルには書かず、drill-<ビュー>-lv.json（WireDrillLevelsFile）から読み込み時に付ける。
   * 無いときは bl と型の平均Lvで代用する。
   */
  l?: WireDrillLevel[]
  /** 採用率の高い順。まとめ行は空。 */
  u: WireDrillUnit[]
}

/** 型のプレイヤーレベル区分ごとの内訳。人の居ない区分は出さない。まとめ行は s だけ（b, u は空）。 */
export interface WireDrillLevel {
  k: LevelKey
  s: WireRecordStat
  b: number[]
  bs: [number, number]
  u: WireDrillUnit[]
}

export interface WireDrillRow {
  /** traits の idx と段の下限体数（summary.json の特性行と同じキー） */
  t: number
  m: number
  /** [全体, 紋章あり, 紋章なし]。人数の多い順。 */
  sp: [WireDrillType[], WireDrillType[], WireDrillType[]]
}

/**
 * drill-<ビュー>-lv.json。型ごとのレベル区分の内訳を、drill-<ビュー>.json と同じ並び（rows / sp / 型の順）で持つ。
 * 駒の idx は drill-<ビュー>.json の units。レベルを選んだときだけ読む（全Lv の表示を重くしない）。
 */
export interface WireDrillLevelsFile {
  schemaVersion: 1
  generatedAt: string
  key: string
  rows: { t: number; m: number; sp: [WireDrillLevel[][], WireDrillLevel[][], WireDrillLevel[][]] }[]
}

export interface WireDrillUnitInfo {
  api: string
  name: string
  nameJa: string
  cost: number
  icon: string
}

export interface WireDrillFile {
  schemaVersion: 1
  generatedAt: string
  key: string
  /** traits の api（idx は summary.json の traits と同じ並び）。読み手はこれで食い違いを検出する。 */
  traits: string[]
  units: WireDrillUnitInfo[]
  rows: WireDrillRow[]
}
