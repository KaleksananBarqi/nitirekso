import { useMemo, useRef, useState } from 'react'
import type {
    QtAnalyticsReport,
    QtAutoInsight,
    QtCycleKind,
    QtDailyQuarter,
    Qt90mQuarter
} from '../../lib/analytics/quarterly-theory'
import { QT_90M_ORDER, QT_DAILY_ORDER } from '../../lib/analytics/quarterly-theory'
import type { AtlasLobeMode } from '../../lib/analytics/trade-atlas'
import { formatPnl, formatR, pnlColorClass, rColorClass } from '../../lib/format'
import { useI18n, type TranslationKey } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { PnlValue } from '../PnlValue'
import { Button, EmptyState } from '../ui'

export interface QtAtlasInspectTarget {
    lobeMode: AtlasLobeMode
    lobeId: string
    filterCycle90m?: Qt90mQuarter
}

interface QtCyclePanelProps {
    report: QtAnalyticsReport
    hidePnl: boolean
    onInspectInAtlas: (target: QtAtlasInspectTarget) => void
}

const CYCLE_TABS: QtCycleKind[] = ['daily', 'cycle90m', 'weekly', 'monthly', 'yearly', 'macro']

function formatWinRate(wr: number | null): string {
    if (wr === null || !Number.isFinite(wr)) return '-'
    return `${(wr * 100).toFixed(1)}%`
}

function getBucketLabel(
    t: (key: TranslationKey) => string,
    bucketId: string
): string {
    if (bucketId.includes('__')) {
        const [d, m] = bucketId.split('__')
        const dLabel = t(`qt.bucket.${d}` as TranslationKey)
        const mLabel = t(`qt.bucket.${m}` as TranslationKey)
        return `${dLabel.split(' (')[0]} · ${mLabel.split(' (')[0]}`
    }
    return t(`qt.bucket.${bucketId}` as TranslationKey)
}

function cycleToAtlasMode(cycle: QtCycleKind): AtlasLobeMode | null {
    if (cycle === 'daily') return 'qtDaily'
    if (cycle === 'cycle90m') return 'qt90m'
    if (cycle === 'weekly') return 'qtWeekly'
    return null
}

function InsightCard({
    insight,
    hidePnl
}: {
    insight: QtAutoInsight
    hidePnl: boolean
}) {
    const { t } = useI18n()

    const kickerKey: Record<QtAutoInsight['kind'], TranslationKey> = {
        biggest_leak: 'qt.insight.kicker.leak',
        strongest_zone: 'qt.insight.kicker.strong',
        true_open_discipline: 'qt.insight.kicker.trueOpen',
        macro_effect: 'qt.insight.kicker.macro'
    }

    const accentBorder =
        !insight.sufficientData
            ? 'border-l-border'
            : insight.tone === 'profit'
              ? 'border-l-profit'
              : insight.tone === 'loss'
                ? 'border-l-loss'
                : 'border-l-primary'

    const title = (() => {
        if (!insight.sufficientData) {
            if (insight.kind === 'biggest_leak') return t('qt.insight.leakEmpty')
            if (insight.kind === 'strongest_zone') return t('qt.insight.strongEmpty')
            if (insight.kind === 'true_open_discipline') return t('qt.insight.trueOpenTitle')
            return t('qt.insight.macroTitle')
        }
        if (insight.kind === 'true_open_discipline') return t('qt.insight.trueOpenTitle')
        if (insight.kind === 'macro_effect') return t('qt.insight.macroTitle')
        return insight.primaryBucketId ? getBucketLabel(t, insight.primaryBucketId) : '-'
    })()

    return (
        <div
            className={cn(
                'rounded-xl bg-card p-4 ring-1 ring-border/60 border-l-2 flex flex-col justify-between gap-2',
                accentBorder
            )}
        >
            <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                    {t(kickerKey[insight.kind])}
                </p>
                <p className="text-sm font-semibold text-foreground leading-snug">{title}</p>
            </div>

            {!insight.sufficientData ? (
                <p className="text-xs text-muted-foreground leading-relaxed">
                    {t('qt.insight.insufficient')}
                </p>
            ) : insight.kind === 'true_open_discipline' || insight.kind === 'macro_effect' ? (
                <div className="space-y-1 text-xs tabular">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">
                            {insight.kind === 'true_open_discipline'
                                ? t('qt.trueOpen.pre')
                                : t('qt.cycle.macro')}
                        </span>
                        <span className="font-medium text-foreground">
                            {formatWinRate(insight.metrics.winRate)} ·{' '}
                            <PnlValue
                                value={formatPnl(insight.metrics.netPnl)}
                                hide={hidePnl}
                                className={pnlColorClass(insight.metrics.netPnl)}
                            />
                        </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">
                            {insight.kind === 'true_open_discipline'
                                ? t('qt.trueOpen.post')
                                : t('qt.bucket.MACRO_NONE')}
                        </span>
                        <span className="font-medium text-foreground">
                            {formatWinRate(insight.metrics.comparisonWinRate ?? null)} ·{' '}
                            <PnlValue
                                value={formatPnl(insight.metrics.comparisonNetPnl ?? 0)}
                                hide={hidePnl}
                                className={pnlColorClass(insight.metrics.comparisonNetPnl ?? 0)}
                            />
                        </span>
                    </div>
                </div>
            ) : (
                <div className="flex items-baseline justify-between gap-2 tabular">
                    <span className="text-base font-semibold">
                        <PnlValue
                            value={formatPnl(insight.metrics.netPnl)}
                            hide={hidePnl}
                            className={pnlColorClass(insight.metrics.netPnl)}
                        />
                    </span>
                    <span className="text-xs text-muted-foreground">
                        {formatWinRate(insight.metrics.winRate)} ({insight.metrics.wins}W/
                        {insight.metrics.losses}L)
                    </span>
                </div>
            )}
        </div>
    )
}

