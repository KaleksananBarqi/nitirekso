import { useEffect, useMemo, useRef, useState } from 'react'
import type { ExchangeId, TradeDetail } from '@shared/domain'
import type { TradeFilterPayload } from '@shared/ipc-contract'
import { PageHeader } from '../components/AppShell'
import { AiInsightsPanel } from '../components/AiInsightsPanel'
import { MetricCard } from '../components/MetricCard'
import { CalendarHeatmap } from '../components/charts/CalendarHeatmap'
import { PnlValue } from '../components/PnlValue'
import { EquityChart } from '../components/charts/EquityChart'
import { GradeScatter } from '../components/charts/GradeScatter'
import { RHistogram } from '../components/charts/RHistogram'
import { Badge, Button, EmptyState, NumberInput, Select } from '../components/ui'
import { ShareAnalyticsModal } from '../components/ShareAnalyticsModal'
import { ExportTradesModal } from '../components/ExportTradesModal'
import { QtCyclePanel } from '../components/analytics/QtCyclePanel'
import {
    TradeAtlasPanel,
    type TradeAtlasInitialFocus
} from '../components/analytics/TradeAtlasPanel'
import { buildQtAnalyticsReport } from '../lib/analytics/quarterly-theory'
import { fetchBtcKlines, type BtcPricePoint } from '../lib/btc-api'
import {
    collectFilterValues,
    DIMENSION_OPTIONS,
    type Dimension
} from '../lib/analytics/dimensions'
import { compilePerformanceReport } from '../lib/analytics/performance-report'
import { localDateRangeToUtcMs } from '../lib/datePeriods'
import { formatDuration, formatPnl, formatRatio, formatR, pnlColorClass, rColorClass } from '../lib/format'
import { useI18n } from '../lib/i18n'
import { cn } from '../lib/utils'

/**
 * Analytics — semua metrik brief §6 dengan filter global.
 *
 * ===========================================================================
 * FILTER GLOBAL MENGUBAH SEMUA CHART (brief §6)
 * ===========================================================================
 *
 * Filter diterapkan SEKALI di atas, lalu seluruh chart dan metrik memakai
 * himpunan data yang sudah tersaring. Alternatifnya — filter per chart — akan
 * membuat dua chart di halaman yang sama menampilkan rentang data berbeda, dan
 * user bisa menyimpulkan hal yang salah karena membandingkan apel dengan jeruk.
 */

