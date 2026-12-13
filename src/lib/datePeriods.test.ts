import { describe, expect, it } from 'vitest'
import {
    buildPeriodFileLabel,
    filterTradesForExport,
    getPeriodPresetRange,
    localDateRangeToUtcMs
} from './datePeriods'
import { createTrade } from '../test/fixtures'

describe('datePeriods', () => {
    it('menghitung rentang Minggu Ini dan Minggu Lalu dengan standar Senin s/d Minggu', () => {
        // 2026-12-13 adalah hari Minggu
        const sunday = new Date(2026, 11, 13, 10, 30, 0)
        expect(getPeriodPresetRange('thisWeek', sunday)).toEqual({
            from: '2026-12-07',
            to: '2026-12-13'
        })
        expect(getPeriodPresetRange('lastWeek', sunday)).toEqual({
            from: '2026-11-30',
            to: '2026-12-06'
        })
    })

    it('menghitung 7 Hari Terakhir, Bulan Ini, dan Bulan Lalu dengan benar', () => {
        const ref = new Date(2026, 11, 13, 10, 30, 0)
        expect(getPeriodPresetRange('last7Days', ref)).toEqual({
            from: '2026-12-07',
            to: '2026-12-13'
        })
        expect(getPeriodPresetRange('thisMonth', ref)).toEqual({
            from: '2026-12-01',
            to: '2026-12-31'
        })
        expect(getPeriodPresetRange('lastMonth', ref)).toEqual({
            from: '2026-11-01',
            to: '2026-11-30'
        })
    })

    it('mengonversi tanggal lokal ke epoch UTC dan menyaring trade menurut exitTime', () => {
        const range = localDateRangeToUtcMs('2026-12-07', '2026-12-13')
        expect(range.from).toBeDefined()
        expect(range.to).toBeDefined()
        expect(range.to! > range.from!).toBe(true)

        const inside = createTrade({
            id: 1,
            exitTime: new Date(2026, 11, 10, 15, 0, 0).getTime()
        })
        const outside = createTrade({
            id: 2,
            exitTime: new Date(2026, 11, 5, 15, 0, 0).getTime()
        })

        const filtered = filterTradesForExport([inside, outside], range)
        expect(filtered.map((d) => d.trade.id)).toEqual([1])
    })

    it('membentuk nama label berkas periode yang rapi', () => {
        expect(buildPeriodFileLabel('2026-12-07', '2026-12-13')).toBe('2026-12-07_2026-12-13')
        expect(buildPeriodFileLabel('2026-12-13', '2026-12-13')).toBe('2026-12-13')
        expect(buildPeriodFileLabel('', '')).toBe('all')
    })
})