export function QtCyclePanel({ report, hidePnl, onInspectInAtlas }: QtCyclePanelProps) {
    const { t } = useI18n()
    const [activeCycle, setActiveCycle] = useState<QtCycleKind>('daily')
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

    const maxAbsMatrixPnl = useMemo(() => {
        let maxAbs = 0
        for (const cell of report.matrix4x4) {
            const abs = Math.abs(cell.stats.netPnl)
            if (abs > maxAbs) maxAbs = abs
        }
        return maxAbs
    }, [report.matrix4x4])

    const matrixByKey = useMemo(() => {
        const map = new Map<string, (typeof report.matrix4x4)[number]>()
        for (const cell of report.matrix4x4) {
            map.set(`${cell.daily}__${cell.cycle90m}`, cell)
        }
        return map
    }, [report.matrix4x4])

    if (report.totalTrades === 0) {
        return (
            <EmptyState
                title={t('qt.empty.title')}
                description={t('qt.empty.body')}
            />
        )
    }

    const activeBuckets = report.bucketsByCycle[activeCycle] ?? []
    const atlasModeForActiveCycle = cycleToAtlasMode(activeCycle)

    const handleCycleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        let nextIndex: number | null = null
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % CYCLE_TABS.length
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + CYCLE_TABS.length) % CYCLE_TABS.length
        else if (event.key === 'Home') nextIndex = 0
        else if (event.key === 'End') nextIndex = CYCLE_TABS.length - 1

        if (nextIndex !== null) {
            event.preventDefault()
            const nextCycle = CYCLE_TABS[nextIndex]
            if (nextCycle) {
                setActiveCycle(nextCycle)
                tabRefs.current[nextIndex]?.focus()
            }
        }
    }

    return (
        <div className="space-y-4">
            {/* Baris 1: 4 Kartu Auto-Insight */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {report.insights.map((insight) => (
                    <InsightCard key={insight.kind} insight={insight} hidePnl={hidePnl} />
                ))}
            </section>

            {/* Baris 2: Matriks Heatmap 4x4 (Daily x 90-Minute) */}
            <section className="rounded-xl bg-card p-4 ring-1 ring-border/60 space-y-3">
                <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-foreground">{t('qt.matrix.title')}</h2>
                    <p className="text-xs text-muted-foreground">{t('qt.matrix.subtitle')}</p>
                </div>

                <div className="overflow-x-auto -mx-1 px-1">
                    <div className="min-w-[640px] grid grid-cols-[148px_repeat(4,minmax(0,1fr))] gap-2">
                        <div />
                        {QT_90M_ORDER.map((m90) => (
                            <div
                                key={m90}
                                className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.03em] text-muted-foreground"
                            >
                                {t(`qt.bucket.${m90}` as TranslationKey)}
                            </div>
                        ))}

                        {QT_DAILY_ORDER.map((daily: QtDailyQuarter) => (
                            <div key={daily} className="contents">
                                <div className="flex items-center pr-2 text-xs font-medium text-foreground">
                                    {t(`qt.bucket.${daily}` as TranslationKey)}
                                </div>
                                {QT_90M_ORDER.map((m90: Qt90mQuarter) => {
                                    const cell = matrixByKey.get(`${daily}__${m90}`)
                                    if (!cell) return <div key={`${daily}-${m90}`} />

                                    const hasTrades = cell.stats.totalTrades > 0
                                    const ratio =
                                        maxAbsMatrixPnl > 0
                                            ? Math.min(1, Math.abs(cell.stats.netPnl) / maxAbsMatrixPnl)
                                            : 0
                                    const mixPct = hasTrades ? Math.round(6 + ratio * 16) : 0
                                    const bgStyle =
                                        hasTrades && cell.stats.netPnl !== 0
                                            ? {
                                                  backgroundColor: `color-mix(in srgb, var(${
                                                      cell.stats.netPnl > 0 ? '--profit' : '--loss'
                                                  }) ${mixPct}%, var(--card))`
                                              }
                                            : undefined

                                    return (
                                        <button
                                            key={`${daily}-${m90}`}
                                            type="button"
                                            style={bgStyle}
                                            onClick={() =>
                                                onInspectInAtlas({
                                                    lobeMode: 'qtDaily',
                                                    lobeId: daily,
                                                    filterCycle90m: m90
                                                })
                                            }
                                            className={cn(
                                                'min-h-[76px] rounded-lg p-2.5 text-left transition-colors flex flex-col justify-between gap-1.5',
                                                'bg-muted/35 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                                                cell.isBestNy90m
                                                    ? 'ring-1 ring-primary'
                                                    : 'ring-1 ring-border/50'
                                            )}
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="text-[11px] text-muted-foreground tabular">
                                                    {cell.timeRangeNy.replace(' NY', '')}
                                                </span>
                                                {cell.isBestNy90m && (
                                                    <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-primary/15 text-primary">
                                                        {t('qt.badge.bestNy')}
                                                    </span>
                                                )}
                                            </div>

                                            {hasTrades ? (
                                                <div className="space-y-0.5 tabular">
                                                    <div className="text-xs font-semibold">
                                                        <PnlValue
                                                            value={formatPnl(cell.stats.netPnl)}
                                                            hide={hidePnl}
                                                            className={pnlColorClass(cell.stats.netPnl)}
                                                        />
                                                    </div>
                                                    <div className="text-[11px] text-muted-foreground flex items-center justify-between gap-1">
                                                        <span>
                                                            {cell.stats.totalTrades}t ({cell.stats.wins}W/
                                                            {cell.stats.losses}L)
                                                        </span>
                                                        <span>{formatWinRate(cell.stats.winRate)}</span>
                                                    </div>
                                                </div>
                                            ) : (
                                                <span className="text-[11px] text-muted-foreground/70 tabular">
                                                    0t
                                                </span>
                                            )}
                                        </button>
                                    )
                                })}
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Baris 3: Breakdown 6 Siklus QT */}
            <section className="rounded-xl bg-card p-4 ring-1 ring-border/60 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <h2 className="text-sm font-semibold text-foreground">
                        {t('qt.breakdown.title')}
                    </h2>

                    <div
                        role="tablist"
                        aria-label={t('qt.breakdown.cycleTabAria')}
                        className="flex items-center gap-1 overflow-x-auto pb-0.5"
                    >
                        {CYCLE_TABS.map((cycle, index) => {
                            const selected = activeCycle === cycle
                            return (
                                <button
                                    key={cycle}
                                    ref={(el) => {
                                        tabRefs.current[index] = el
                                    }}
                                    type="button"
                                    role="tab"
                                    aria-selected={selected}
                                    tabIndex={selected ? 0 : -1}
                                    onClick={() => setActiveCycle(cycle)}
                                    onKeyDown={(e) => handleCycleKeyDown(e, index)}
                                    className={cn(
                                        'min-h-11 sm:min-h-9 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors',
                                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                                        selected
                                            ? 'bg-primary text-primary-foreground'
                                            : 'bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted/70'
                                    )}
                                >
                                    {t(`qt.cycle.${cycle}` as TranslationKey)}
                                </button>
                            )
                        })}
                    </div>
                </div>

                <div className="overflow-x-auto -mx-1 px-1">
                    <table className="w-full text-xs border-collapse min-w-[600px]">
                        <thead>
                            <tr className="border-b border-border/60 text-muted-foreground text-left">
                                <th className="py-2 pr-3 font-medium">{t('qt.table.cycle')}</th>
                                <th className="py-2 px-2 font-medium text-right">{t('qt.table.entries')}</th>
                                <th className="py-2 px-2 font-medium text-right">{t('qt.table.wlb')}</th>
                                <th className="py-2 px-2 font-medium text-right">{t('qt.table.winRate')}</th>
                                <th className="py-2 px-2 font-medium text-right">{t('qt.table.netPnl')}</th>
                                <th className="py-2 px-2 font-medium text-right">{t('qt.table.avgR')}</th>
                                {atlasModeForActiveCycle && (
                                    <th className="py-2 pl-2 font-medium text-right">{t('qt.table.action')}</th>
                                )}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/40 tabular">
                            {activeBuckets.map((bucket) => {
                                const wrPct =
                                    bucket.winRate !== null ? Math.round(bucket.winRate * 100) : 0
                                return (
                                    <tr key={bucket.id} className="hover:bg-muted/30 transition-colors">
                                        <td className="py-2.5 pr-3 font-medium text-foreground">
                                            {t(`qt.bucket.${bucket.id}` as TranslationKey)}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-foreground">
                                            {bucket.totalTrades}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-muted-foreground">
                                            {bucket.wins} / {bucket.losses} / {bucket.breakEven}
                                        </td>
                                        <td className="py-2.5 px-2 text-right">
                                            <div className="inline-flex items-center gap-2 justify-end">
                                                <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                                                    <div
                                                        className={cn(
                                                            'h-full rounded-full',
                                                            bucket.netPnl >= 0 ? 'bg-profit' : 'bg-loss'
                                                        )}
                                                        style={{ width: `${wrPct}%` }}
                                                    />
                                                </div>
                                                <span className="w-11 text-right text-foreground">
                                                    {formatWinRate(bucket.winRate)}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-medium">
                                            <PnlValue
                                                value={formatPnl(bucket.netPnl)}
                                                hide={hidePnl}
                                                className={pnlColorClass(bucket.netPnl)}
                                            />
                                        </td>
                                        <td
                                            className={cn(
                                                'py-2.5 px-2 text-right font-medium',
                                                bucket.avgR !== null ? rColorClass(bucket.avgR) : 'text-muted-foreground'
                                            )}
                                        >
                                            {bucket.avgR !== null ? formatR(bucket.avgR) : '-'}
                                        </td>
                                        {atlasModeForActiveCycle && (
                                            <td className="py-2.5 pl-2 text-right">
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="min-h-11 sm:min-h-9"
                                                    disabled={bucket.totalTrades === 0}
                                                    onClick={() =>
                                                        onInspectInAtlas({
                                                            lobeMode: atlasModeForActiveCycle,
                                                            lobeId: bucket.id
                                                        })
                                                    }
                                                >
                                                    {t('qt.table.inspectAtlas')}
                                                </Button>
                                            </td>
                                        )}
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    )
}
