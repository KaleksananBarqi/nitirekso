import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import type { ReviewDocument, ReviewDocumentExportFormat, ReviewPeriodType } from '@shared/ipc-contract'
import { compilePerformanceReport } from '../../lib/analytics'
import {
    filterTradesForExport,
    getPeriodPresetRange,
    localDateRangeToUtcMs,
    toLocalYmd
} from '../../lib/datePeriods'
import { formatDate, formatPnl, formatR, formatRatio, pnlColorClass, rColorClass } from '../../lib/format'
import { useI18n } from '../../lib/i18n'
import { buildReviewTemplateMarkdown } from '../../lib/reviewDocs/templates'
import { cn } from '../../lib/utils'
import { PnlValue } from '../PnlValue'
import { Badge, Button, EmptyState, ErrorNote, TextInput } from '../ui'
import { RichDocEditor } from './RichDocEditor'

interface ReviewWorkspaceProps {
    trades: TradeDetail[]
    hidePnl: boolean
    selectedDocId?: number | null
    onSelectDocIdChange?: (id: number | null) => void
}

type FilterPeriod = 'all' | ReviewPeriodType

function epochToLocalYmdInput(epochMs: number | null): string {
    if (epochMs === null) return ''
    return toLocalYmd(new Date(epochMs))
}

