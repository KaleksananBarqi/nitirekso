import { describe, expect, it } from 'vitest'
import type { TradeDetail } from '../../../shared/domain'
import { buildTradeAtlasGraph } from './trade-atlas'

function makeTrade(
    id: number,
    entryIsoUtc: string,
    netPnl: number,
    tags: string[] = [],
    setupTag: string | null = 'Sweep'
): TradeDetail {
    const entryTime = new Date(entryIsoUtc).getTime()
    return {
        trade: {
            id,
            exchange: 'mexc',
            externalId: `atlas-${id}`,
            symbol: 'BTCUSDT',
            direction: 'long',
            entryTime,
            exitTime: entryTime + 10 * 60 * 1000,
            entryPrice: 100000,
            exitPrice: netPnl >= 0 ? 101000 : 99000,
            size: 0.1,
            leverage: 10,
            marginMode: 'isolated',
            realizedPnl: netPnl,
            pnlSource: 'manual',
            feeOpen: 0,
            feeClose: 0,
            feeOpenMaker: null,
            feeCloseMaker: null,
            fundingFee: 0,
            createdAt: entryTime,
            updatedAt: entryTime
        },
        journal: {
            tradeId: id,
            setupTag,
            preTradeThesis: null,
            postTradeReview: null,
            emotionTag: 'Tenang',
            executionGrade: 'A',
            screenshotPath: null,
            updatedAt: entryTime
        },
        plannedRisk: null,
        checklist: [],
        tags: tags.map((name, idx) => ({ id: idx + 1, name })),
        rMultiple: 1
    }
}

describe('Trade Atlas Graph Engine', () => {
    it('menghasilkan 1 node tunggal per trade di primaryTag meski punya 3 tag, dan tetap terhubung lewat sharedTags', () => {
        const trades = [
            makeTrade(1, '2026-07-15T13:15:00Z', 120, ['sweep', 'ny-am', 'fvg']),
            makeTrade(2, '2026-07-15T13:30:00Z', -50, ['breakout', 'fvg'])
        ]

        const graph = buildTradeAtlasGraph(trades, {
            lobeMode: 'primaryTag',
            edgeMode: 'sharedTags',
            hidePnl: false
        })

        expect(graph.nodes).toHaveLength(2)
        expect(graph.edges).toHaveLength(1)
        expect(graph.edges[0]?.reasonLabel).toContain('#fvg')
    })

    it('menghasilkan posisi 3D dan 2D yang 100% deterministik pada pemanggilan berulang', () => {
        const trades = [
            makeTrade(10, '2026-07-15T13:15:00Z', 150, ['sweep']),
            makeTrade(20, '2026-07-15T14:15:00Z', -80, ['sweep'])
        ]

        const g1 = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'sharedTags',
            hidePnl: false
        })
        const g2 = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'sharedTags',
            hidePnl: false
        })

        expect(g1.nodes.map((n) => n.position3d)).toEqual(g2.nodes.map((n) => n.position3d))
        expect(g1.nodes.map((n) => n.position2d)).toEqual(g2.nodes.map((n) => n.position2d))
    })

    it('menyeragamkan seluruh radius node menjadi 6 saat hidePnl aktif', () => {
        const trades = [
            makeTrade(1, '2026-07-15T13:15:00Z', 5),
            makeTrade(2, '2026-07-15T13:20:00Z', 15000)
        ]

        const visible = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'sameSymbol',
            hidePnl: false
        })
        const hidden = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'sameSymbol',
            hidePnl: true
        })

        expect(visible.nodes[0]?.radius).not.toBe(visible.nodes[1]?.radius)
        expect(hidden.nodes.every((n) => n.radius === 6)).toBe(true)
    })

    it('membatasi jumlah edge isPrimaryVisible agar tidak meledak saat 100 trade berbagi 1 tag sama', () => {
        const trades = Array.from({ length: 100 }, (_, i) =>
            makeTrade(i + 1, new Date(Date.UTC(2026, 6, 15, 13, i)).toISOString(), i % 2 === 0 ? 50 : -30, ['sweep'])
        )

        const graph = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'sharedTags',
            hidePnl: false
        })

        const primaryEdges = graph.edges.filter((e) => e.isPrimaryVisible)
        // Dengan K=3 per node untuk 100 node, jumlah edge primer maksimal <= 300 (jauh di bawah 4950)
        expect(primaryEdges.length).toBeGreaterThan(0)
        expect(primaryEdges.length).toBeLessThanOrEqual(300)
    })

    it('menghubungkan trade kronologis pada sesi hari yang sama di mode streakChain dan memutus hari berjauhan', () => {
        const trades = [
            makeTrade(1, '2026-07-15T13:00:00Z', -50),
            makeTrade(2, '2026-07-15T13:20:00Z', -60),
            makeTrade(3, '2026-07-18T13:00:00Z', 100)
        ]

        const graph = buildTradeAtlasGraph(trades, {
            lobeMode: 'qtDaily',
            edgeMode: 'streakChain',
            hidePnl: false
        })

        expect(graph.edges).toHaveLength(1)
        expect(graph.edges[0]?.sourceTradeId).toBe(1)
        expect(graph.edges[0]?.targetTradeId).toBe(2)
        expect(graph.edges[0]?.reasonLabel).toBe('Streak 20m · Revenge Risk')
    })
})
