import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanText, extractUnlocks, stringEntries } from './unlocks.ts'

// 実際の map22.bin.json（2026-11-29 の PBE、セット16）の形を写したフィクスチャ。
// ランク戦（TFTSet16）と PvE（TFTSet16_PVEMODE）で別の入れ物を指し、条件文も違う。
const BIN = {
  'Maps/Shipping/Map22/Sets/TFTSet16': {
    name: 'TFTSet16',
    CoreName: 'TFTSet16',
    number: 16,
    ShopContentData: '{f430fcfa}',
    '{22cc712f}': '{78d4af89}',
    __type: 'TFTSetData',
  },
  'Maps/Shipping/Map22/Sets/TFTSet16_PVEMODE': {
    name: 'TFTSet16_PVEMODE',
    CoreName: 'TFTSet16',
    number: 16,
    '{22cc712f}': '{58545497}',
    __type: 'TFTSetData',
  },
  '{f430fcfa}': { __type: 'TftShopContentData' },
  '{78d4af89}': {
    '{789ea797}': {
      '{a}': {
        '{d219bca8}': [
          {
            '{9c2c3852}': 'TFT16_ZiggsUnlock',
            RequiredValue: 2,
            MilestoneDescriptionTra: 'ConditionMilestone_TFT16_Ziggs',
            DescriptionTra: 'Condition_TFT16_Ziggs',
            __type: '{f9983033}',
          },
        ],
        '{86c68b6d}': 9,
        CharacterRecord: 'Characters/TFT16_Ziggs/CharacterRecords/Root',
        __type: 'TftUnlockableChampionData',
      },
      '{b}': {
        '{d219bca8}': [
          {
            DescriptionTra: 'Condition_TFT16_Bard',
            RequiredValue: 3,
            '{9631656f}': [1, 2],
            __type: '{f9983033}',
          },
        ],
        CharacterRecord: 'Characters/TFT16_Bard/CharacterRecords/Root',
        __type: 'TftUnlockableChampionData',
      },
      // 特性の数の条件は RequiredValue を持たず、値が名前未解決の数値フィールドに入る。
      '{c}': {
        '{d219bca8}': [
          {
            Trait: 'Maps/Shipping/Map22/Sets/TFTSet16/Traits/TFT16_Targon',
            '{241519e9}': 4,
            '{9631656f}': [2, 3, 4],
            DescriptionTra: 'Condition_TFT16_AurelionSol',
            __type: '{f9983033}',
          },
        ],
        '{86c68b6d}': 7,
        CharacterRecord: 'Characters/TFT16_AurelionSol/CharacterRecords/Root',
        __type: 'TftUnlockableChampionData',
      },
      // 条件が2つ（ジンクスとヴァイ）。値は RequiredLevel に入る。
      '{d}': {
        '{d219bca8}': [
          { CharacterRecord: 'Characters/TFT16_Jinx/CharacterRecords/Root', RequiredLevel: 1, DescriptionTra: 'Condition_TFT16_Warwick', __type: '{x}' },
          { CharacterRecord: 'Characters/TFT16_Vi/CharacterRecords/Root', RequiredLevel: 2, DescriptionTra: 'Condition_TFT16_Warwick2', __type: '{x}' },
        ],
        CharacterRecord: 'Characters/TFT16_Warwick/CharacterRecords/Root',
        __type: 'TftUnlockableChampionData',
      },
    },
    __type: '{30b339fb}',
  },
  '{58545497}': {
    '{789ea797}': {
      '{a}': {
        '{d219bca8}': [{ DescriptionTra: 'Condition_TFT16_Bard_PVE', RequiredValue: 10, __type: '{f9983033}' }],
        CharacterRecord: 'Characters/TFT16_Bard/CharacterRecords/Root',
        __type: 'TftUnlockableChampionData',
      },
    },
    __type: '{30b339fb}',
  },
}

const EN = stringEntries({
  entries: {
    condition_tft16_ziggs: 'A %i:TFT16Yordle%&nbsp;Yordle or a %i:TFT16Zaun%&nbsp;Zaunite with @RequiredValue@ items equipped',
    condition_tft16_bard: 'Reroll @RequiredValue@ times before Stage 2 Carousel',
    condition_tft16_bard_pve: 'Reroll @RequiredValue@ times before 1-6',
    condition_tft16_aurelionsol: '@RequiredValue@ unique %i:TFT16Targon%&nbsp;Targonians',
    condition_tft16_warwick: 'Jinx with @RequiredValue@ item equipped',
    condition_tft16_warwick2: 'Vi with @RequiredValue@ item equipped',
  },
})
const JA = stringEntries({
  entries: {
    condition_tft16_ziggs: 'アイテムを@RequiredValue@個装備した%i:TFT16Yordle%「ヨードル」または%i:TFT16Zaun%「ゾウン」',
    condition_tft16_bard: 'ステージ2のドラフトまでに@RequiredValue@回リロールする',
  },
})

test('extractUnlocks: ランク戦の入れ物だけを読み、条件文に値を埋める', () => {
  const { unlocks, warnings } = extractUnlocks(BIN, EN, JA, 16)
  assert.deepEqual(warnings, [])
  assert.deepEqual([...unlocks.keys()].sort(), ['TFT16_AurelionSol', 'TFT16_Bard', 'TFT16_Warwick', 'TFT16_Ziggs'])
  assert.deepEqual(unlocks.get('TFT16_Ziggs'), {
    level: 9,
    en: ['A Yordle or a Zaunite with 2 items equipped'],
    ja: ['アイテムを2個装備した「ヨードル」または「ゾウン」'],
  })
  // PvE の「1-6 までに10回」ではなく、ランク戦の文。
  assert.deepEqual(unlocks.get('TFT16_Bard'), {
    en: ['Reroll 3 times before Stage 2 Carousel'],
    ja: ['ステージ2のドラフトまでに3回リロールする'],
  })
})

test('extractUnlocks: RequiredValue の無い条件は名前の無い数値・RequiredLevel から埋める。ja が無ければ en', () => {
  const { unlocks } = extractUnlocks(BIN, EN, JA, 16)
  assert.deepEqual(unlocks.get('TFT16_AurelionSol'), { level: 7, en: ['4 unique Targonians'], ja: ['4 unique Targonians'] })
  assert.deepEqual(unlocks.get('TFT16_Warwick')?.en, ['Jinx with 1 item equipped', 'Vi with 2 item equipped'])
})

test('extractUnlocks: 解放機構の無いセットは空', () => {
  const { unlocks, warnings } = extractUnlocks(BIN, EN, JA, 18)
  assert.equal(unlocks.size, 0)
  assert.deepEqual(warnings, [])
})

test('cleanText: アイコン記法・改行・注記タグを平文にする', () => {
  assert.equal(
    cleanText('Win 2 combats with Azir.<br><rules>(Gets harder!) </rules>'),
    'Win 2 combats with Azir. (Gets harder!)',
  )
  assert.equal(cleanText('%i:scaleSV%&nbsp;Omnivamp'), 'Omnivamp')
})
