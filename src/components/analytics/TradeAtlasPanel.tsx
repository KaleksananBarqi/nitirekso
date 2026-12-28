import { useEffect, useMemo, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import type { Qt90mQuarter, QtAnalyticsReport } from '../../lib/analytics/quarterly-theory'
import {
    buildTradeAtlasGraph,
    type AtlasEdgeMode,
    type AtlasLobeMode
} from '../../lib/analytics/trade-atlas'
import { formatPnl, pnlColorClass } from '../../lib/format'
import { useI18n, type TranslationKey } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { PnlValue } from '../PnlValue'
import { TradeAtlasCanvas } from '../charts/TradeAtlasCanvas'
import { Badge, Button, EmptyState, Select } from '../ui'

export interface TradeAtlasInitialFocus {
    lobeMode?: AtlasLobeMode
    lobeId?: string
    filterCycle90m?: Qt90mQuarter
}

interface TradeAtlasPanelProps {
    trades: TradeDetail[]
    qtReport: QtAnalyticsReport
    hidePnl: boolean
    initialFocus?: TradeAtlasInitialFocus | null
    onClearFocus?: () => void
    onOpenTrade?: (detail: TradeDetail) => void
}

export function TradeAtlasPanel({
    trades,
    qtReport,
    hidePnl,
    initialFocus,
    onClearFocus,
    onOpenTrade
}: TradeAtlasPanelProps) {
    const { t } = useI18n()

    const [lobeMode, setLobeMode] = useState<AtlasLobeMode>(initialFocus?.lobeMode ?? 'qtDaily')
    const [edgeMode, setEdgeMode] = useState<AtlasEdgeMode>('sharedTags')
    const [projectionMode, setProjectionMode] = useState<'3d' | '2d'>('3d')
    const [selectedTradeId, setSelectedTradeId] = useState<number | null>(null)
    const [focusedLobeId, setFocusedLobeId] = useState<string | null>(initialFocus?.lobeId ?? null)
    const [focusedCycle90m, setFocusedCycle90m] = useState<Qt90mQuarter | null>(
        initialFocus?.filterCycle90m ?? null
    )
    const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null)
    const [resetSignal, setResetSignal] = useState(0)

    useEffect(() => {
        if (initialFocus?.lobeMode) setLobeMode(initialFocus.lobeMode)
        if (initialFocus?.lobeId) {
            setFocusedLobeId(initialFocus.lobeId)
            setSelectedTradeId(null)
        }
        setFocusedCycle90m(initialFocus?.filterCycle90m ?? null)
    }, [initialFocus])

    const graph = useMemo(
        () =>
            buildTradeAtlasGraph(trades, {
                lobeMode,
                edgeMode,
                hidePnl,
                qtReport
            }),
        [trades, lobeMode, edgeMode, hidePnl, qtReport]
    )

    const nodeById = useMemo(() => {
        const map = new Map<number, (typeof graph.nodes)[number]>()
        for (const node of graph.nodes) {
            map.set(node.tradeId, node)
        }
        return map
    }, [graph.nodes])

    const selectedNode = selectedTradeId !== null ? nodeById.get(selectedTradeId) ?? null : null
    const connectedEdges = useMemo(() => {
        if (!selectedNode) return []
        return graph.adjacencyByTradeId.get(selectedNode.tradeId) ?? []
    }, [selectedNode, graph.adjacencyByTradeId])

    if (trades.length === 0) {
        return <EmptyState title={t('atlas.empty.title')} description={t('atlas.empty.body')} />
    }

    const handleClearFocus = () => {
        setFocusedLobeId(null)
        setFocusedCycle90m(null)
        setActiveTagFilter(null)
        setSelectedTradeId(null)
        onClearFocus?.()
    }

    return (
        <div className="space-y-3">
            {/* Control Bar */}
            <div className="rounded-xl bg-card p-3 ring-1 ring-border/60 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{t('atlas.controls.lobe')}</span>
                        <Select
                            value={lobeMode}
                            onChange={(e) => {
                                setLobeMode(e.target.value as AtlasLobeMode)
                                setFocusedLobeId(null)
                            }}
                            className="min-h-11 sm:min-h-9 text-xs"
                        >
                            <option value="qtDaily">{t('atlas.lobe.qtDaily')}</option>
                            <option value="qt90m">{t('atlas.lobe.qt90m')}</option>
                            <option value="qtWeekly">{t('atlas.lobe.qtWeekly')}</option>
                            <option value="setupTag">{t('atlas.lobe.setupTag')}</option>
                            <option value="emotion">{t('atlas.lobe.emotion')}</option>
                            <option value="primaryTag">{t('atlas.lobe.primaryTag')}</option>
                        </Select>
                    </label>

                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{t('atlas.controls.edges')}</span>
                        <Select
                            value={edgeMode}
                            onChange={(e) => setEdgeMode(e.target.value as AtlasEdgeMode)}
                            className="min-h-11 sm:min-h-9 text-xs"
                        >
                            <option value="sharedTags">{t('atlas.edge.sharedTags')}</option>
                            <option value="sameSetup">{t('atlas.edge.sameSetup')}</option>
                            <option value="sameEmotion">{t('atlas.edge.sameEmotion')}</option>
                            <option value="sameSymbol">{t('atlas.edge.sameSymbol')}</option>
                            <option value="streakChain">{t('atlas.edge.streakChain')}</option>
                        </Select>
                    </label>
                </div>

                <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg bg-muted/50 p-0.5 ring-1 ring-border/50">
                        <button
                            type="button"
                            onClick={() => setProjectionMode('3d')}
                            className={cn(
                                'min-h-11 sm:min-h-8 px-3 rounded-md text-xs font-semibold transition-colors',
                                projectionMode === '3d'
                                    ? 'bg-primary text-primary-foreground'
                                    : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            {t('atlas.controls.mode3d')}
                        </button>
                        <button
                            type="button"
                            onClick={() => setProjectionMode('2d')}
                            className={cn(
                                'min-h-11 sm:min-h-8 px-3 rounded-md text-xs font-semibold transition-colors',
                                projectionMode === '2d'
                                    ? 'bg-primary text-primary-foreground'
                                    : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            {t('atlas.controls.mode2d')}
                        </button>
                    </div>

                    <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => setResetSignal((n) => n + 1)}
                    >
                        {t('atlas.controls.resetCamera')}
                    </Button>

                    {(focusedLobeId || focusedCycle90m || activeTagFilter) && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={handleClearFocus}
                        >
                            {t('atlas.controls.clearFocus')}
                        </Button>
                    )}
                </div>
            </div>

            {/* Tag Filter Strip */}
            {graph.availableTags.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                        type="button"
                        onClick={() => setActiveTagFilter(null)}
                        className={cn(
                            'min-h-11 sm:min-h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors',
                            activeTagFilter === null
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-card text-muted-foreground ring-1 ring-border/60 hover:text-foreground'
                        )}
                    >
                        {t('atlas.tags.all')}
                    </button>
                    {graph.availableTags.slice(0, 14).map((tag) => {
                        const active = activeTagFilter === tag.name
                        return (
                            <button
                                key={tag.name}
                                type="button"
                                onClick={() => setActiveTagFilter(active ? null : tag.name)}
                                className={cn(
                                    'min-h-11 sm:min-h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors tabular',
                                    active
                                        ? 'bg-primary text-primary-foreground'
                                        : 'bg-card text-muted-foreground ring-1 ring-border/60 hover:text-foreground'
                                )}
                            >
                                #{tag.name} ({tag.count})
                            </button>
                        )
                    })}
                </div>
            )}

            {/* Main Grid: Canvas + Inspector */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-3 items-start">
                <TradeAtlasCanvas
                    graph={graph}
                    projectionMode={projectionMode}
                    selectedTradeId={selectedTradeId}
                    focusedLobeId={focusedLobeId}
                    focusedCycle90m={focusedCycle90m}
                    activeTagFilter={activeTagFilter}
                    resetSignal={resetSignal}
                    onSelectTrade={setSelectedTradeId}
                />

                {/* Backdrop bottom sheet di Mobile saat node terpilih */}
                {selectedNode && (
                    <button
                        type="button"
                        aria-label={t('atlas.inspector.close')}
                        onClick={() => setSelectedTradeId(null)}
                        className="fixed inset-0 z-30 bg-background/60 backdrop-blur-xs lg:hidden"
                    />
                )}

                {/* Inspector Card: Side Panel di Desktop, Bottom Sheet di Mobile saat node terpilih */}
                <aside
                    className={cn(
                        'rounded-xl bg-card p-4 ring-1 ring-border/60 space-y-3',
                        selectedNode
                            ? 'fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto rounded-b-none rounded-t-2xl shadow-2xl lg:static lg:z-auto lg:max-h-none lg:overflow-visible lg:rounded-xl lg:shadow-none'
                            : ''
                    )}
                >
                    {!selectedNode ? (
                        <>
                            <div className="space-y-1">
                                <h3 className="text-sm font-semibold text-foreground">
                                    {t('atlas.inspector.lobesTitle')}
                                </h3>
                                <p className="text-xs text-muted-foreground leading-relaxed">
                                    {t('atlas.inspector.lobesHint')}
                                </p>
                            </div>
                            <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-0.5">
                                {graph.lobes.map((lobe) => {
                                    const label = lobe.labelKey
                                        ? t(lobe.labelKey as TranslationKey)
                                        : lobe.labelFallback
                                    const isFocused = focusedLobeId === lobe.id
                                    return (
                                        <button
                                            key={lobe.id}
                                            type="button"
                                            onClick={() =>
                                                setFocusedLobeId(isFocused ? null : lobe.id)
                                            }
                                            className={cn(
                                                'w-full min-h-11 rounded-lg px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 tabular',
                                                isFocused
                                                    ? 'bg-primary/15 ring-1 ring-primary'
                                                    : 'bg-muted/35 hover:bg-muted/60'
                                            )}
                                        >
                                            <div className="min-w-0">
                                                <p className="text-xs font-medium text-foreground truncate">
                                                    {label}
                                                </p>
                                                <p className="text-[11px] text-muted-foreground">
                                                    {lobe.tradeCount} {t('atlas.inspector.tradesUnit')} ·{' '}
                                                    {lobe.winRate !== null
                                                        ? `${(lobe.winRate * 100).toFixed(0)}%`
                                                        : '-'}
                                                </p>
                                            </div>
                                            <span className="text-xs font-semibold shrink-0">
                                                <PnlValue
                                                    value={formatPnl(lobe.netPnl)}
                                                    hide={hidePnl}
                                                    className={pnlColorClass(lobe.netPnl)}
                                                />
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="flex items-start justify-between gap-2">
                                <div className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-sm font-semibold text-foreground">
                                            {selectedNode.detail.trade.symbol}
                                        </span>
                                        <Badge tone="muted">
                                            {selectedNode.detail.trade.direction === 'long'
                                                ? t('atlas.direction.long')
                                                : t('atlas.direction.short')}
                                        </Badge>
                                        {selectedNode.detail.journal?.executionGrade && (
                                            <Badge tone="muted">
                                                {t('atlas.gradePrefix')}{' '}
                                                {selectedNode.detail.journal.executionGrade}
                                            </Badge>
                                        )}
                                    </div>
                                    <div className="text-base font-semibold tabular">
                                        <PnlValue
                                            value={formatPnl(selectedNode.netPnl)}
                                            hide={hidePnl}
                                            className={pnlColorClass(selectedNode.netPnl)}
                                        />
                                    </div>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setSelectedTradeId(null)}
                                >
                                    {t('atlas.inspector.close')}
                                </Button>
                            </div>

                            {/* Konteks QT */}
                            <div className="space-y-1.5 pt-2 border-t border-border/50">
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                                    {t('atlas.inspector.qtContext')}
                                </p>
                                <p className="text-xs text-foreground tabular">
                                    {selectedNode.qt.ny.nyDateKey} · {selectedNode.qt.ny.nyTimeLabel}
                                </p>
                                <div className="flex flex-wrap gap-1">
                                    <Badge tone="muted">
                                        {t(`qt.bucket.${selectedNode.qt.daily}` as TranslationKey).split(' (')[0]}
                                    </Badge>
                                    <Badge tone="muted">
                                        {t(`qt.bucket.${selectedNode.qt.cycle90m}` as TranslationKey).split(' (')[0]}
                                    </Badge>
                                    <Badge tone="muted">
                                        {t(`qt.bucket.${selectedNode.qt.weekly}` as TranslationKey).split(' (')[0]}
                                    </Badge>
                                    <Badge tone="muted">
                                        {selectedNode.qt.trueOpenPhase === 'PRE_TRUE_OPEN'
                                            ? t('qt.trueOpen.pre')
                                            : t('qt.trueOpen.post')}
                                    </Badge>
                                    {selectedNode.qt.macro !== 'MACRO_NONE' && (
                                        <Badge tone="muted">
                                            {t(`qt.bucket.${selectedNode.qt.macro}` as TranslationKey)}
                                        </Badge>
                                    )}
                                </div>
                            </div>

                            {/* Jurnal Singkat */}
                            {(selectedNode.detail.journal?.setupTag ||
                                selectedNode.detail.journal?.emotionTag ||
                                selectedNode.tagNames.length > 0) && (
                                <div className="space-y-1.5 pt-2 border-t border-border/50">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                                        {t('atlas.inspector.journal')}
                                    </p>
                                    <div className="flex flex-wrap gap-1 text-xs">
                                        {selectedNode.detail.journal?.setupTag && (
                                            <Badge tone="muted">
                                                {selectedNode.detail.journal.setupTag}
                                            </Badge>
                                        )}
                                        {selectedNode.detail.journal?.emotionTag && (
                                            <Badge tone="muted">
                                                {selectedNode.detail.journal.emotionTag}
                                            </Badge>
                                        )}
                                        {selectedNode.tagNames.map((tag) => (
                                            <Badge key={tag} tone="muted">
                                                #{tag}
                                            </Badge>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Tetangga Terhubung */}
                            <div className="space-y-1.5 pt-2 border-t border-border/50">
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                                    {t('atlas.inspector.connected')} ({connectedEdges.length})
                                </p>
                                {connectedEdges.length === 0 ? (
                                    <p className="text-xs text-muted-foreground">
                                        {t('atlas.inspector.noConnections')}
                                    </p>
                                ) : (
                                    <div className="space-y-1 max-h-36 overflow-y-auto">
                                        {connectedEdges.map((edge) => {
                                            const otherId =
                                                edge.sourceTradeId === selectedNode.tradeId
                                                    ? edge.targetTradeId
                                                    : edge.sourceTradeId
                                            const other = nodeById.get(otherId)
                                            if (!other) return null
                                            return (
                                                <button
                                                    key={edge.id}
                                                    type="button"
                                                    onClick={() => setSelectedTradeId(other.tradeId)}
                                                    className="w-full min-h-11 sm:min-h-9 rounded-md px-2.5 py-1.5 bg-muted/35 hover:bg-muted/60 text-left flex items-center justify-between gap-2 text-xs tabular"
                                                >
                                                    <span className="truncate text-foreground">
                                                        {other.detail.trade.symbol} · {edge.reasonLabel}
                                                    </span>
                                                    <PnlValue
                                                        value={formatPnl(other.netPnl)}
                                                        hide={hidePnl}
                                                        className={pnlColorClass(other.netPnl)}
                                                    />
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>

                            {onOpenTrade && (
                                <Button
                                    className="w-full min-h-11"
                                    onClick={() => onOpenTrade(selectedNode.detail)}
                                >
                                    {t('atlas.inspector.openEditor')}
                                </Button>
                            )}
                        </>
                    )}
                </aside>
            </div>
        </div>
    )
}
