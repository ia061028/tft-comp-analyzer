import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EmblemContext } from './cdragon.ts'

// collect.ts はモジュール読み込み時に RIOT_API_KEY を要求して未設定なら exit する。
// テストでは収集を一切行わない（エントリガードにより main は走らない）ので、ダミー値を入れてから import する。
process.env.RIOT_API_KEY ??= 'RGAPI-test-key-not-used'
const { buildRecords, decidePoolMode, samplePool, collectStartTime } = await import('./collect.ts')
const { config } = await import('./config.ts')
const { entryEarliestSinceMs } = await import('./patches.ts')

/** セット18 相当の紋章コンテキスト（getEmblemContext の出力を手で組んだもの）。 */
function makeEmblemCtx(): EmblemContext {
  return {
    // セット18 の紋章は CDragon 上 incompatibleTraits が空だが、
    // アイコン置き場＋"... Emblem" 名で紋章と判定され、この集合に入る。
    emblemSet: new Set(['DA_18_EmblemVanguard']),
    knownItems: new Set([
      'DA_18_EmblemVanguard',
      'DA_RedBuff',
      'DA_SpearOfShojin',
      'DA_Component_BFSword',
    ]),
    // 紋章は完成アイテムに含めない（推奨アイテム欄に紋章が混ざらないこと）。
    completedItems: new Set(['DA_RedBuff', 'DA_SpearOfShojin']),
  }
}

/** Riot match-v1 の最小サブセット。buildRecords が読むフィールドのみ。 */
function makeDetail(overrides: Record<string, unknown> = {}) {
  return {
    info: {
      queue_id: 1100,
      tft_game_type: 'standard',
      game_version: 'Version 16.17.700.1234 (Aug 26 2026/...)',
      tft_set_number: 18,
      game_datetime: 1787000000000,
      participants: [
        {
          placement: 1,
          level: 9,
          traits: [
            { name: 'DA_18_Vanguard', tier_current: 2, style: 3, num_units: 4 },
            { name: 'DA_18_Elderwood', tier_current: 0, style: 0, num_units: 1 },
          ],
          units: [
            {
              character_id: 'DA_Gromp18_AP',
              tier: 2,
              itemNames: ['DA_RedBuff', 'DA_18_EmblemVanguard', 'DA_SpearOfShojin'],
            },
            { character_id: 'DA_Murkwolf18', tier: 3, itemNames: [] },
          ],
        },
      ],
      ...overrides,
    },
  }
}

