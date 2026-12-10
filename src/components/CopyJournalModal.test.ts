import { describe, expect, it } from 'vitest'
import type { TradeDetail } from '@shared/domain'
import { hasJournalContent, sortCopyTargetTrades } from './CopyJournalModal'

function makeTrade(overrides: Partial<TradeDetail['trade']> & { id: number }, extra?: Partial<TradeDetail>): TradeDetail {
    return {
        trade: {
            id: overrides.id,
            exchange: overrides.exchange ?? 'binance',
            externalId: null,
            symbol: overrides.symbol ?? 'BTCUSDT',
            direction: overrides.direction ?? 'long',
            marginMode: 'isolated',
            leverage: 10,
            entryPrice: overrides.entryPrice ?? 60000,
            exitPrice: overrides.exitPrice ?? 61000,
            size: 0.1,
            entryTime: overrides.entryTime ?? 1_700_000_000_000,
            exitTime: overrides.exitTime ?? 1_700_003_600_000,
            realizedPnl: 100,
            feeOpen: 0.5,
            feeClose: 0.5,
            feeOpenMaker: null,
            feeCloseMaker: null,
            fundingFee: 0,
            pnlSource: 'manual',
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
        },
        journal: extra?.journal ?? null,
        plannedRisk: extra?.plannedRisk ?? null,
        checklist: extra?.checklist ?? [],
        tags: extra?.tags ?? [],
        rMultiple: extra?.rMultiple ?? null,
    }
}

describe('CopyJournalModal helpers', () => {
    it('memprioritaskan pair sama dengan waktu berdekatan di urutan paling atas', () => {
        const baseTime = 1_700_000_000_000
        const source = makeTrade({ id: 1, symbol: 'BTCUSDT', entryTime: baseTime })
        const samePairFar = makeTrade({
            id: 2,
            symbol: 'BTCUSDT',
            entryTime: baseTime - 3 * 24 * 60 * 60 * 1000,
        })
        const otherPairRecent = makeTrade({
            id: 3,
            symbol: 'ETHUSDT',
            entryTime: baseTime + 5 * 60 * 1000,
        })
        const samePairNearby = makeTrade({
            id: 4,
            symbol: 'BTCUSDT',
            entryTime: baseTime + 10 * 60 * 1000,
        })

        const sorted = sortCopyTargetTrades(source, [
            source,
            otherPairRecent,
            samePairFar,
            samePairNearby,
        ])

        expect(sorted.map((t) => t.trade.id)).toEqual([4, 2, 3])
    })

    it('mendeteksi apakah target sudah punya isi jurnal atau planned risk', () => {
        const emptyTrade = makeTrade({ id: 10 })
        expect(hasJournalContent(emptyTrade)).toBe(false)

        const withRisk = makeTrade(
            { id: 11 },
            {
                plannedRisk: {
                    tradeId: 11,
                    plannedStop: 59000,
                    plannedTarget: 63000,
                    riskAmount: 50,
                    plannedRr: 3,
                },
            }
        )
        expect(hasJournalContent(withRisk)).toBe(true)

        const withThesis = makeTrade(
            { id: 12 },
            {
                journal: {
                    tradeId: 12,
                    setupTag: null,
                    preTradeThesis: 'Retest OB',
                    postTradeReview: null,
                    emotionTag: null,
                    executionGrade: null,
                    screenshotPath: null,
                    updatedAt: 1,
                },
            }
        )
        expect(hasJournalContent(withThesis)).toBe(true)
    })
})