function toLocalDateStr(d: Date): string {
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

function getPeriodPresets(): { id: string; label: string; getRange: () => { from: string; to: string } }[] {
    const now = new Date()
    const today = toLocalDateStr(now)

    return [
        {
            id: 'today',
            label: 'Hari Ini',
            getRange: () => ({ from: today, to: today })
        },
        {
            id: '7d',
            label: '7 Hari',
            getRange: () => {
                const d = new Date()
                d.setDate(d.getDate() - 6)
                return { from: toLocalDateStr(d), to: today }
            }
        },
        {
            id: '30d',
            label: '30 Hari',
            getRange: () => {
                const d = new Date()
                d.setDate(d.getDate() - 29)
                return { from: toLocalDateStr(d), to: today }
            }
        },
        {
            id: 'thisMonth',
            label: 'Bulan Ini',
            getRange: () => {
                const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
                return { from: toLocalDateStr(firstDay), to: today }
            }
        },
        {
            id: 'lastMonth',
            label: 'Bulan Lalu',
            getRange: () => {
                const firstDayLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
                const lastDayLastMonth = new Date(now.getFullYear(), now.getMonth(), 0)
                return {
                    from: toLocalDateStr(firstDayLastMonth),
                    to: toLocalDateStr(lastDayLastMonth)
                }
            }
        },
        {
            id: 'all',
            label: 'Semua',
            getRange: () => ({ from: '', to: '' })
        }
    ]
}

interface Filters {
    from: string
    to: string
    symbol: string
    exchange: string
    setupTag: string
}

const EMPTY_FILTERS: Filters = { from: '', to: '', symbol: '', exchange: '', setupTag: '' }

interface AnalyticsProps {
    trades: TradeDetail[]
    hidePnl: boolean
    onOpenTrade?: (detail: TradeDetail) => void
    onOpenAiSettings?: () => void
    onCreateReviewFromAi?: (
        markdown: string,
        title: string,
        range?: { from?: number; to?: number }
    ) => void | Promise<void>
}

const ANALYTICS_TABS = ['overview', 'qt', 'atlas'] as const
type AnalyticsSubTab = (typeof ANALYTICS_TABS)[number]

export function Analytics({
    trades,
    hidePnl,
    onOpenTrade,
    onOpenAiSettings,
    onCreateReviewFromAi
}: AnalyticsProps): React.JSX.Element {
    const { t } = useI18n()
    const [analyticsTab, setAnalyticsTab] = useState<AnalyticsSubTab>('overview')
    const [atlasFocus, setAtlasFocus] = useState<TradeAtlasInitialFocus | null>(null)
    const analyticsTabRefs = useRef<Array<HTMLButtonElement | null>>([])
    const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
    const [dimension, setDimension] = useState<Dimension>('setupTag')
    const [equityVariant, setEquityVariant] = useState<'equity' | 'drawdown' | 'roi'>('equity')
    const [initialCapital, setInitialCapital] = useState<number>(1000)
    const [btcKlines, setBtcKlines] = useState<BtcPricePoint[]>([])
    const [loadingBtc, setLoadingBtc] = useState<boolean>(false)
    const [btcError, setBtcError] = useState<string | null>(null)
    const [shareAnalyticsOpen, setShareAnalyticsOpen] = useState(false)
    const [exportOpen, setExportOpen] = useState(false)
    const [exportBanner, setExportBanner] = useState<string | null>(null)

    const periodPresets = useMemo(() => getPeriodPresets(), [])

    const activePeriodLabel = useMemo(() => {
        if (!filters.from && !filters.to) return 'All-Time Performance'
        if (filters.from === filters.to) return `Kinerja Hari Ini (${filters.from})`
        if (filters.from && filters.to) return `${filters.from} s/d ${filters.to}`
        if (filters.from) return `Mulai ${filters.from}`
        if (filters.to) return `Sampai ${filters.to}`
        return 'Performance'
    }, [filters.from, filters.to])

    const options = useMemo(() => collectFilterValues(trades), [trades])

    /** Terapkan filter global. Satu tempat, dipakai semua chart. */
    const localDateBounds = useMemo(
        () => localDateRangeToUtcMs(filters.from || undefined, filters.to || undefined),
        [filters.from, filters.to]
    )

    const filtered = useMemo(() => {
        const fromMs = localDateBounds.from ?? null
        const toMs = localDateBounds.to ?? null

        return trades.filter((detail) => {
            const exitTime = detail.trade.exitTime
            if (fromMs !== null && exitTime < fromMs) return false
            if (toMs !== null && exitTime > toMs) return false
            if (filters.symbol && detail.trade.symbol !== filters.symbol) return false
            if (filters.exchange && detail.trade.exchange !== filters.exchange) return false
            if (filters.setupTag && (detail.journal?.setupTag ?? '') !== filters.setupTag) return false
            return true
        })
    }, [trades, filters, localDateBounds])

    const activeIpcFilter = useMemo<TradeFilterPayload>(
        () => ({
            from: localDateBounds.from,
            to: localDateBounds.to,
            symbol: filters.symbol || undefined,
            exchange: (filters.exchange || undefined) as ExchangeId | undefined,
            setupTag: filters.setupTag || undefined
        }),
        [filters, localDateBounds]
    )

    const report = useMemo(() => compilePerformanceReport(filtered), [filtered])
    const qtReport = useMemo(() => buildQtAnalyticsReport(filtered), [filtered])
    const buckets = useMemo(() => report.getBreakdown(dimension), [report, dimension])

    // Fetch data BTC Klines saat mode 'roi' dipilih dan ada data trade
    useEffect(() => {
        if (equityVariant !== 'roi' || report.equityCurve.length === 0) return
        const firstTime = report.equityCurve[0]!.time
        const lastTime = report.equityCurve[report.equityCurve.length - 1]!.time

        let isMounted = true
        setLoadingBtc(true)
        setBtcError(null)

        fetchBtcKlines(firstTime, lastTime)
            .then((data) => {
                if (!isMounted) return
                setBtcKlines(data)
                setLoadingBtc(false)
            })
            .catch((err) => {
                if (!isMounted) return
                setBtcError(err instanceof Error ? err.message : String(err))
                setLoadingBtc(false)
            })

        return () => {
            isMounted = false
        }
    }, [equityVariant, report.equityCurve])

    // Hitung perbandingan ROI
    const roiComparison = useMemo(() => {
        if (equityVariant !== 'roi') return { points: [], summary: null }
        return report.compareWithBenchmark(btcKlines, initialCapital)
    }, [equityVariant, report, btcKlines, initialCapital])

    const activeFilterCount = Object.values(filters).filter((v) => v !== '').length
    const maxAbsPnl = Math.max(1, ...buckets.map((b) => Math.abs(b.netPnl)))

    if (trades.length === 0) {
        return (
            <div className="flex h-full flex-col overflow-hidden">
                <PageHeader title="Analytics" description="Breakdown performa per dimensi" />
                <EmptyState
                    title="Belum ada data untuk dianalisis"
                    description="Breakdown per symbol, setup, sesi, hari, dan grade akan muncul setelah ada trade tercatat. Tambahkan trade manual di Trade Log, atau hubungkan API key exchange di Settings."
                />
            </div>
        )
    }

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <PageHeader
                title="Analytics"
                description={`${filtered.length} dari ${trades.length} trade dianalisis`}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {activeFilterCount > 0 && (
                            <Button size="sm" variant="ghost" onClick={() => setFilters(EMPTY_FILTERS)}>
                                Reset filter ({activeFilterCount})
                            </Button>
                        )}
                        <Button
                            size="sm"
                            variant="outline"
                            className="min-h-11 sm:min-h-8"
                            onClick={() => setExportOpen(true)}
                        >
                            {t('export.csvShortcut')}
                        </Button>
                        <Button
                            size="sm"
                            variant="primary"
                            className="min-h-11 sm:min-h-8"
                            onClick={() => setShareAnalyticsOpen(true)}
                        >
                            Pamer Analytics
                        </Button>
                    </div>
                }
            />

            <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6">
                {/* --- Filter global --- */}
                <section className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-2 flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                            <h2 className="text-xs font-semibold">Filter Global</h2>
                            <span className="text-[10px] text-muted-foreground">
                                berlaku untuk SEMUA chart & metrik di halaman ini
                            </span>
                        </div>
                    </div>

                    {/* Presets Periode Cepat */}
                    <div className="mb-3 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-semibold text-muted-foreground mr-1">
                            Periode Cepat:
                        </span>
                        {periodPresets.map((preset) => {
                            const range = preset.getRange()
                            const isMatch = filters.from === range.from && filters.to === range.to
                            return (
                                <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => setFilters((f) => ({ ...f, from: range.from, to: range.to }))}
                                    className={`min-h-9 sm:min-h-0 px-2.5 py-1 sm:py-0.5 rounded-md text-[11px] font-medium transition-all ${
                                        isMatch
                                            ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                                            : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground border border-border/40'
                                    }`}
                                >
                                    {preset.label}
                                </button>
                            )
                        })}
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-5">
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-muted-foreground">Dari tanggal (exit)</span>
                            <input
                                type="date"
                                value={filters.from}
                                onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
                                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-muted-foreground">Sampai tanggal (exit)</span>
                            <input
                                type="date"
                                value={filters.to}
                                onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
                                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-muted-foreground">Symbol</span>
                            <Select
                                className="h-8 text-[11px]"
                                value={filters.symbol}
                                onChange={(e) => setFilters((f) => ({ ...f, symbol: e.target.value }))}
                            >
                                <option value="">Semua</option>
                                {options.symbols.map((s) => (
                                    <option key={s} value={s}>
                                        {s}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-muted-foreground">Exchange</span>
                            <Select
                                className="h-8 text-[11px]"
                                value={filters.exchange}
                                onChange={(e) => setFilters((f) => ({ ...f, exchange: e.target.value }))}
                            >
                                <option value="">Semua</option>
                                {options.exchanges.map((s) => (
                                    <option key={s} value={s}>
                                        {s.toUpperCase()}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-muted-foreground">Setup</span>
                            <Select
                                className="h-8 text-[11px]"
                                value={filters.setupTag}
                                onChange={(e) => setFilters((f) => ({ ...f, setupTag: e.target.value }))}
                            >
                                <option value="">Semua</option>
                                {options.setupTags.map((s) => (
                                    <option key={s} value={s}>
                                        {s}
                                    </option>
                                ))}
                            </Select>
                        </label>
                    </div>
                </section>

                {/* --- Sub-tab Analytics: Ringkasan | QT Cycle | Trade Atlas --- */}
                <div
                    role="tablist"
                    aria-label={t('analytics.tab.aria')}
                    className="mt-4 inline-flex items-center gap-1 rounded-xl bg-card p-1 ring-1 ring-border/60 overflow-x-auto max-w-full"
                >
                    {ANALYTICS_TABS.map((tab, index) => {
                        const selected = analyticsTab === tab
                        const labelKey =
                            tab === 'overview'
                                ? 'analytics.tab.overview'
                                : tab === 'qt'
                                  ? 'analytics.tab.qt'
                                  : 'analytics.tab.atlas'
                        return (
                            <button
                                key={tab}
                                ref={(el) => {
                                    analyticsTabRefs.current[index] = el
                                }}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                tabIndex={selected ? 0 : -1}
                                onClick={() => setAnalyticsTab(tab)}
                                onKeyDown={(e) => {
                                    let nextIdx: number | null = null
                                    if (e.key === 'ArrowRight') nextIdx = (index + 1) % ANALYTICS_TABS.length
                                    else if (e.key === 'ArrowLeft')
                                        nextIdx = (index - 1 + ANALYTICS_TABS.length) % ANALYTICS_TABS.length
                                    else if (e.key === 'Home') nextIdx = 0
                                    else if (e.key === 'End') nextIdx = ANALYTICS_TABS.length - 1
                                    if (nextIdx !== null) {
                                        e.preventDefault()
                                        const nextTab = ANALYTICS_TABS[nextIdx]
                                        if (nextTab) {
                                            setAnalyticsTab(nextTab)
                                            analyticsTabRefs.current[nextIdx]?.focus()
                                        }
                                    }
                                }}
                                className={cn(
                                    'min-h-11 sm:min-h-9 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                                    selected
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                                )}
                            >
                                {t(labelKey)}
                            </button>
                        )
                    })}
                </div>

                {filtered.length === 0 ? (
                    <div className="mt-4">
                        <EmptyState
                            title="Tidak ada trade yang cocok dengan filter"
                            description="Coba longgarkan rentang tanggal atau kosongkan salah satu filter."
                            action={
                                <Button variant="primary" onClick={() => setFilters(EMPTY_FILTERS)}>
                                    Reset filter
                                </Button>
                            }
                        />
                    </div>
                ) : analyticsTab === 'qt' ? (
                    <div className="mt-4">
                        <QtCyclePanel
                            report={qtReport}
                            hidePnl={hidePnl}
                            onInspectInAtlas={(target) => {
                                setAtlasFocus({
                                    lobeMode: target.lobeMode,
                                    lobeId: target.lobeId,
                                    filterCycle90m: target.filterCycle90m
                                })
                                setAnalyticsTab('atlas')
                            }}
                        />
                    </div>
                ) : analyticsTab === 'atlas' ? (
                    <div className="mt-4">
                        <TradeAtlasPanel
                            trades={filtered}
                            qtReport={qtReport}
                            hidePnl={hidePnl}
                            initialFocus={atlasFocus}
                            onClearFocus={() => setAtlasFocus(null)}
                            onOpenTrade={onOpenTrade}
                        />
                    </div>
                ) : (
                    <>
                        {/* --- Headline metrics (brief §6) --- */}
                        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                            <MetricCard
                                label="Win Rate"
                                value={report.summary.winRate === null ? '—' : `${(report.summary.winRate * 100).toFixed(1)}%`}
                                hint={
                                    report.summary.breakEven > 0
                                        ? `${report.summary.wins}W / ${report.summary.losses}L · ${report.summary.breakEven} flat dikecualikan`
                                        : `${report.summary.wins}W / ${report.summary.losses}L`
                                }
                            />
                            <MetricCard
                                label="Profit Factor"
                                value={formatRatio(report.summary.profitFactor)}
                                hint={
                                    !Number.isFinite(report.summary.profitFactor)
                                        ? 'Tanpa loss — tidak terhingga'
                                        : 'Profit kotor ÷ loss kotor'
                                }
                                valueClassName={
                                    !Number.isFinite(report.summary.profitFactor) || report.summary.profitFactor >= 1
                                        ? 'text-profit'
                                        : 'text-loss'
                                }
                            />
                            <MetricCard
                                label="Expectancy"
                                value={<PnlValue value={report.summary.expectancy === null ? '—' : formatPnl(report.summary.expectancy)} hide={hidePnl} className={report.summary.expectancy === null ? undefined : pnlColorClass(report.summary.expectancy)} />}
                                hint="Rata-rata hasil per trade"
                            />
                            <MetricCard
                                label="P&L Bersih"
                                value={<PnlValue value={formatPnl(report.summary.netPnlTotal)} hide={hidePnl} className={pnlColorClass(report.summary.netPnlTotal)} />}
                                hint={
                                    hidePnl
                                        ? 'Fee •••• · funding ••••'
                                        : `Fee ${formatPnl(-report.summary.feeTotal)} · funding ${formatPnl(-report.summary.fundingFeeTotal)}`
                                }
                            />
                        </div>

                        {/* --- Equity, drawdown & VS ROI BTC --- */}
                        <section className="mt-4 rounded-lg border border-border bg-card">
                            <div className="flex items-center justify-between border-b border-border px-4 py-3 flex-wrap gap-2">
                                <div>
                                    <h2 className="text-sm font-semibold flex items-center gap-2">
                                        {equityVariant === 'equity' && 'Kurva Equity'}
                                        {equityVariant === 'drawdown' && 'Kurva Drawdown (Underwater)'}
                                        {equityVariant === 'roi' && (
                                            <>
                                                <span>Performa Trading vs Buy & Hold BTC</span>
                                                <Badge tone={roiComparison.summary?.isOutperforming ? 'profit' : 'warning'}>
                                                    {roiComparison.summary?.isOutperforming
                                                        ? `+${roiComparison.summary.alpha.toFixed(1)}% Alpha (Unggul)`
                                                        : roiComparison.summary
                                                          ? `${roiComparison.summary.alpha.toFixed(1)}% Alpha (Tertinggal)`
                                                          : 'Perbandingan ROI'}
                                                </Badge>
                                            </>
                                        )}
                                    </h2>
                                    <p className="text-[11px] text-muted-foreground">
                                        {equityVariant === 'equity' && 'Kumulatif P&L bersih menurut waktu exit'}
                                        {equityVariant === 'drawdown' && 'Penurunan dari puncak equity — selalu ≤ 0'}
                                        {equityVariant === 'roi' && 'Apakah strategi trading Anda mengalahkan kinerja memegang (HODL) Bitcoin di periode yang sama?'}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    {equityVariant === 'roi' && (
                                        <div className="flex items-center gap-1.5 bg-muted/30 px-2 py-0.5 rounded border border-border/60">
                                            <span className="text-[10px] text-muted-foreground">Modal Awal ($):</span>
                                            {hidePnl ? (
                                                <span className="inline-flex h-6 items-center px-2 text-[10px] font-mono text-muted-foreground">
                                                    ••••
                                                </span>
                                            ) : (
                                                <div className="w-20">
                                                    <NumberInput
                                                        value={initialCapital}
                                                        onValueChange={(val) => setInitialCapital(val && val > 0 ? val : 1000)}
                                                        className="h-6 text-[10px] px-1 py-0"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
                                        {(
                                            [
                                                { id: 'equity', label: 'Equity' },
                                                { id: 'drawdown', label: 'Drawdown' },
                                                { id: 'roi', label: 'VS ROI BTC' }
                                            ] as const
                                        ).map((option) => (
                                            <button
                                                key={option.id}
                                                type="button"
                                                onClick={() => setEquityVariant(option.id)}
                                                className={cn(
                                                    'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                                                    equityVariant === option.id
                                                        ? 'bg-primary text-primary-foreground font-semibold'
                                                        : 'text-muted-foreground hover:text-foreground'
                                                )}
                                            >
                                                {option.label}
                                            </button>
                                        ))}
                                    </div>
                                    {equityVariant === 'equity' && (
                                        <PnlValue
                                            value={formatPnl(report.equityCurve[report.equityCurve.length - 1]?.equity ?? 0)}
                                            hide={hidePnl}
                                            className={cn('text-sm font-semibold', pnlColorClass(report.equityCurve[report.equityCurve.length - 1]?.equity ?? 0))}
                                        />
                                    )}
                                    {equityVariant === 'roi' && roiComparison.summary && (
                                        <div className="flex items-center gap-2 text-xs font-semibold tabular">
                                            <span className={cn(pnlColorClass(roiComparison.summary.userFinalRoi))}>
                                                User: {roiComparison.summary.userFinalRoi >= 0 ? '+' : ''}{roiComparison.summary.userFinalRoi.toFixed(1)}%
                                            </span>
                                            <span className="text-muted-foreground">vs</span>
                                            <span className="text-[#F7931A]">
                                                BTC: {roiComparison.summary.btcFinalRoi >= 0 ? '+' : ''}{roiComparison.summary.btcFinalRoi.toFixed(1)}%
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {equityVariant === 'roi' && btcError && (
                                <div className="px-4 py-2 bg-destructive/10 text-destructive text-xs border-b border-border">
                                    {btcError}
                                </div>
                            )}

                            {equityVariant === 'roi' && loadingBtc && (
                                <div className="px-4 py-1.5 bg-primary/10 text-primary text-[11px]">
                                    Menghubungi API Binance untuk mengambil data harga historis BTC/USDT...
                                </div>
                            )}

                            <div className="px-2 py-3">
                                <EquityChart
                                    points={report.equityCurve}
                                    roiPoints={roiComparison.points}
                                    variant={equityVariant}
                                    hidePnl={hidePnl}
                                    height={260}
                                />
                            </div>

                            {equityVariant === 'roi' && roiComparison.summary && (
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 border-t border-border px-4 py-2.5 bg-muted/10 text-[11px]">
                                    <div>
                                        <span className="text-muted-foreground">Status Alpha:</span>
                                        <p className="font-semibold">
                                            {roiComparison.summary.isOutperforming ? (
                                                <span className="text-profit">Mengalahkan BTC (+{roiComparison.summary.alpha.toFixed(2)}%)</span>
                                            ) : (
                                                <span className="text-loss">Di Bawah BTC ({roiComparison.summary.alpha.toFixed(2)}%)</span>
                                            )}
                                        </p>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">Harga BTC Awal:</span>
                                        <p className="font-mono font-medium">${roiComparison.summary.startBtcPrice.toLocaleString()}</p>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">Harga BTC Terakhir:</span>
                                        <p className="font-mono font-medium">${roiComparison.summary.endBtcPrice.toLocaleString()}</p>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">P&L Kumulatif:</span>
                                        <p className="font-mono font-semibold">
                                            <PnlValue
                                                value={formatPnl(report.equityCurve[report.equityCurve.length - 1]?.equity ?? 0)}
                                                hide={hidePnl}
                                                className={pnlColorClass(report.equityCurve[report.equityCurve.length - 1]?.equity ?? 0)}
                                            />
                                        </p>
                                    </div>
                                </div>
                            )}
                        </section>

                        {/* --- Drawdown stats --- */}
                        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                            <MetricCard
                                label="Max Drawdown"
                                value={<PnlValue value={formatPnl(report.drawdownStats.maxDrawdown)} hide={hidePnl} className={report.drawdownStats.maxDrawdown < 0 ? 'text-loss' : undefined} />}
                                hint="Penurunan terbesar dari puncak"
                            />
                            <MetricCard
                                label="Durasi Drawdown"
                                value={
                                    report.drawdownStats.maxDrawdownDurationMs === null
                                        ? 'Belum pulih'
                                        : formatDuration(0, report.drawdownStats.maxDrawdownDurationMs)
                                }
                                hint="Dari puncak sampai pulih"
                            />
                            <MetricCard
                                label="R Valid"
                                value={`${report.summary.tradesWithR} / ${report.summary.totalTrades}`}
                                hint="Trade dengan stop loss terisi"
                                badge={
                                    report.summary.tradesWithR < report.summary.totalTrades ? (
                                        <Badge tone="warning">sebagian</Badge>
                                    ) : undefined
                                }
                            />
                            <MetricCard
                                label="Funding Fee"
                                value={<PnlValue value={formatPnl(-report.summary.fundingFeeTotal)} hide={hidePnl} className={report.summary.fundingFeeTotal > 0 ? 'text-loss' : undefined} />}
                                hint="Biaya berkelanjutan perpetual"
                            />
                        </div>

                        {/* --- Metrik Kuantitatif & Risiko Terfilter --- */}
                        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                            <MetricCard
                                label="Total R"
                                value={formatR(report.summary.totalR)}
                                hint={
                                    report.summary.avgR !== null
                                        ? `Rata-rata ${formatR(report.summary.avgR)}/trade`
                                        : 'Belum ada trade R valid'
                                }
                                valueClassName={rColorClass(report.summary.totalR)}
                            />
                            <MetricCard
                                label="Expectancy (R)"
                                value={formatR(report.summary.expectancyR)}
                                hint="Ekspektasi hasil dlm unit risiko"
                                valueClassName={rColorClass(report.summary.expectancyR)}
                            />
                            <MetricCard
                                label="Recovery Factor"
                                value={
                                    report.summary.recoveryFactor !== null
                                        ? (!Number.isFinite(report.summary.recoveryFactor) ? '∞' : report.summary.recoveryFactor.toFixed(2))
                                        : '—'
                                }
                                hint="Net profit ÷ Max drawdown"
                                valueClassName={
                                    report.summary.recoveryFactor !== null && report.summary.recoveryFactor >= 1
                                        ? 'text-profit'
                                        : report.summary.recoveryFactor !== null && report.summary.recoveryFactor < 0
                                            ? 'text-loss'
                                            : undefined
                                }
                                badge={
                                    report.summary.recoveryFactor !== null && report.summary.recoveryFactor >= 1 ? (
                                        <Badge tone="profit">Tangguh</Badge>
                                    ) : undefined
                                }
                            />
                            <MetricCard
                                label="Streak Maksimal"
                                value={`${report.summary.maxConsecutiveWins}W / ${report.summary.maxConsecutiveLosses}L`}
                                hint="Kemenangan / kekalahan beruntun"
                                badge={
                                    report.summary.maxConsecutiveWins >= 3 ? (
                                        <Badge tone="profit">{report.summary.maxConsecutiveWins} Win Streak</Badge>
                                    ) : undefined
                                }
                            />
                        </div>

                        {/* --- Kalender heatmap --- */}
                        <section className="mt-4 rounded-lg border border-border bg-card">
                            <div className="border-b border-border px-4 py-3">
                                <h2 className="text-sm font-semibold">Kalender P&L Harian</h2>
                                <p className="text-[11px] text-muted-foreground">
                                    P&L bersih per hari — intensitas warna mengikuti besarnya
                                </p>
                            </div>
                            <div className="p-4">
                                <CalendarHeatmap trades={report.trades} hidePnl={hidePnl} />
                            </div>
                        </section>

                        {/* --- Histogram R --- */}
                        <section className="mt-4 rounded-lg border border-border bg-card">
                            <div className="border-b border-border px-4 py-3">
                                <h2 className="text-sm font-semibold">Distribusi R-Multiple</h2>
                                <p className="text-[11px] text-muted-foreground">
                                    Bentuk distribusi hasil relatif terhadap risiko yang diambil
                                </p>
                            </div>
                            <div className="p-4">
                                <RHistogram distribution={report.rDistribution} />
                            </div>
                        </section>

                        {/* --- Scatter grade vs P&L --- */}
                        <section className="mt-4 rounded-lg border border-border bg-card">
                            <div className="border-b border-border px-4 py-3">
                                <h2 className="text-sm font-semibold">
                                    Grade Eksekusi vs Realized P&L
                                </h2>
                                <p className="text-[11px] text-muted-foreground">
                                    Apakah proses bagus benar-benar sejalan dengan hasil bagus?
                                </p>
                            </div>
                            <div className="p-4">
                                <GradeScatter trades={report.trades} hidePnl={hidePnl} />
                            </div>
                        </section>

                        {/* --- Breakdown per dimensi --- */}
                        <section className="mt-4 rounded-lg border border-border bg-card">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                                <div>
                                    <h2 className="text-sm font-semibold">Breakdown</h2>
                                    <p className="text-[11px] text-muted-foreground">
                                        {DIMENSION_OPTIONS.find((d) => d.id === dimension)?.hint}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-1 rounded-md border border-border p-0.5">
                                    {DIMENSION_OPTIONS.map((option) => (
                                        <button
                                            key={option.id}
                                            type="button"
                                            onClick={() => setDimension(option.id)}
                                            className={cn(
                                                'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                                                dimension === option.id
                                                    ? 'bg-primary text-primary-foreground'
                                                    : 'text-muted-foreground hover:text-foreground'
                                            )}
                                        >
                                            {option.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {dimension === 'session' && (
                                <div className="mx-4 mt-3 rounded-md border border-chart-3/40 bg-chart-3/10 px-3 py-2 text-[11px]">
                                    <span className="font-medium">Perhatian overlap sesi:</span> London
                                    (07:00–16:00 UTC) dan New York (12:00–21:00 UTC) bertumpuk pada
                                    12:00–16:00 UTC. Trade di jam itu dihitung di <em>kedua</em> sesi,
                                    jadi persentase lintas sesi bisa berjumlah lebih dari 100%. Sesi
                                    ditentukan dari waktu <span className="font-medium">entry</span>,
                                    dan trade yang melewati batas sesi tidak dipecah.
                                </div>
                            )}

                            <div className="flex flex-col gap-2 p-4">
                                {buckets.map((bucket) => {
                                    const barWidth = (Math.abs(bucket.netPnl) / maxAbsPnl) * 100
                                    return (
                                        <div
                                            key={bucket.label}
                                            className="rounded-md border border-border bg-background px-3 py-2"
                                        >
                                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-2">
                                                        <span className="truncate text-xs font-medium">{bucket.label}</span>
                                                        <span className="shrink-0 text-[10px] text-muted-foreground">
                                                            {bucket.trades.length} trade
                                                        </span>
                                                        {bucket.breakEven > 0 && (
                                                            <span className="shrink-0 text-[10px] text-muted-foreground">
                                                                · {bucket.breakEven} flat
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Bar P&L dua arah dari garis tengah. */}
                                                    <div className="mt-1.5 flex h-1.5 items-center">
                                                        <div className="flex h-full w-1/2 justify-end">
                                                            {bucket.netPnl < 0 && (
                                                                <div
                                                                    className="h-full rounded-l bg-loss"
                                                                    style={{ width: `${barWidth}%` }}
                                                                />
                                                            )}
                                                        </div>
                                                        <div className="h-full w-px bg-border" />
                                                        <div className="flex h-full w-1/2">
                                                            {bucket.netPnl > 0 && (
                                                                <div
                                                                    className="h-full rounded-r bg-profit"
                                                                    style={{ width: `${barWidth}%` }}
                                                                />
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex shrink-0 items-center gap-4 text-right">
                                                    <div>
                                                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                                            Win rate
                                                        </p>
                                                        <p className="tabular text-[11px]">
                                                            {bucket.winRate === null
                                                                ? '—'
                                                                : `${(bucket.winRate * 100).toFixed(0)}%`}
                                                        </p>
                                                    </div>
                                                    <div>
                                                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                                            Avg R
                                                        </p>
                                                        <p className="tabular text-[11px]">{formatR(bucket.avgR)}</p>
                                                    </div>
                                                    <div className="w-20">
                                                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                                            P&L
                                                        </p>
                                                        <p className="tabular text-[11px] font-medium">
                                                            <PnlValue
                                                                value={formatPnl(bucket.netPnl)}
                                                                hide={hidePnl}
                                                                className={pnlColorClass(bucket.netPnl)}
                                                            />
                                                        </p>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        </section>

                        {/* --- AI Insights (fitur 6) --- */}
                        <AiInsightsPanel
                            trades={filtered}
                            filter={activeIpcFilter}
                            periodLabel={activePeriodLabel}
                            hidePnl={hidePnl}
                            onOpenSettings={onOpenAiSettings}
                            onCreateReviewFromAi={
                                onCreateReviewFromAi
                                    ? (md, title) =>
                                          onCreateReviewFromAi(md, title, {
                                              from: activeIpcFilter.from,
                                              to: activeIpcFilter.to
                                          })
                                    : undefined
                            }
                        />

                        <p className="mt-4 text-[11px] text-muted-foreground">
                            Semua metrik di halaman ini memakai <span className="font-medium">P&L bersih</span>{' '}
                            — realized P&L dikurangi fee buka, fee tutup, dan funding fee. Brief §6
                            menyebut funding sebagai biaya riil perpetual futures, jadi ia tidak
                            diabaikan. Angka yang memakai stop loss tidak lengkap akan tampil
                            sebagai “—” dan tidak diestimasi.
                        </p>
                    </>
                )}
            </div>

            {/* Modal Pamer Full Analytics */}
            <ShareAnalyticsModal
                isOpen={shareAnalyticsOpen}
                onClose={() => setShareAnalyticsOpen(false)}
                trades={filtered}
                initialPeriodLabel={activePeriodLabel}
                report={report}
            />

            {/* Modal Ekspor CSV/JSON/PDF mengikuti filter Analytics */}
            <ExportTradesModal
                isOpen={exportOpen}
                onClose={() => setExportOpen(false)}
                trades={trades}
                initialFormat="csv"
                initialFrom={filters.from}
                initialTo={filters.to}
                initialSymbol={filters.symbol}
                initialExchange={filters.exchange}
                initialSetupTag={filters.setupTag}
                onExported={(savedPath) => {
                    setExportBanner(t('export.successBanner', { path: savedPath }))
                    setTimeout(() => setExportBanner(null), 4000)
                }}
            />

            {exportBanner && (
                <div className="fixed bottom-4 right-4 z-40 rounded-xl border border-profit/40 bg-card px-4 py-2.5 text-xs font-medium text-profit shadow-lg">
                    {exportBanner}
                </div>
            )}
        </div>
    )
}
