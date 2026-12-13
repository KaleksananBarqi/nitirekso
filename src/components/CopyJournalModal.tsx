import { useEffect, useMemo, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import { Badge, Button, ErrorNote, TextInput } from './ui'
import { PnlValue } from './PnlValue'
import { useHidePnl } from '../hooks/useHidePnl'
import { formatDateTime, formatPnl, formatPrice, pnlColorClass } from '../lib/format'
import { useI18n } from '../lib/i18n'
import { cn } from '../lib/utils'

const NEARBY_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Mengecek apakah sebuah trade sudah memiliki isi jurnal atau Planned Risk
 * yang akan tertimpa bila menjadi target salin jurnal.
 */
export function hasJournalContent(detail: TradeDetail): boolean {
    const j = detail.journal
    const hasJournalFields = Boolean(
        j?.setupTag?.trim() ||
            j?.preTradeThesis?.trim() ||
            j?.postTradeReview?.trim() ||
            j?.emotionTag?.trim() ||
            j?.executionGrade ||
            j?.screenshotPath?.trim()
    )
    const hasTags = detail.tags.length > 0
    const hasCheckedChecklist = detail.checklist.some((item) => item.checked)
    const r = detail.plannedRisk
    const hasPlannedRisk = Boolean(
        r &&
            (r.plannedStop !== null ||
                r.plannedTarget !== null ||
                r.riskAmount !== null ||
                r.plannedRr !== null)
    )
    return hasJournalFields || hasTags || hasCheckedChecklist || hasPlannedRisk
}

/**
 * Mengurutkan kandidat trade tujuan dengan prioritas:
 * 1. Pair sama dan waktu entry berdekatan (<= 24 jam)
 * 2. Pair sama
 * 3. Transaksi lainnya berdasarkan waktu entry terbaru
 */
export function sortCopyTargetTrades(
    source: TradeDetail,
    allTrades: TradeDetail[],
    query = ''
): TradeDetail[] {
    const srcId = source.trade.id
    const srcSymbol = source.trade.symbol.trim().toUpperCase()
    const srcTime = source.trade.entryTime
    const q = query.trim().toLowerCase()

    const candidates = allTrades.filter((item) => {
        if (item.trade.id === srcId) return false
        if (!q) return true
        const hay = [
            item.trade.symbol,
            item.trade.direction,
            item.trade.exchange,
            item.journal?.setupTag ?? '',
            item.journal?.preTradeThesis ?? '',
            item.journal?.postTradeReview ?? '',
            ...item.tags.map((tag) => tag.name),
        ]
            .join(' ')
            .toLowerCase()
        return hay.includes(q)
    })

    const scoreBucket = (item: TradeDetail): number => {
        const samePair = item.trade.symbol.trim().toUpperCase() === srcSymbol
        const timeDiff = Math.abs(item.trade.entryTime - srcTime)
        if (samePair && timeDiff <= NEARBY_WINDOW_MS) return 0
        if (samePair) return 1
        return 2
    }

    return [...candidates].sort((a, b) => {
        const bucketDiff = scoreBucket(a) - scoreBucket(b)
        if (bucketDiff !== 0) return bucketDiff
        if (scoreBucket(a) === 0) {
            const diffA = Math.abs(a.trade.entryTime - srcTime)
            const diffB = Math.abs(b.trade.entryTime - srcTime)
            if (diffA !== diffB) return diffA - diffB
        }
        return b.trade.entryTime - a.trade.entryTime
    })
}

interface CopyJournalModalProps {
    isOpen: boolean
    source: TradeDetail
    trades: TradeDetail[]
    onClose: () => void
    onCopied: (copiedCount: number) => void | Promise<void>
}

export function CopyJournalModal({
    isOpen,
    source,
    trades,
    onClose,
    onCopied,
}: CopyJournalModalProps): React.JSX.Element | null {
    const { t } = useI18n()
    const { hidePnl } = useHidePnl()
    const [query, setQuery] = useState('')
    const [selectedIds, setSelectedIds] = useState<number[]>([])
    const [confirmingOverwrite, setConfirmingOverwrite] = useState(false)
    const [copying, setCopying] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (!isOpen) return
        setQuery('')
        setSelectedIds([])
        setConfirmingOverwrite(false)
        setError(null)
    }, [isOpen, source.trade.id])

    useEffect(() => {
        if (!isOpen) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !copying) {
                onClose()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isOpen, copying, onClose])

    const candidates = useMemo(
        () => sortCopyTargetTrades(source, trades, query),
        [source, trades, query]
    )

    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

    const overwriteCount = useMemo(() => {
        let count = 0
        for (const item of trades) {
            if (selectedSet.has(item.trade.id) && hasJournalContent(item)) {
                count++
            }
        }
        return count
    }, [trades, selectedSet])

    if (!isOpen) return null

    const srcSymbol = source.trade.symbol.trim().toUpperCase()

    const toggleSelect = (tradeId: number) => {
        setError(null)
        setConfirmingOverwrite(false)
        setSelectedIds((prev) =>
            prev.includes(tradeId) ? prev.filter((id) => id !== tradeId) : [...prev, tradeId]
        )
    }

    const handleSubmit = async () => {
        if (selectedIds.length === 0 || copying) return
        if (overwriteCount > 0 && !confirmingOverwrite) {
            setConfirmingOverwrite(true)
            return
        }

        setCopying(true)
        setError(null)
        try {
            const res = await window.api.copyTradeJournal(source.trade.id, selectedIds)
            if (!res.ok) {
                setError(res.error ?? t('journal.copy.error'))
                return
            }
            await onCopied(res.data ?? selectedIds.length)
            onClose()
        } catch (err) {
            setError(err instanceof Error ? err.message : t('journal.copy.error'))
        } finally {
            setCopying(false)
        }
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="copy-journal-modal-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !copying) onClose()
            }}
        >
            <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                        <h2
                            id="copy-journal-modal-title"
                            className="flex items-center gap-2 text-sm font-semibold text-foreground sm:text-base"
                        >
                            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-primary" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                                <rect x="9" y="9" width="13" height="13" rx="2" />
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                            <span>{t('journal.copy.title')}</span>
                        </h2>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                            {t('journal.copy.subtitle')}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={copying}
                        aria-label={t('common.close')}
                        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-8 sm:min-w-8"
                    >
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Ringkasan Sumber */}
                <div className="border-b border-border/70 bg-muted/35 px-4 py-2.5 sm:px-5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {t('journal.copy.sourceLabel')}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-foreground">{source.trade.symbol}</span>
                        <Badge tone={source.trade.direction === 'long' ? 'profit' : 'loss'}>
                            {source.trade.direction.toUpperCase()}
                        </Badge>
                        <span className="tabular text-muted-foreground">
                            Entry {formatPrice(source.trade.entryPrice)}
                        </span>
                        {source.journal?.setupTag && (
                            <Badge>{source.journal.setupTag}</Badge>
                        )}
                        {source.journal?.executionGrade && (
                            <Badge>Grade {source.journal.executionGrade}</Badge>
                        )}
                    </div>
                </div>

                {/* Pencarian */}
                <div className="border-b border-border/60 px-4 py-3 sm:px-5">
                    <div className="relative">
                        <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <circle cx="11" cy="11" r="8" />
                            <path d="M21 21l-4.35-4.35" />
                        </svg>
                        <TextInput
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={t('journal.copy.searchPlaceholder')}
                            className="pl-8"
                        />
                    </div>
                </div>

                {/* Daftar Target */}
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
                    {error && (
                        <div className="mb-3">
                            <ErrorNote message={error} />
                        </div>
                    )}

                    {candidates.length === 0 ? (
                        <div className="py-10 text-center text-xs text-muted-foreground">
                            {t('journal.copy.emptyTarget')}
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2">
                            {candidates.map((item) => {
                                const isSelected = selectedSet.has(item.trade.id)
                                const isSamePair =
                                    item.trade.symbol.trim().toUpperCase() === srcSymbol
                                const alreadyFilled = hasJournalContent(item)

                                return (
                                    <button
                                        key={item.trade.id}
                                        type="button"
                                        onClick={() => toggleSelect(item.trade.id)}
                                        className={cn(
                                            'flex min-h-11 w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                                            isSelected
                                                ? 'border-primary bg-primary/8'
                                                : 'border-border/80 bg-background/60 hover:border-primary/40 hover:bg-muted/40'
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors',
                                                isSelected
                                                    ? 'border-primary bg-primary text-primary-foreground'
                                                    : 'border-border bg-card'
                                            )}
                                            aria-hidden="true"
                                        >
                                            {isSelected && (
                                                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                                                    <path d="M20 6L9 17l-5-5" />
                                                </svg>
                                            )}
                                        </span>

                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="text-xs font-semibold text-foreground">
                                                        {item.trade.symbol}
                                                    </span>
                                                    <Badge
                                                        tone={
                                                            item.trade.direction === 'long'
                                                                ? 'profit'
                                                                : 'loss'
                                                        }
                                                    >
                                                        {item.trade.direction.toUpperCase()}
                                                    </Badge>
                                                    {isSamePair && (
                                                        <Badge tone="default">
                                                            {t('journal.copy.samePairBadge')}
                                                        </Badge>
                                                    )}
                                                    {alreadyFilled && (
                                                        <Badge tone="warning">
                                                            {t('journal.copy.hasJournalBadge')}
                                                        </Badge>
                                                    )}
                                                </div>
                                                <PnlValue
                                                    value={formatPnl(item.trade.realizedPnl)}
                                                    hide={hidePnl}
                                                    className={cn(
                                                        'tabular text-xs font-semibold',
                                                        pnlColorClass(item.trade.realizedPnl)
                                                    )}
                                                />
                                            </div>
                                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                                                <span className="tabular">
                                                    Entry {formatPrice(item.trade.entryPrice)}
                                                </span>
                                                <span className="tabular">
                                                    {formatDateTime(item.trade.entryTime)}
                                                </span>
                                                {item.journal?.setupTag && (
                                                    <span className="truncate">
                                                        {item.journal.setupTag}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </button>
                                )
                            })}
                        </div>
                    )}
                </div>

                {/* Konfirmasi Overwrite + Footer */}
                <div className="border-t border-border bg-card px-4 py-3 sm:px-5">
                    {overwriteCount > 0 && (
                        <div className="mb-2.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-foreground">
                            {t('journal.copy.overwriteNotice', { count: overwriteCount })}
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                            {t('journal.copy.selectedCount', { count: selectedIds.length })}
                        </span>
                        <div className="flex items-center gap-2">
                            <Button
                                size="sm"
                                variant="ghost"
                                className="min-h-11 sm:min-h-9"
                                onClick={onClose}
                                disabled={copying}
                            >
                                {t('common.cancel')}
                            </Button>
                            <Button
                                size="sm"
                                variant="primary"
                                className="min-h-11 sm:min-h-9"
                                disabled={selectedIds.length === 0 || copying}
                                onClick={() => void handleSubmit()}
                            >
                                {copying
                                    ? t('journal.copy.copying')
                                    : confirmingOverwrite
                                      ? t('journal.copy.confirmOverwrite')
                                      : t('journal.copy.submit')}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}
