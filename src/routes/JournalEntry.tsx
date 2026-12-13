import { useMemo, useState } from 'react'
import type { ExecutionGrade, TradeDetail } from '@shared/domain'
import { PageHeader } from '../components/AppShell'
import { Badge, Button, EmptyState } from '../components/ui'
import { SharePnlModal } from '../components/SharePnlModal'
import { CopyJournalModal } from '../components/CopyJournalModal'
import { ReviewWorkspace } from '../components/reviews/ReviewWorkspace'
import { PnlValue } from '../components/PnlValue'
import { useI18n } from '../lib/i18n'
import { formatDateTime, formatPnl, formatR, pnlColorClass, rColorClass } from '../lib/format'
import { cn } from '../lib/utils'

/**
 * Journal Entry — daftar trade untuk diisi/ditinjau catatannya.
 *
 * Halaman ini fokus pada SISI SUBJEKTIF trade, bukan angka. Tujuannya supaya
 * review bisa dilakukan sebagai satu sesi terpisah tanpa terganggu angka P&L
 * (brief §5.3).
 *
 * Prinsip yang ditampilkan eksplisit di UI (brief §5.3 & §12):
 * grade eksekusi menilai PROSES, dan sengaja ditampilkan berdampingan dengan
 * hasil supaya user bisa melihat sendiri kapan keduanya tidak sejalan.
 */

type Filter = 'all' | 'needs-review' | 'graded'
export type JournalSubTab = 'trades' | 'reviews'

interface JournalEntryProps {
    trades: TradeDetail[]
    hidePnl?: boolean
    activeTab?: JournalSubTab
    onTabChange?: (tab: JournalSubTab) => void
    selectedReviewDocId?: number | null
    onSelectReviewDocId?: (id: number | null) => void
    onOpen: (detail: TradeDetail) => void
    onDataChanged?: () => void | Promise<void>
}

