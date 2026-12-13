import type { TradeDetail } from '@shared/domain'
import type { TradeFilterPayload } from '@shared/ipc-contract'

export type ExportPeriodPresetId =
    | 'thisWeek'
    | 'lastWeek'
    | 'last7Days'
    | 'thisMonth'
    | 'lastMonth'
    | 'all'
    | 'custom'

export interface LocalDateRange {
    from: string
    to: string
}

/**
 * Mengubah objek Date lokal menjadi string `YYYY-MM-DD`.
 */
export function toLocalYmd(d: Date): string {
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

/**
 * Mengurai string `YYYY-MM-DD` menjadi Date lokal (pukul 00:00:00 waktu perangkat).
 */
export function parseLocalYmd(ymd: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim())
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const dt = new Date(year, month - 1, day, 0, 0, 0, 0)
    if (
        Number.isNaN(dt.getTime()) ||
        dt.getFullYear() !== year ||
        dt.getMonth() !== month - 1 ||
        dt.getDate() !== day
    ) {
        return null
    }
    return dt
}

/**
 * Menghitung rentang tanggal lokal (Senin s/d Minggu untuk preset mingguan).
 */
export function getPeriodPresetRange(
    preset: Exclude<ExportPeriodPresetId, 'custom'>,
    now = new Date()
): LocalDateRange {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const dayOfWeek = today.getDay() // 0 = Minggu .. 6 = Sabtu
    const daysSinceMonday = (dayOfWeek + 6) % 7

    switch (preset) {
        case 'thisWeek': {
            const monday = new Date(today)
            monday.setDate(today.getDate() - daysSinceMonday)
            const sunday = new Date(monday)
            sunday.setDate(monday.getDate() + 6)
            return { from: toLocalYmd(monday), to: toLocalYmd(sunday) }
        }
        case 'lastWeek': {
            const mondayThisWeek = new Date(today)
            mondayThisWeek.setDate(today.getDate() - daysSinceMonday)
            const mondayLastWeek = new Date(mondayThisWeek)
            mondayLastWeek.setDate(mondayThisWeek.getDate() - 7)
            const sundayLastWeek = new Date(mondayLastWeek)
            sundayLastWeek.setDate(mondayLastWeek.getDate() + 6)
            return { from: toLocalYmd(mondayLastWeek), to: toLocalYmd(sundayLastWeek) }
        }
        case 'last7Days': {
            const start = new Date(today)
            start.setDate(today.getDate() - 6)
            return { from: toLocalYmd(start), to: toLocalYmd(today) }
        }
        case 'thisMonth': {
            const first = new Date(today.getFullYear(), today.getMonth(), 1)
            const last = new Date(today.getFullYear(), today.getMonth() + 1, 0)
            return { from: toLocalYmd(first), to: toLocalYmd(last) }
        }
        case 'lastMonth': {
            const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
            const last = new Date(today.getFullYear(), today.getMonth(), 0)
            return { from: toLocalYmd(first), to: toLocalYmd(last) }
        }
        case 'all':
        default:
            return { from: '', to: '' }
    }
}

/**
 * Mengonversi rentang tanggal lokal `YYYY-MM-DD` menjadi batas epoch ms UTC (awal hari lokal s/d akhir hari lokal).
 */
export function localDateRangeToUtcMs(
    fromYmd?: string,
    toYmd?: string
): { from?: number; to?: number } {
    const out: { from?: number; to?: number } = {}
    if (fromYmd) {
        const start = parseLocalYmd(fromYmd)
        if (start) {
            out.from = start.getTime()
        }
    }
    if (toYmd) {
        const end = parseLocalYmd(toYmd)
        if (end) {
            end.setHours(23, 59, 59, 999)
            out.to = end.getTime()
        }
    }
    return out
}

/**
 * Membangun label berkas yang aman untuk nama file ekspor (mis. `2026-12-07_2026-12-13`).
 */
export function buildPeriodFileLabel(fromYmd?: string, toYmd?: string, fallback = 'all'): string {
    const f = fromYmd?.trim() ?? ''
    const t = toYmd?.trim() ?? ''
    if (f && t) return f === t ? f : `${f}_${t}`
    if (f) return `from-${f}`
    if (t) return `until-${t}`
    return fallback
}

/**
 * Menyaring daftar TradeDetail secara lokal (sinkron dengan query `list_trades` Rust berdasarkan `exitTime`).
 */
export function filterTradesForExport(
    trades: ReadonlyArray<TradeDetail>,
    filter: TradeFilterPayload
): TradeDetail[] {
    return trades.filter((d) => {
        if (filter.from !== undefined && d.trade.exitTime < filter.from) return false
        if (filter.to !== undefined && d.trade.exitTime > filter.to) return false
        if (filter.exchange && d.trade.exchange !== filter.exchange) return false
        if (filter.symbol && d.trade.symbol !== filter.symbol) return false
        if (filter.setupTag && (d.journal?.setupTag ?? '') !== filter.setupTag) return false
        return true
    })
}