function formatTimeClock(ts: number): string {
    return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export function ReviewWorkspace({
    trades,
    hidePnl,
    selectedDocId,
    onSelectDocIdChange
}: ReviewWorkspaceProps): React.JSX.Element {
    const { t, locale } = useI18n()
    const [docs, setDocs] = useState<ReviewDocument[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [filterPeriod, setFilterPeriod] = useState<FilterPeriod>('all')
    const [searchQuery, setSearchQuery] = useState('')

    const [activeId, setActiveId] = useState<number | null>(selectedDocId ?? null)
    const [mobileShowEditor, setMobileShowEditor] = useState(Boolean(selectedDocId))

    // Draft fields untuk dokumen aktif
    const [draftTitle, setDraftTitle] = useState('')
    const [draftPeriodType, setDraftPeriodType] = useState<ReviewPeriodType>('weekly')
    const [draftFromYmd, setDraftFromYmd] = useState('')
    const [draftToYmd, setDraftToYmd] = useState('')
    const [draftContentMd, setDraftContentMd] = useState('')
    const [draftTagsText, setDraftTagsText] = useState('')

    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
    const [summaryOpen, setSummaryOpen] = useState(true)
    const [exportMenuOpen, setExportMenuOpen] = useState(false)
    const [includeSummaryExport, setIncludeSummaryExport] = useState(true)
    const [exporting, setExporting] = useState(false)
    const [banner, setBanner] = useState<string | null>(null)

    const autosaveTimerRef = useRef<number | null>(null)
    const isHydratingRef = useRef(false)
    const isDirtyRef = useRef(false)
    const activeDocRef = useRef<ReviewDocument | null>(null)
    const latestDraftRef = useRef<{
        docId: number
        title: string
        periodType: ReviewPeriodType
        fromYmd: string
        toYmd: string
        contentMd: string
        tagsText: string
    } | null>(null)
    const flushSaveRef = useRef<() => Promise<void>>(async () => {})

    const loadDocs = useCallback(async () => {
        if (!window.api?.listReviewDocuments) {
            setLoading(false)
            return
        }
        try {
            const list = await window.api.listReviewDocuments('all')
            setDocs(list)
            setActiveId((prev) => {
                if (selectedDocId && list.some((d) => d.id === selectedDocId)) return selectedDocId
                if (prev && list.some((d) => d.id === prev)) return prev
                return list[0]?.id ?? null
            })
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setLoading(false)
        }
    }, [selectedDocId])

    useEffect(() => {
        void loadDocs()
    }, [loadDocs])

    // Sinkronisasi apabila parent (mis. dari Analytics AI) memilih dokumen baru
    useEffect(() => {
        if (selectedDocId) {
            setActiveId(selectedDocId)
            setMobileShowEditor(true)
            void loadDocs()
        }
    }, [selectedDocId, loadDocs])

    // Dengarkan pembaruan Sync Vault agar daftar dokumen otomatis segar
    useEffect(() => {
        if (!window.api?.onDeviceSyncUpdated) return
        return window.api.onDeviceSyncUpdated(() => {
            void loadDocs()
        })
    }, [loadDocs])

    // Dengarkan pembaruan dokumen review dari tool tulis MCP Bridge
    useEffect(() => {
        if (!window.api?.onMcpDataChanged) return
        return window.api.onMcpDataChanged(() => {
            void loadDocs()
        })
    }, [loadDocs])

    const activeDoc = useMemo(
        () => docs.find((d) => d.id === activeId) ?? null,
        [docs, activeId]
    )
    activeDocRef.current = activeDoc

    // Muat draft saat activeDoc berganti
    useEffect(() => {
        if (!activeDoc) return
        isHydratingRef.current = true
        isDirtyRef.current = false
        const nextFromYmd = epochToLocalYmdInput(activeDoc.periodStart)
        const nextToYmd = epochToLocalYmdInput(activeDoc.periodEnd)
        const nextTagsText = activeDoc.tags.join(' ')

        setDraftTitle(activeDoc.title)
        setDraftPeriodType(activeDoc.periodType)
        setDraftFromYmd(nextFromYmd)
        setDraftToYmd(nextToYmd)
        setDraftContentMd(activeDoc.contentMd)
        setDraftTagsText(nextTagsText)
        latestDraftRef.current = {
            docId: activeDoc.id,
            title: activeDoc.title,
            periodType: activeDoc.periodType,
            fromYmd: nextFromYmd,
            toYmd: nextToYmd,
            contentMd: activeDoc.contentMd,
            tagsText: nextTagsText
        }
        setSaveState('saved')
        setLastSavedAt(activeDoc.updatedAt)
        const timer = window.setTimeout(() => {
            isHydratingRef.current = false
        }, 50)
        return () => window.clearTimeout(timer)
    }, [activeDoc?.id])

    const flushSave = useCallback(
        async (override?: {
            title?: string
            periodType?: ReviewPeriodType
            fromYmd?: string
            toYmd?: string
            contentMd?: string
            tagsText?: string
        }) => {
            const snap = latestDraftRef.current
            const docId = snap?.docId ?? activeDocRef.current?.id
            if (!docId || !window.api?.updateReviewDocument) return

            if (autosaveTimerRef.current !== null) {
                window.clearTimeout(autosaveTimerRef.current)
                autosaveTimerRef.current = null
            }
            isDirtyRef.current = false

            const title = (override?.title ?? snap?.title ?? draftTitle).trim() || t('reviews.untitled')
            const periodType = override?.periodType ?? snap?.periodType ?? draftPeriodType
            const fromYmd = override?.fromYmd ?? snap?.fromYmd ?? draftFromYmd
            const toYmd = override?.toYmd ?? snap?.toYmd ?? draftToYmd
            const contentMd = override?.contentMd ?? snap?.contentMd ?? draftContentMd
            const tagsText = override?.tagsText ?? snap?.tagsText ?? draftTagsText

            const rangeMs = localDateRangeToUtcMs(fromYmd || undefined, toYmd || undefined)
            const tags = tagsText
                .split(/[\s,]+/)
                .map((s) => s.replace(/^#+/, '').trim())
                .filter(Boolean)

            setSaveState('saving')
            try {
                const res = await window.api.updateReviewDocument(docId, {
                    title,
                    periodType,
                    periodStart: fromYmd ? (rangeMs.from ?? null) : null,
                    periodEnd: toYmd ? (rangeMs.to ?? null) : null,
                    contentMd,
                    tags
                })
                if (res.ok && res.data) {
                    const updated = res.data
                    setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
                    if (activeDocRef.current?.id === updated.id) {
                        setSaveState('saved')
                        setLastSavedAt(updated.updatedAt)
                    }
                } else {
                    setError(res.error ?? t('reviews.error.saveFailed'))
                }
            } catch (err) {
                setError(err instanceof Error ? err.message : String(err))
            }
        },
        [draftTitle, draftPeriodType, draftFromYmd, draftToYmd, draftContentMd, draftTagsText, t]
    )
    flushSaveRef.current = flushSave

    // Auto-save ter-debounce 800ms setiap kali draft berubah
    useEffect(() => {
        if (isHydratingRef.current || !activeDoc) return
        latestDraftRef.current = {
            docId: activeDoc.id,
            title: draftTitle,
            periodType: draftPeriodType,
            fromYmd: draftFromYmd,
            toYmd: draftToYmd,
            contentMd: draftContentMd,
            tagsText: draftTagsText
        }
        isDirtyRef.current = true
        setSaveState('saving')
        if (autosaveTimerRef.current !== null) {
            window.clearTimeout(autosaveTimerRef.current)
        }
        autosaveTimerRef.current = window.setTimeout(() => {
            void flushSaveRef.current()
        }, 800)

        return () => {
            if (autosaveTimerRef.current !== null) {
                window.clearTimeout(autosaveTimerRef.current)
                autosaveTimerRef.current = null
            }
        }
    }, [draftTitle, draftPeriodType, draftFromYmd, draftToYmd, draftContentMd, draftTagsText])

    // Pastikan perubahan yang belum sempat ter-flush ikut tersimpan saat unmount
    useEffect(() => {
        return () => {
            if (autosaveTimerRef.current !== null) {
                window.clearTimeout(autosaveTimerRef.current)
                autosaveTimerRef.current = null
            }
            if (isDirtyRef.current) {
                void flushSaveRef.current()
            }
        }
    }, [])

    const handleSelectDoc = async (nextId: number): Promise<void> => {
        if (nextId === activeId) {
            setMobileShowEditor(true)
            return
        }
        if (isDirtyRef.current) {
            await flushSaveRef.current()
        }
        setActiveId(nextId)
        onSelectDocIdChange?.(nextId)
        setMobileShowEditor(true)
    }

    const handleCreateQuick = async (periodType: ReviewPeriodType): Promise<void> => {
        if (!window.api?.createReviewDocument) return
        if (isDirtyRef.current) {
            await flushSaveRef.current()
        }
        setError(null)
        const now = new Date()
        let range = { from: '', to: '' }
        let title = t('reviews.defaultTitle.free')

        if (periodType === 'weekly') {
            range = getPeriodPresetRange('thisWeek', now)
            title = t('reviews.defaultTitle.weekly', {
                range: `${range.from} ${t('reviews.rangeSeparator')} ${range.to}`
            })
        } else if (periodType === 'monthly') {
            range = getPeriodPresetRange('thisMonth', now)
            const monthName = now.toLocaleDateString(locale === 'en' ? 'en-US' : 'id-ID', {
                month: 'long',
                year: 'numeric'
            })
            title = t('reviews.defaultTitle.monthly', { month: monthName })
        }

        const rangeMs = localDateRangeToUtcMs(range.from || undefined, range.to || undefined)
        const contentMd =
            periodType === 'free' ? '' : buildReviewTemplateMarkdown(periodType, locale)

        const res = await window.api.createReviewDocument({
            periodType,
            periodStart: rangeMs.from ?? null,
            periodEnd: rangeMs.to ?? null,
            title,
            contentMd,
            tags: []
        })

        if (!res.ok || !res.data) {
            setError(res.error ?? t('reviews.error.createFailed'))
            return
        }

        const created = res.data
        setDocs((prev) => [created, ...prev])
        setActiveId(created.id)
        onSelectDocIdChange?.(created.id)
        setMobileShowEditor(true)
    }

    const handleDeleteActive = async (): Promise<void> => {
        if (!activeDoc || !window.api?.deleteReviewDocument) return
        if (!window.confirm(t('reviews.confirmDelete', { title: activeDoc.title }))) return

        const res = await window.api.deleteReviewDocument(activeDoc.id)
        if (!res.ok) {
            setError(res.error ?? t('reviews.error.deleteFailed'))
            return
        }

        const remaining = docs.filter((d) => d.id !== activeDoc.id)
        setDocs(remaining)
        const nextId = remaining[0]?.id ?? null
        setActiveId(nextId)
        onSelectDocIdChange?.(nextId)
        setMobileShowEditor(false)
    }

    const handleInsertTemplate = (): void => {
        if (!activeDoc) return
        const tpl = buildReviewTemplateMarkdown(draftPeriodType, locale)
        const nextMd = draftContentMd.trim() ? `${draftContentMd.trim()}\n\n${tpl}` : tpl
        setDraftContentMd(nextMd)
    }

    const handleExportDoc = async (fmt: ReviewDocumentExportFormat): Promise<void> => {
        if (!activeDoc || !window.api?.exportReviewDocument) return
        setExportMenuOpen(false)
        await flushSave()
        setExporting(true)
        setError(null)
        try {
            const kindLabel = periodBadgeLabel(draftPeriodType)
            let periodLabel = kindLabel
            if (draftFromYmd && draftToYmd) {
                periodLabel = `${kindLabel} (${draftFromYmd} ${t('reviews.rangeSeparator')} ${draftToYmd})`
            } else if (draftFromYmd) {
                periodLabel = `${kindLabel} (${draftFromYmd})`
            } else if (draftToYmd) {
                periodLabel = `${kindLabel} (${draftToYmd})`
            }
            const res = await window.api.exportReviewDocument(activeDoc.id, fmt, {
                includeSummary: includeSummaryExport,
                hideUsd: hidePnl,
                periodLabel
            })
            if (!res.ok) {
                setError(res.error ?? t('reviews.error.exportFailed'))
                return
            }
            if (res.data) {
                setBanner(t('reviews.exportSuccess', { path: res.data }))
                setTimeout(() => setBanner(null), 4000)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setExporting(false)
        }
    }

    const filteredDocs = useMemo(() => {
        const q = searchQuery.trim().toLowerCase()
        return docs.filter((doc) => {
            if (filterPeriod !== 'all' && doc.periodType !== filterPeriod) return false
            if (!q) return true
            return (
                doc.title.toLowerCase().includes(q) ||
                doc.contentMd.toLowerCase().includes(q) ||
                doc.tags.some((tg) => tg.toLowerCase().includes(q))
            )
        })
    }, [docs, filterPeriod, searchQuery])

    // Ringkasan performa otomatis untuk periode dokumen aktif
    const periodSummaryReport = useMemo(() => {
        if (!draftFromYmd && !draftToYmd) return null
        const rangeMs = localDateRangeToUtcMs(draftFromYmd || undefined, draftToYmd || undefined)
        const matching = filterTradesForExport(trades, rangeMs)
        return {
            count: matching.length,
            report: compilePerformanceReport(matching)
        }
    }, [trades, draftFromYmd, draftToYmd])

    const periodBadgeLabel = (pt: ReviewPeriodType): string => {
        if (pt === 'weekly') return t('reviews.filter.weekly')
        if (pt === 'monthly') return t('reviews.filter.monthly')
        return t('reviews.filter.free')
    }

    return (
        <div className="flex h-full flex-col overflow-hidden">
            {error && (
                <div className="shrink-0 px-4 pt-3 md:px-6">
                    <ErrorNote message={error} />
                </div>
            )}

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[295px_minmax(0,1fr)] overflow-hidden">
                {/* ── PANEL KIRI: DAFTAR DOKUMEN & AKSI CEPAT ── */}
                <aside
                    className={cn(
                        'flex flex-col border-r border-border/50 bg-card/40 overflow-hidden',
                        mobileShowEditor && activeDoc ? 'hidden md:flex' : 'flex'
                    )}
                >
                    <div className="p-3 border-b border-border/45 flex flex-col gap-2">
                        <div className="grid grid-cols-2 gap-1.5">
                            <Button
                                size="sm"
                                variant="primary"
                                className="min-h-11 sm:min-h-9 px-2 text-[11px]"
                                onClick={() => void handleCreateQuick('weekly')}
                            >
                                {t('reviews.newWeekly')}
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                className="min-h-11 sm:min-h-9 px-2 text-[11px]"
                                onClick={() => void handleCreateQuick('monthly')}
                            >
                                {t('reviews.newMonthly')}
                            </Button>
                        </div>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-11 sm:min-h-8 w-full justify-start px-2.5 text-[11px] text-muted-foreground hover:text-foreground"
                            onClick={() => void handleCreateQuick('free')}
                        >
                            {t('reviews.newFree')}
                        </Button>

                        <TextInput
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={t('reviews.searchPlaceholder')}
                            className="min-h-11 sm:min-h-0 sm:h-9 text-xs"
                        />

                        <div className="flex flex-wrap gap-1">
                            {(
                                [
                                    { id: 'all', label: t('reviews.filter.all') },
                                    { id: 'weekly', label: t('reviews.filter.weekly') },
                                    { id: 'monthly', label: t('reviews.filter.monthly') },
                                    { id: 'free', label: t('reviews.filter.free') }
                                ] as { id: FilterPeriod; label: string }[]
                            ).map((chip) => (
                                <button
                                    key={chip.id}
                                    type="button"
                                    onClick={() => setFilterPeriod(chip.id)}
                                    className={cn(
                                        'min-h-11 sm:min-h-0 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                                        filterPeriod === chip.id
                                            ? 'bg-primary text-primary-foreground font-semibold'
                                            : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                >
                                    {chip.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1.5">
                        {loading ? (
                            <p className="p-4 text-xs text-muted-foreground">{t('reviews.loading')}</p>
                        ) : filteredDocs.length === 0 ? (
                            <div className="p-4 text-center text-xs text-muted-foreground">
                                {t('reviews.emptyList')}
                            </div>
                        ) : (
                            filteredDocs.map((doc) => {
                                const isActive = doc.id === activeId
                                return (
                                    <button
                                        key={doc.id}
                                        type="button"
                                        onClick={() => void handleSelectDoc(doc.id)}
                                        className={cn(
                                            'flex min-h-11 w-full flex-col gap-1 rounded-lg px-3 py-2.5 text-left transition-colors',
                                            isActive
                                                ? 'bg-accent text-foreground shadow-[inset_2.5px_0_0_var(--primary)]'
                                                : 'hover:bg-muted/60 text-muted-foreground hover:text-foreground'
                                        )}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-xs font-semibold text-foreground">
                                                {doc.title}
                                            </span>
                                            <Badge tone="muted" className="shrink-0 text-[9px] px-1.5 py-0">
                                                {periodBadgeLabel(doc.periodType)}
                                            </Badge>
                                        </div>
                                        <span className="text-[10px] text-muted-foreground">
                                            {formatDate(doc.updatedAt)}
                                        </span>
                                    </button>
                                )
                            })
                        )}
                    </div>
                </aside>

                {/* ── PANEL KANAN: WORKSPACE EDITOR DOKUMEN ── */}
                <section
                    className={cn(
                        'flex flex-col overflow-hidden bg-background',
                        !mobileShowEditor && activeDoc ? 'hidden md:flex' : 'flex'
                    )}
                >
                    {!activeDoc ? (
                        <EmptyState
                            title={t('reviews.emptyStateTitle')}
                            description={t('reviews.emptyStateDesc')}
                            action={
                                <div className="flex flex-wrap justify-center gap-2">
                                    <Button variant="primary" onClick={() => void handleCreateQuick('weekly')}>
                                        {t('reviews.newWeekly')}
                                    </Button>
                                    <Button variant="outline" onClick={() => void handleCreateQuick('monthly')}>
                                        {t('reviews.newMonthly')}
                                    </Button>
                                </div>
                            }
                        />
                    ) : (
                        <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6 flex flex-col gap-4">
                            {/* Toolbar Dokumen Atas */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/45 pb-3">
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className="md:hidden min-h-11 px-2.5 text-xs"
                                        onClick={() => setMobileShowEditor(false)}
                                    >
                                        {t('reviews.backToList')}
                                    </Button>
                                    <span className="text-[11px] text-muted-foreground">
                                        {saveState === 'saving'
                                            ? t('reviews.status.saving')
                                            : lastSavedAt
                                              ? t('reviews.status.savedAt', { time: formatTimeClock(lastSavedAt) })
                                              : t('reviews.status.ready')}
                                    </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 relative">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className="min-h-11 sm:min-h-8 text-xs"
                                        onClick={handleInsertTemplate}
                                    >
                                        {t('reviews.insertTemplate')}
                                    </Button>

                                    <div className="relative">
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="min-h-11 sm:min-h-8 text-xs"
                                            disabled={exporting}
                                            onClick={() => setExportMenuOpen((v) => !v)}
                                        >
                                            {exporting ? t('export.exporting') : t('reviews.exportMenu')}
                                        </Button>
                                        {exportMenuOpen && (
                                            <div className="absolute right-0 top-full z-30 mt-1.5 w-60 rounded-xl border border-border bg-card p-2 shadow-xl">
                                                <label className="mb-1.5 flex min-h-11 sm:min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[11px] text-foreground hover:bg-muted/60">
                                                    <input
                                                        type="checkbox"
                                                        checked={includeSummaryExport}
                                                        onChange={(e) => setIncludeSummaryExport(e.target.checked)}
                                                        className="h-3.5 w-3.5 accent-[var(--primary)]"
                                                    />
                                                    <span>{t('reviews.exportIncludeSummary')}</span>
                                                </label>
                                                <div className="border-t border-border/50 pt-1 flex flex-col gap-0.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleExportDoc('pdf')}
                                                        className="min-h-11 sm:min-h-8 rounded-lg px-2.5 text-left text-xs font-medium hover:bg-muted"
                                                    >
                                                        {t('reviews.exportPdf')}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleExportDoc('docx')}
                                                        className="min-h-11 sm:min-h-8 rounded-lg px-2.5 text-left text-xs font-medium hover:bg-muted"
                                                    >
                                                        {t('reviews.exportDocx')}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleExportDoc('md')}
                                                        className="min-h-11 sm:min-h-8 rounded-lg px-2.5 text-left text-xs font-medium hover:bg-muted"
                                                    >
                                                        {t('reviews.exportMd')}
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className="min-h-11 sm:min-h-8 text-xs text-loss hover:bg-loss/10"
                                        onClick={() => void handleDeleteActive()}
                                    >
                                        {t('reviews.delete')}
                                    </Button>
                                </div>
                            </div>

                            {/* Judul & Metadata Periode */}
                            <div className="flex flex-col gap-3">
                                <input
                                    type="text"
                                    value={draftTitle}
                                    onChange={(e) => setDraftTitle(e.target.value)}
                                    placeholder={t('reviews.titlePlaceholder')}
                                    className="w-full bg-transparent text-xl font-bold tracking-tight text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
                                />

                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <select
                                        value={draftPeriodType}
                                        onChange={(e) => setDraftPeriodType(e.target.value as ReviewPeriodType)}
                                        aria-label={t('reviews.periodTypeAria')}
                                        className="min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-input bg-card px-2.5 text-xs font-medium text-foreground"
                                    >
                                        <option value="weekly">{t('reviews.filter.weekly')}</option>
                                        <option value="monthly">{t('reviews.filter.monthly')}</option>
                                        <option value="free">{t('reviews.filter.free')}</option>
                                    </select>

                                    <div className="flex items-center gap-1.5">
                                        <input
                                            type="date"
                                            value={draftFromYmd}
                                            onChange={(e) => setDraftFromYmd(e.target.value)}
                                            aria-label={t('export.fromDate')}
                                            className="min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-input bg-card px-2 text-xs text-foreground"
                                        />
                                        <span className="text-muted-foreground">{t('reviews.rangeSeparator')}</span>
                                        <input
                                            type="date"
                                            value={draftToYmd}
                                            onChange={(e) => setDraftToYmd(e.target.value)}
                                            aria-label={t('export.toDate')}
                                            className="min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-input bg-card px-2 text-xs text-foreground"
                                        />
                                    </div>

                                    <input
                                        type="text"
                                        value={draftTagsText}
                                        onChange={(e) => setDraftTagsText(e.target.value)}
                                        placeholder={t('reviews.tagsPlaceholder')}
                                        className="min-h-11 sm:min-h-0 sm:h-9 min-w-[160px] flex-1 rounded-lg border border-input bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground/60"
                                    />
                                </div>
                            </div>

                            {/* Kartu Ringkasan Performa Periode Otomatis (Patuh Hide USD) */}
                            {periodSummaryReport && (
                                <div className="rounded-xl border border-border/60 bg-card/70 overflow-hidden">
                                    <button
                                        type="button"
                                        onClick={() => setSummaryOpen((v) => !v)}
                                        className="flex min-h-11 sm:min-h-10 w-full items-center justify-between px-3.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/40"
                                    >
                                        <span>
                                            {t('reviews.periodSummaryTitle', {
                                                count: periodSummaryReport.count
                                            })}
                                        </span>
                                        <span className="text-[11px] text-muted-foreground">
                                            {summaryOpen ? t('reviews.collapse') : t('reviews.expand')}
                                        </span>
                                    </button>
                                    {summaryOpen && (
                                        <div className="grid grid-cols-2 gap-2 border-t border-border/45 p-3 sm:grid-cols-3 lg:grid-cols-6">
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.trade')}
                                                </span>
                                                <span className="tabular text-xs font-bold">
                                                    {periodSummaryReport.report.summary.totalTrades} ({periodSummaryReport.report.summary.wins}W/{periodSummaryReport.report.summary.losses}L)
                                                </span>
                                            </div>
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.winRate')}
                                                </span>
                                                <span className="tabular text-xs font-bold">
                                                    {periodSummaryReport.report.summary.winRate === null
                                                        ? '-'
                                                        : `${(periodSummaryReport.report.summary.winRate * 100).toFixed(1)}%`}
                                                </span>
                                            </div>
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.profitFactor')}
                                                </span>
                                                <span className="tabular text-xs font-bold">
                                                    {formatRatio(periodSummaryReport.report.summary.profitFactor)}
                                                </span>
                                            </div>
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.totalR')}
                                                </span>
                                                <span
                                                    className={cn(
                                                        'tabular text-xs font-bold',
                                                        rColorClass(periodSummaryReport.report.summary.totalR)
                                                    )}
                                                >
                                                    {formatR(periodSummaryReport.report.summary.totalR)}
                                                </span>
                                            </div>
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.expectancyR')}
                                                </span>
                                                <span
                                                    className={cn(
                                                        'tabular text-xs font-bold',
                                                        rColorClass(periodSummaryReport.report.summary.expectancyR)
                                                    )}
                                                >
                                                    {formatR(periodSummaryReport.report.summary.expectancyR)}
                                                </span>
                                            </div>
                                            <div className="rounded-lg bg-muted/45 px-2.5 py-2">
                                                <span className="block text-[10px] text-muted-foreground">
                                                    {t('reviews.summary.netPnl')}
                                                </span>
                                                <span className="tabular text-xs font-bold">
                                                    <PnlValue
                                                        value={formatPnl(periodSummaryReport.report.summary.netPnlTotal)}
                                                        hide={hidePnl}
                                                        className={pnlColorClass(periodSummaryReport.report.summary.netPnlTotal)}
                                                    />
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Rich WYSIWYG Document Editor */}
                            <RichDocEditor
                                docId={activeDoc.id}
                                valueMd={draftContentMd}
                                onChangeMd={setDraftContentMd}
                                onSaveShortcut={() => void flushSave()}
                            />
                        </div>
                    )}
                </section>
            </div>

            {banner && (
                <div className="fixed bottom-4 right-4 z-40 rounded-xl border border-profit/40 bg-card px-4 py-2.5 text-xs font-medium text-profit shadow-lg">
                    {banner}
                </div>
            )}
        </div>
    )
}
