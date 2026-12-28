import { describe, expect, it } from 'vitest'
import type { TradeDetail } from '../../../shared/domain'
import {
    buildQtAnalyticsReport,
    extractNyParts,
    resolveQtMoment
} from './quarterly-theory'
import { compilePerformanceReport } from './performance-report'

function makeTrade(id: number, entryIsoUtc: string, netPnl: number, rMultiple: number | null = 1): TradeDetail {
    const entryTime = new Date(entryIsoUtc).getTime()
    return {
        trade: {
            id,
            exchange: 'mexc',
            externalId: `t-${id}`,
            symbol: 'BTCUSDT',
            direction: 'long',
            entryTime,
            exitTime: entryTime + 15 * 60 * 1000,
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
            setupTag: 'Sweep',
            preTradeThesis: null,
            postTradeReview: null,
            emotionTag: 'Tenang',
            executionGrade: 'A',
            screenshotPath: null,
            updatedAt: entryTime
        },
        plannedRisk: null,
        checklist: [],
        tags: [],
        rMultiple
    }
}

describe('Quarterly Theory DST-Aware Engine', () => {
    it('mengonversi EST Winter (UTC-5) dan EDT Summer (UTC-4) dengan tepat', () => {
        // Desember 2026 (EST, UTC-5): 23:00 UTC = 18:00 NY
        const winter = extractNyParts(new Date('2026-12-15T23:00:00Z').getTime())
        expect(winter.hour).toBe(18)
        expect(winter.minute).toBe(0)
        expect(winter.nyTimeLabel).toBe('18:00 NY')

        // Juli 2026 (EDT, UTC-4): 22:00 UTC = 18:00 NY
        const summer = extractNyParts(new Date('2026-07-15T22:00:00Z').getTime())
        expect(summer.hour).toBe(18)
        expect(summer.minute).toBe(0)
        expect(summer.nyTimeLabel).toBe('18:00 NY')
    })

    it('menangani pergantian DST Minggu kedua Maret dan Minggu pertama November', () => {
        // 2026-03-08 adalah Minggu kedua Maret (DST mulai 02:00 EST -> 03:00 EDT)
        // 06:30 UTC = 01:30 EST; 07:30 UTC = 03:30 EDT
        const beforeSpring = extractNyParts(new Date('2026-03-08T06:30:00Z').getTime())
        const afterSpring = extractNyParts(new Date('2026-03-08T07:30:00Z').getTime())
        expect(beforeSpring.hour).toBe(1)
        expect(afterSpring.hour).toBe(3)

        // 2026-11-01 adalah Minggu pertama November (DST selesai 02:00 EDT -> 01:00 EST)
        // 05:30 UTC = 01:30 EDT; 06:30 UTC = 01:30 EST
        const beforeFall = extractNyParts(new Date('2026-11-01T05:30:00Z').getTime())
        const afterFall = extractNyParts(new Date('2026-11-01T06:30:00Z').getTime())
        expect(beforeFall.hour).toBe(1)
        expect(afterFall.hour).toBe(1)
    })

    it('memetakan transisi hari trading QT pada Minggu 17:59 NY vs Minggu 18:00 NY', () => {
        // Minggu 2026-12-20 (EST, UTC-5):
        // 17:59 NY = 22:59 UTC -> W_WEEKEND & D_Q4
        const sun1759 = resolveQtMoment(new Date('2026-12-20T22:59:00Z').getTime())
        expect(sun1759.weekly).toBe('W_WEEKEND')
        expect(sun1759.daily).toBe('D_Q4')

        // 18:00 NY = 23:00 UTC -> W_Q1 (awal Asia Senin) & D_Q1
        const sun1800 = resolveQtMoment(new Date('2026-12-20T23:00:00Z').getTime())
        expect(sun1800.weekly).toBe('W_Q1')
        expect(sun1800.daily).toBe('D_Q1')
        expect(sun1800.trueOpenPhase).toBe('PRE_TRUE_OPEN')
        expect(sun1800.ny.nyDayKeyForSession).toBe('2026-12-21')
    })

    it('mendeteksi Best NY 90m (09:00-10:30 NY) secara presisi pada batas menit', () => {
        // Juli 2026 (EDT, UTC-4): 09:00 NY = 13:00 UTC
        expect(resolveQtMoment(new Date('2026-07-15T12:59:00Z').getTime()).isBestNy90m).toBe(false)
        expect(resolveQtMoment(new Date('2026-07-15T13:00:00Z').getTime()).isBestNy90m).toBe(true)
        expect(resolveQtMoment(new Date('2026-07-15T14:29:00Z').getTime()).isBestNy90m).toBe(true)
        expect(resolveQtMoment(new Date('2026-07-15T14:30:00Z').getTime()).isBestNy90m).toBe(false)
    })

    it('memetakan Macro Windows dengan batas inklusif awal dan eksklusif akhir', () => {
        // Juli 2026 (EDT, UTC-4): 09:45 NY = 13:45 UTC, 10:15 NY = 14:15 UTC
        expect(resolveQtMoment(new Date('2026-07-15T13:44:00Z').getTime()).macro).toBe('MACRO_NONE')
        expect(resolveQtMoment(new Date('2026-07-15T13:45:00Z').getTime()).macro).toBe('MACRO_0945')
        expect(resolveQtMoment(new Date('2026-07-15T14:14:00Z').getTime()).macro).toBe('MACRO_0945')
        expect(resolveQtMoment(new Date('2026-07-15T14:15:00Z').getTime()).macro).toBe('MACRO_NONE')

        // 10:45 NY = 14:45 UTC
        expect(resolveQtMoment(new Date('2026-07-15T14:45:00Z').getTime()).macro).toBe('MACRO_1045')
        // 11:45 NY = 15:45 UTC
        expect(resolveQtMoment(new Date('2026-07-15T15:45:00Z').getTime()).macro).toBe('MACRO_1145')
    })

    it('memetakan Monthly dengan minggu penuh Senin-Minggu, Pra-Q1, dan Minggu ke-5', () => {
        // Juli 2026 mulai di hari Rabu (tgl 1=Rab, 2=Kam, 3=Jum, 4=Sab, 5=Min -> M_PRE_Q1; tgl 6=Sen -> M_Q1)
        expect(resolveQtMoment(new Date('2026-07-01T15:00:00Z').getTime()).monthly).toBe('M_PRE_Q1')
        expect(resolveQtMoment(new Date('2026-07-05T15:00:00Z').getTime()).monthly).toBe('M_PRE_Q1')
        expect(resolveQtMoment(new Date('2026-07-06T15:00:00Z').getTime()).monthly).toBe('M_Q1')

        // Juni 2026 mulai di hari Senin (tgl 1=Sen -> M_Q1, tgl 29=Sen -> M_W5)
        expect(resolveQtMoment(new Date('2026-06-01T15:00:00Z').getTime()).monthly).toBe('M_Q1')
        expect(resolveQtMoment(new Date('2026-06-29T15:00:00Z').getTime()).monthly).toBe('M_W5')
    })

    it('tidak mempromosikan bucket dengan kurang dari 3 trade sebagai auto-insight', () => {
        const trades = [
            makeTrade(1, '2026-07-15T13:15:00Z', -500),
            makeTrade(2, '2026-07-15T13:30:00Z', -400)
        ]
        const report = buildQtAnalyticsReport(trades)
        const leak = report.insights.find((i) => i.kind === 'biggest_leak')
        const strong = report.insights.find((i) => i.kind === 'strongest_zone')
        expect(leak?.sufficientData).toBe(false)
        expect(strong?.sufficientData).toBe(false)
    })

    it('mempromosikan biggest_leak dan strongest_zone saat bucket memiliki >= 3 trade', () => {
        const trades = [
            // 3 loss di D_Q1 (22:30 UTC EDT = 18:30 NY)
            makeTrade(1, '2026-07-15T22:30:00Z', -100, -1),
            makeTrade(2, '2026-07-16T22:30:00Z', -150, -1.5),
            makeTrade(3, '2026-07-17T22:30:00Z', -80, -0.8),
            // 3 win di D_Q3 90m Q3 (13:15 UTC EDT = 09:15 NY)
            makeTrade(4, '2026-07-15T13:15:00Z', 200, 2),
            makeTrade(5, '2026-07-16T13:15:00Z', 250, 2.5),
            makeTrade(6, '2026-07-17T13:15:00Z', 180, 1.8)
        ]
        const report = buildQtAnalyticsReport(trades)
        const leak = report.insights.find((i) => i.kind === 'biggest_leak')
        const strong = report.insights.find((i) => i.kind === 'strongest_zone')
        expect(leak?.sufficientData).toBe(true)
        expect(leak?.metrics.netPnl).toBe(-330)
        expect(strong?.sufficientData).toBe(true)
        expect(strong?.metrics.netPnl).toBe(630)
        expect(report.matrix4x4).toHaveLength(16)
    })

    it('terintegrasi dengan compilePerformanceReport untuk dimensi qtDaily, qt90m, qtWeekly, qtMacro', () => {
        const trades = [
            makeTrade(1, '2026-07-15T13:50:00Z', 120) // 09:50 NY -> D_Q3, M90_Q3, W_Q3, MACRO_0945
        ]
        const perf = compilePerformanceReport(trades)
        expect(perf.getBreakdown('qtDaily')[0]?.label).toBe('D_Q3')
        expect(perf.getBreakdown('qt90m')[0]?.label).toBe('M90_Q3')
        expect(perf.getBreakdown('qtWeekly')[0]?.label).toBe('W_Q3')
        expect(perf.getBreakdown('qtMacro')[0]?.label).toBe('MACRO_0945')
    })
})