test('buildRecords: セット18 の紋章が e/eh に入り、完成アイテム(ui)には混ざらない', () => {
  const recs = buildRecords('VN2_1', makeDetail() as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.equal(recs.length, 1)
  const r = recs[0]
  assert.deepEqual(r.e, ['DA_18_EmblemVanguard'])
  assert.deepEqual(r.eh, ['DA_Gromp18_AP'])
  assert.deepEqual(r.ui, [['DA_RedBuff', 'DA_SpearOfShojin'], []])
})

test('buildRecords: オーグメントが返っていれば a に記録し、無ければ項目を作らない', () => {
  const withAug = makeDetail() as unknown as { info: { participants: Record<string, unknown>[] } }
  withAug.info.participants[0].augments = ['TFT18_Augment_A', 'TFT18_Augment_B']
  const recs = buildRecords('VN2_1', withAug as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.deepEqual(recs[0].a, ['TFT18_Augment_A', 'TFT18_Augment_B'])

  const none = buildRecords('VN2_1', makeDetail() as never, makeEmblemCtx())
  assert.ok(none !== null)
  assert.equal('a' in none[0], false)

  const empty = makeDetail() as unknown as { info: { participants: Record<string, unknown>[] } }
  empty.info.participants[0].augments = []
  const recsEmpty = buildRecords('VN2_1', empty as never, makeEmblemCtx())
  assert.ok(recsEmpty !== null)
  assert.equal('a' in recsEmpty[0], false)
})

test('buildRecords: tft_set_number を s に記録する', () => {
  const recs = buildRecords('VN2_1', makeDetail() as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.equal(recs[0].s, 18)
})

test('buildRecords: tft_set_number が無い場合 s は undefined', () => {
  const detail = makeDetail() as unknown as { info: Record<string, unknown> }
  delete detail.info.tft_set_number
  const recs = buildRecords('VN2_1', detail as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.equal(recs[0].s, undefined)
})

test('buildRecords: game_version から major.minor を取り出す', () => {
  const recs = buildRecords('VN2_1', makeDetail() as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.equal(recs[0].v, '16.17')
})

test('buildRecords: game_version がプレースホルダなら set 番号から v を合成する', () => {
  // Unreal 版 TFT の実データ。数値が1つも入っていない。
  // ここで生文字列のまま v にすると compareVersions が最小値扱いし、prune が新セットを即削除する。
  const recs = buildRecords(
    'KR_1',
    makeDetail({ game_version: 'TFT Unreal Version ?.?.?.?' }) as never,
    makeEmblemCtx(),
  )
  assert.ok(recs !== null)
  assert.equal(recs[0].v, '18.0')
  assert.equal(recs[0].s, 18)
})

test('buildRecords: プレースホルダで set 番号も無ければ生文字列のまま', () => {
  const detail = makeDetail({ game_version: 'TFT Unreal Version ?.?.?.?' }) as unknown as {
    info: Record<string, unknown>
  }
  delete detail.info.tft_set_number
  const recs = buildRecords('KR_1', detail as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.equal(recs[0].v, 'TFT Unreal Version ?.?.?.?')
})

test('buildRecords: TFT表記の game_version でもそのまま major.minor を取る', () => {
  // Riot が game_version を修正して TFT 表記になった場合も壊れないこと。
  const recs = buildRecords(
    'VN2_1',
    makeDetail({ game_version: 'Version 18.1.700.1234' }) as never,
    makeEmblemCtx(),
  )
  assert.ok(recs !== null)
  assert.equal(recs[0].v, '18.1')
})

test('buildRecords: 発動トレイトのみ t/tc に入る', () => {
  const recs = buildRecords('VN2_1', makeDetail() as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.deepEqual(recs[0].t, { DA_18_Vanguard: 3 })
  assert.deepEqual(recs[0].tc, { DA_18_Vanguard: 4 })
})

test('buildRecords: ランク戦(1100)/standard 以外は null', () => {
  assert.equal(buildRecords('VN2_1', makeDetail({ queue_id: 1090 }) as never, makeEmblemCtx()), null)
  assert.equal(
    buildRecords('VN2_1', makeDetail({ tft_game_type: 'turbo' }) as never, makeEmblemCtx()),
    null,
  )
})

test('buildRecords: CDragon が知らないアイテムは紋章候補として拾う（パッチ追従遅延対策）', () => {
  const detail = makeDetail() as unknown as {
    info: { participants: { units: { itemNames: string[] }[] }[] }
  }
  detail.info.participants[0].units[1].itemNames = ['DA_18_EmblemUnknownBrandNew']
  const recs = buildRecords('VN2_1', detail as never, makeEmblemCtx())
  assert.ok(recs !== null)
  assert.deepEqual(recs[0].e, ['DA_18_EmblemVanguard', 'DA_18_EmblemUnknownBrandNew'])
  assert.deepEqual(recs[0].eh, ['DA_Gromp18_AP', 'DA_Murkwolf18'])
})

// ---- 母集団モード ----

test('decidePoolMode: Master 以上が閾値以上なら highTier、未満なら fallback（境界含む）', () => {
  assert.equal(decidePoolMode(500, 500), 'highTier')
  assert.equal(decidePoolMode(499, 500), 'fallback')
  assert.equal(decidePoolMode(0, 500), 'fallback')
})

test('samplePool: 上限以下はそのまま（順序保持）、超えたら上限件数に間引く', () => {
  const small = ['a', 'b', 'c']
  assert.deepEqual(samplePool(small, 3), ['a', 'b', 'c'])
  const big = Array.from({ length: 100 }, (_, i) => i)
  const sampled = samplePool(big, 10)
  assert.equal(sampled.length, 10)
  assert.equal(new Set(sampled).size, 10)
})

test('collectStartTime: 配信済みの直近 collectPatchesBack パッチの配信開始（既定は最新パッチのみ）', () => {
  // collectStartTime は patchSchedule の最大セットのエントリだけを見る（旧セットは収集対象外）。
  // スケジュールが複数セットにまたがっても成り立つよう、最大セットの中で並べて確かめる。
  const major = (e: { patch: string }) => Number(e.patch.split('.')[0])
  const latestSet = Math.max(...config.patchSchedule.map(major))
  const entries = config.patchSchedule.filter((e) => major(e) === latestSet)
  const since = (i: number) => Math.floor(entryEarliestSinceMs(entries[i]) / 1000)
  // 各エントリの配信翌日: そこから collectPatchesBack 個前のエントリの配信開始が下限になる。
  entries.forEach((entry, i) => {
    const nowMs = Date.parse(entry.since) + 86400_000
    const idx = Math.max(0, i + 1 - config.collectPatchesBack)
    assert.equal(collectStartTime(nowMs), Math.max(config.collectSinceEpoch, since(idx)))
  })
  // 遠い未来（全エントリ配信済み）: 末尾から collectPatchesBack 番目の since。
  const far = Date.parse('2099-01-01T00:00:00Z')
  const idx = Math.max(0, entries.length - config.collectPatchesBack)
  assert.equal(collectStartTime(far), Math.max(config.collectSinceEpoch, since(idx)))
})