export function JournalEntry({
    trades,
    hidePnl = false,
    activeTab: controlledTab,
    onTabChange,
    selectedReviewDocId,
    onSelectReviewDocId,
    onOpen,
    onDataChanged
}: JournalEntryProps): React.JSX.Element {
    const { t } = useI18n()
    const [internalTab, setInternalTab] = useState<JournalSubTab>('trades')
    const activeTab = controlledTab ?? internalTab
    const setTab = (next: JournalSubTab) => {
        setInternalTab(next)
        onTabChange?.(next)
    }

    const [filter, setFilter] = useState<Filter>('all')
    const [sharePnlDetail, setSharePnlDetail] = useState<TradeDetail | null>(null)
    const [copyJournalSource, setCopyJournalSource] = useState<TradeDetail | null>(null)
    const [copyBanner, setCopyBanner] = useState<string | null>(null)

    const filtered = useMemo(() => {
        const sorted = [...trades].sort((a, b) => b.trade.exitTime - a.trade.exitTime)
        if (filter === 'needs-review') {
            // "Perlu review" = belum ada review post-trade.
            return sorted.filter((d) => !d.journal?.postTradeReview)
        }
        if (filter === 'graded') {
            return sorted.filter((d) => d.journal?.executionGrade)
        }
        return sorted
    }, [trades, filter])

    const needsReviewCount = trades.filter((d) => !d.journal?.postTradeReview).length

    const subTabs: ReadonlyArray<{ id: JournalSubTab; label: string }> = [
        { id: 'trades', label: t('journal.tab.trades') },
        { id: 'reviews', label: t('journal.tab.reviews') }
    ]

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <PageHeader
                title={t('journal.title')}
                description={
                    activeTab === 'trades'
                        ? t('journal.subtitle.trades')
                        : t('journal.subtitle.reviews')
                }
                actions={
                    activeTab === 'trades' ? (
                        <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
                            {(
                                [
                                    { id: 'all', label: 'Semua' },
                                    { id: 'needs-review', label: `Perlu Review (${needsReviewCount})` },
                                    { id: 'graded', label: 'Sudah Digrade' }
                                ] as { id: Filter; label: string }[]
                            ).map((option) => (
                                <button
                                    key={option.id}
                                    type="button"
                                    onClick={() => setFilter(option.id)}
                                    className={cn(
                                        'rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                                        filter === option.id
                                            ? 'bg-primary text-primary-foreground'
                                            : 'text-muted-foreground hover:text-foreground'
                                    )}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                    ) : undefined
                }
            />

            {/* Sub-tab bar tonal (ADR-0005, aksesibel keyboard & target sentuh 44px) */}
            <div className="shrink-0 border-b border-border/40 bg-card/45 px-4 py-2 md:px-6">
                <div
                    role="tablist"
                    aria-label={t('journal.title')}
                    className="flex items-center gap-2 overflow-x-auto pb-0.5"
                >
                    {subTabs.map((tab, idx) => {
                        const isActive = activeTab === tab.id
                        return (
                            <button
                                key={tab.id}
                                id={`journal-tab-${tab.id}`}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                aria-controls={`journal-panel-${tab.id}`}
                                tabIndex={isActive ? 0 : -1}
                                onClick={() => setTab(tab.id)}
                                onKeyDown={(e) => {
                                    let nextIdx: number | null = null
                                    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % subTabs.length
                                    else if (e.key === 'ArrowLeft')
                                        nextIdx = (idx - 1 + subTabs.length) % subTabs.length
                                    else if (e.key === 'Home') nextIdx = 0
                                    else if (e.key === 'End') nextIdx = subTabs.length - 1
                                    if (nextIdx !== null) {
                                        e.preventDefault()
                                        const nextTab = subTabs[nextIdx]!
                                        setTab(nextTab.id)
                                        document.getElementById(`journal-tab-${nextTab.id}`)?.focus()
                                    }
                                }}
                                className={cn(
                                    'min-h-11 sm:min-h-9 shrink-0 rounded-lg px-3.5 text-xs font-semibold transition-colors',
                                    isActive
                                        ? 'bg-primary text-primary-foreground'
                                        : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                )}
                            >
                                {tab.label}
                            </button>
                        )
                    })}
                </div>
            </div>

            {activeTab === 'reviews' ? (
                <div
                    id="journal-panel-reviews"
                    role="tabpanel"
                    aria-labelledby="journal-tab-reviews"
                    className="flex-1 min-h-0 overflow-hidden"
                >
                    <ReviewWorkspace
                        trades={trades}
                        hidePnl={hidePnl}
                        selectedDocId={selectedReviewDocId}
                        onSelectDocIdChange={onSelectReviewDocId}
                    />
                </div>
            ) : (
            <div
                id="journal-panel-trades"
                role="tabpanel"
                aria-labelledby="journal-tab-trades"
                className="flex-1 overflow-y-auto px-4 py-4 md:px-6"
            >
                {filtered.length === 0 ? (
                    <EmptyState
                        title={filter === 'needs-review' ? 'Semua trade sudah direview' : 'Tidak ada trade'}
                        description={
                            filter === 'needs-review'
                                ? 'Semua trade sudah punya review post-trade. Kerja bagus.'
                                : 'Tambahkan trade di Trade Log untuk mulai mengisi jurnal.'
                        }
                    />
                ) : (
                    <div className="flex flex-col gap-2">
                        {filtered.map((detail) => {
                            const hasThesis = Boolean(detail.journal?.preTradeThesis)
                            const hasReview = Boolean(detail.journal?.postTradeReview)
                            return (
                                <article
                                    key={detail.trade.id}
                                    className="rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:border-primary/40"
                                >
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Badge tone={detail.trade.direction === 'long' ? 'profit' : 'loss'}>
                                                    {detail.trade.direction === 'long' ? 'Long' : 'Short'}
                                                </Badge>
                                                <span className="text-sm font-medium">{detail.trade.symbol}</span>
                                                {detail.journal?.setupTag && (
                                                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                                        {detail.journal.setupTag}
                                                    </span>
                                                )}
                                                {detail.journal?.emotionTag && (
                                                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                                        {detail.journal.emotionTag}
                                                    </span>
                                                )}
                                                {detail.tags.length > 0 && detail.tags.map((tag) => (
                                                    <span
                                                        key={tag.id}
                                                        className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                                                    >
                                                        #{tag.name}
                                                    </span>
                                                ))}
                                                {detail.journal?.screenshotPath && (
                                                    <span className="text-[10px] text-muted-foreground" title="Punya lampiran screenshot">
                                                        gambar
                                                    </span>
                                                )}
                                                {!hasThesis && <Badge tone="warning">tanpa tesis</Badge>}
                                                {!hasReview && <Badge tone="warning">tanpa review</Badge>}
                                            </div>

                                            <p className="mt-1.5 text-[11px] text-muted-foreground">
                                                Exit {formatDateTime(detail.trade.exitTime)}
                                            </p>

                                            {detail.journal?.preTradeThesis && (
                                                <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                                                    <span className="font-medium text-foreground">Tesis: </span>
                                                    {detail.journal.preTradeThesis}
                                                </p>
                                            )}
                                            {detail.journal?.postTradeReview && (
                                                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                                                    <span className="font-medium text-foreground">Review: </span>
                                                    {detail.journal.postTradeReview}
                                                </p>
                                            )}
                                        </div>

                                        <div className="flex shrink-0 flex-row items-center justify-between gap-2 sm:flex-col sm:items-end sm:gap-1.5">
                                            <div className="flex flex-col sm:items-end">
                                                <PnlValue
                                                    value={formatPnl(detail.trade.realizedPnl)}
                                                    hide={hidePnl}
                                                    className={cn(
                                                        'tabular text-sm font-medium',
                                                        pnlColorClass(detail.trade.realizedPnl)
                                                    )}
                                                />
                                                <span className={cn('tabular text-[11px]', rColorClass(detail.rMultiple))}>
                                                    {formatR(detail.rMultiple)}
                                                </span>
                                                <GradeDisplay grade={detail.journal?.executionGrade ?? null} />
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                {trades.length > 1 && (
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="min-h-11 sm:min-h-8 px-3 sm:px-2 text-[11px]"
                                                        onClick={() => setCopyJournalSource(detail)}
                                                    >
                                                        {t('journal.copy.button')}
                                                    </Button>
                                                )}
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="min-h-11 sm:min-h-8 px-3 sm:px-2 text-[11px] text-primary hover:bg-primary/10"
                                                    onClick={() => setSharePnlDetail(detail)}
                                                >
                                                    Pamer
                                                </Button>
                                                <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => onOpen(detail)}>
                                                    Buka Jurnal
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                </article>
                            )
                        })}
                    </div>
                )}
            </div>
            )}

            {copyBanner && (
                <div className="fixed bottom-4 right-4 z-40 rounded-xl border border-profit/40 bg-card px-4 py-2.5 text-xs font-medium text-profit shadow-lg">
                    {copyBanner}
                </div>
            )}

            {copyJournalSource && (
                <CopyJournalModal
                    isOpen={Boolean(copyJournalSource)}
                    source={copyJournalSource}
                    trades={trades}
                    onClose={() => setCopyJournalSource(null)}
                    onCopied={async (count) => {
                        await onDataChanged?.()
                        setCopyBanner(t('journal.copy.success', { count }))
                        setTimeout(() => setCopyBanner(null), 3500)
                    }}
                />
            )}

            {/* Modal Pamer PnL Per Trade */}
            {sharePnlDetail && (
                <SharePnlModal
                    isOpen={Boolean(sharePnlDetail)}
                    onClose={() => setSharePnlDetail(null)}
                    detail={sharePnlDetail}
                />
            )}
        </div>
    )
}

/**
 * Tampilan grade eksekusi.
 *
 * Sengaja BUKAN skor gabungan dengan P&L. Grade tinggi tidak berarti profit,
 * dan sebaliknya. Menggabungkan keduanya akan membuat user salah belajar dari
 * datanya sendiri (brief §5.3, §12).
 */
function GradeDisplay({ grade }: { grade: ExecutionGrade | null }): React.JSX.Element {
    if (!grade) {
        return <span className="text-[10px] text-muted-foreground">belum digrade</span>
    }

    const description: Record<ExecutionGrade, string> = {
        A: 'sesuai rencana',
        B: 'deviasi minor',
        C: 'banyak deviasi',
        D: 'melanggar aturan'
    }

    const tone = grade === 'A' ? 'profit' : grade === 'D' ? 'loss' : 'muted'

    return (
        <div className="flex items-center gap-1.5" title={`Eksekusi: ${description[grade]}`}>
            <Badge tone={tone}>Grade {grade}</Badge>
            <span className="text-[10px] text-muted-foreground">{description[grade]}</span>
        </div>
    )
}
