import { useEffect, useMemo, useRef, useState } from 'react'
import { computePlannedRR, type TradeDirection } from '@shared/domain'
import { Badge, Button, ErrorNote } from './ui'
import { textareaClass } from '../lib/ui'
import { useHidePnl } from '../hooks/useHidePnl'
import { formatPrice } from '../lib/format'
import { useI18n } from '../lib/i18n'
import {
    mapAiResultToParsed,
    parseTradePlanLocal,
    type ParsedTradePlan,
} from '../lib/planParser'
import { cn } from '../lib/utils'

export interface ImportTradePlanApplyPayload {
    symbol: string | null
    direction: TradeDirection | null
    selectedEntryPrice: number | null
    stopLoss: number | null
    selectedTargetPrice: number | null
    setupTag: string | null
    thesisText: string
    selectedTags: string[]
    checklistChecks: { label: string; checked: boolean }[]
    journalMergeMode: 'append' | 'replace'
}

interface ImportTradePlanModalProps {
    isOpen: boolean
    isNewTrade: boolean
    isExchangeSynced: boolean
    currentDirection: TradeDirection
    currentEntryPrice: number | null
    currentSize: number | null
    hasExistingJournal: boolean
    activeChecklistLabels: string[]
    onApply: (result: ImportTradePlanApplyPayload) => void
    onClose: () => void
}

function formatThesisDraft(plan: ParsedTradePlan, includeRaw: boolean): string {
    const baseStructured = plan.structuredThesis.trim()
    const baseRaw = plan.rawText.trim()
    if (includeRaw) {
        return baseStructured && baseStructured !== baseRaw
            ? `${baseStructured}\n\n---\n${baseRaw}`
            : baseRaw
    }
    return baseStructured || baseRaw
}

export function ImportTradePlanModal({
    isOpen,
    isNewTrade,
    isExchangeSynced,
    currentDirection,
    currentEntryPrice,
    currentSize,
    hasExistingJournal,
    activeChecklistLabels,
    onApply,
    onClose,
}: ImportTradePlanModalProps): React.JSX.Element | null {
    const { t, locale } = useI18n()
    const { hidePnl } = useHidePnl()

    const [rawText, setRawText] = useState('')
    const [parsed, setParsed] = useState<ParsedTradePlan | null>(null)
    const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null)
    const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null)
    const [includeRawThesis, setIncludeRawThesis] = useState(false)
    const [thesisDraft, setThesisDraft] = useState('')
    const [journalMergeMode, setJournalMergeMode] = useState<'append' | 'replace'>('append')
    const [selectedTags, setSelectedTags] = useState<string[]>([])
    const [checklistDraft, setChecklistDraft] = useState<
        { label: string; checked: boolean; reason: string }[]
    >([])

    const [aiConfigured, setAiConfigured] = useState(false)
    const [aiLoading, setAiLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const activeLabelsKey = activeChecklistLabels.join('\u0000')

    // Reset state setiap modal dibuka & cek status konfigurasi AI
    useEffect(() => {
        if (!isOpen) return
        setRawText('')
        setParsed(null)
        setSelectedEntryId(null)
        setSelectedTargetId(null)
        setIncludeRawThesis(false)
        setThesisDraft('')
        setJournalMergeMode('append')
        setSelectedTags([])
        setChecklistDraft([])
        setError(null)
        setAiLoading(false)

        let cancelled = false
        void window.api
            .getAiConfig()
            .then((status) => {
                if (!cancelled) setAiConfigured(Boolean(status.configured))
            })
            .catch(() => {
                if (!cancelled) setAiConfigured(false)
            })

        return () => {
            cancelled = true
        }
    }, [isOpen])

    // Tutup dengan tombol Escape (kecuali saat AI masih berjalan)
    useEffect(() => {
        if (!isOpen) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !aiLoading) {
                onClose()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [isOpen, aiLoading, onClose])

    // Sinkronkan kontrol preview setiap hasil parse baru masuk (lokal atau AI)
    const hydratePreviewState = (next: ParsedTradePlan) => {
        setParsed(next)
        setSelectedEntryId(next.defaultEntryId)
        setSelectedTargetId(next.defaultTargetId)
        setSelectedTags(next.suggestedTags)
        setChecklistDraft(next.checklistRecommendations.map((c) => ({ ...c })))
        setThesisDraft(formatThesisDraft(next, includeRawThesis))
    }

    // Auto-parse lokal dengan debounce 150ms saat teks ditempel/diubah
    useEffect(() => {
        if (!isOpen) return
        const trimmed = rawText.trim()
        if (!trimmed) {
            setParsed(null)
            setSelectedEntryId(null)
            setSelectedTargetId(null)
            setSelectedTags([])
            setChecklistDraft([])
            setThesisDraft('')
            return
        }

        const timer = window.setTimeout(() => {
            const localResult = parseTradePlanLocal(rawText, activeChecklistLabels, locale)
            hydratePreviewState(localResult)
        }, 150)

        return () => window.clearTimeout(timer)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rawText, isOpen, activeLabelsKey, locale])

    // Perbarui isi draft tesis saat user mengubah toggle Ringkasan vs Teks Mentah Penuh
    useEffect(() => {
        if (!parsed) return
        setThesisDraft(formatThesisDraft(parsed, includeRawThesis))
    }, [includeRawThesis, parsed])

    const canPickEntry = !isExchangeSynced && currentEntryPrice === null

    const selectedEntryPrice = useMemo(() => {
        if (!parsed || !canPickEntry) return null
        return parsed.entries.find((e) => e.id === selectedEntryId)?.price ?? null
    }, [parsed, canPickEntry, selectedEntryId])

    const selectedTargetPrice = useMemo(() => {
        if (!parsed) return null
        return parsed.targets.find((t) => t.id === selectedTargetId)?.price ?? null
    }, [parsed, selectedTargetId])

    // Selaras dengan TradeEditor: arah hanya boleh berubah dari plan pada trade manual baru.
    const effectiveDirection: TradeDirection =
        !isExchangeSynced && isNewTrade
            ? (parsed?.direction ?? currentDirection)
            : currentDirection

    const effectiveEntryPrice: number | null =
        currentEntryPrice !== null ? currentEntryPrice : selectedEntryPrice

    const plannedRrForTarget = (targetPrice: number | null): number | null => {
        if (effectiveEntryPrice === null || !parsed || parsed.stopLoss === null || targetPrice === null) {
            return null
        }
        return computePlannedRR(effectiveDirection, effectiveEntryPrice, parsed.stopLoss, targetPrice)
    }

    const activePlannedRr = plannedRrForTarget(selectedTargetPrice)

    const estimatedRiskAmount = useMemo(() => {
        if (
            effectiveEntryPrice === null ||
            currentSize === null ||
            !parsed ||
            parsed.stopLoss === null
        ) {
            return null
        }
        return Math.abs(effectiveEntryPrice - parsed.stopLoss) * currentSize
    }, [effectiveEntryPrice, currentSize, parsed])

    const hasDirectionMismatch = Boolean(
        isExchangeSynced && parsed?.direction && parsed.direction !== currentDirection
    )

    if (!isOpen) return null

    const handlePasteFromClipboard = async () => {
        setError(null)
        try {
            if (!navigator.clipboard?.readText) {
                setError(t('tradeEditor.importPlan.clipboardError'))
                return
            }
            const text = await navigator.clipboard.readText()
            if (text) {
                setRawText(text)
            }
        } catch {
            setError(t('tradeEditor.importPlan.clipboardError'))
            textareaRef.current?.focus()
        }
    }

    const handleParseWithAi = async () => {
        const trimmed = rawText.trim()
        if (!trimmed || !aiConfigured || aiLoading) return
        setAiLoading(true)
        setError(null)
        try {
            const res = await window.api.parseTradePlanWithAi({
                rawText: trimmed,
                checklistLabels: activeChecklistLabels,
            })
            if (!res.ok || !res.data) {
                setError(res.error ?? t('tradeEditor.importPlan.aiParseError'))
                return
            }
            hydratePreviewState(mapAiResultToParsed(res.data, rawText))
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setAiLoading(false)
        }
    }

    const toggleTag = (tag: string) => {
        setSelectedTags((prev) =>
            prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
        )
    }

    const handleApply = () => {
        if (!parsed) return
        onApply({
            symbol: parsed.symbol,
            direction: parsed.direction,
            selectedEntryPrice,
            stopLoss: parsed.stopLoss,
            selectedTargetPrice,
            setupTag: parsed.setupTag,
            thesisText: thesisDraft.trim(),
            selectedTags,
            checklistChecks: checklistDraft.map((item) => ({
                label: item.label,
                checked: item.checked,
            })),
            journalMergeMode: hasExistingJournal ? journalMergeMode : 'replace',
        })
        onClose()
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-trade-plan-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !aiLoading) onClose()
            }}
        >
            <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2
                                id="import-trade-plan-title"
                                className="text-sm font-semibold text-foreground sm:text-base"
                            >
                                {t('tradeEditor.importPlan.title')}
                            </h2>
                            {parsed && (
                                <Badge tone={parsed.engine === 'ai' ? 'default' : 'muted'}>
                                    {parsed.engine === 'ai'
                                        ? t('tradeEditor.importPlan.engineAi')
                                        : t('tradeEditor.importPlan.engineLocal')}
                                </Badge>
                            )}
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                            {t('tradeEditor.importPlan.subtitle')}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={aiLoading}
                        aria-label={t('common.close')}
                        className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed sm:min-h-9 sm:min-w-9"
                    >
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
                    {/* Input Area */}
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                                htmlFor="import-plan-textarea"
                                className="text-xs font-medium text-foreground"
                            >
                                {t('tradeEditor.importPlan.inputLabel')}
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="min-h-11 sm:min-h-9"
                                    onClick={() => void handlePasteFromClipboard()}
                                    disabled={aiLoading}
                                >
                                    {t('tradeEditor.importPlan.pasteClipboard')}
                                </Button>
                                {rawText.length > 0 && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="min-h-11 sm:min-h-9"
                                        onClick={() => {
                                            setRawText('')
                                            setError(null)
                                        }}
                                        disabled={aiLoading}
                                    >
                                        {t('tradeEditor.importPlan.clear')}
                                    </Button>
                                )}
                            </div>
                        </div>

                        <textarea
                            ref={textareaRef}
                            id="import-plan-textarea"
                            value={rawText}
                            onChange={(e) => setRawText(e.target.value)}
                            placeholder={t('tradeEditor.importPlan.inputPlaceholder')}
                            className={textareaClass('min-h-32 font-mono text-xs leading-relaxed')}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11px] text-muted-foreground">
                                {aiConfigured
                                    ? t('tradeEditor.importPlan.aiPrivacyHint')
                                    : t('tradeEditor.importPlan.aiNotConfigured')}
                            </p>
                            <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="min-h-11 sm:min-h-9"
                                onClick={() => void handleParseWithAi()}
                                disabled={!aiConfigured || !rawText.trim() || aiLoading}
                            >
                                {aiLoading
                                    ? t('tradeEditor.importPlan.parsingAi')
                                    : t('tradeEditor.importPlan.parseWithAi')}
                            </Button>
                        </div>
                    </div>

                    {error && <ErrorNote message={error} />}

                    {/* Banner Perlindungan Exchange Sync */}
                    {isExchangeSynced && (
                        <div className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-foreground">
                            {t('tradeEditor.importPlan.exchangeProtected')}
                        </div>
                    )}

                    {/* Banner Peringatan Mismatch Arah */}
                    {hasDirectionMismatch && parsed?.direction && (
                        <div
                            role="alert"
                            className="rounded-xl border border-loss/50 bg-loss/10 px-3.5 py-2.5 text-xs font-medium text-loss"
                        >
                            {t('tradeEditor.importPlan.directionMismatch', {
                                planDir: parsed.direction.toUpperCase(),
                                actualDir: currentDirection.toUpperCase(),
                            })}
                        </div>
                    )}

                    {/* Preview */}
                    {!parsed ? (
                        <div className="rounded-xl bg-muted/35 px-4 py-6 text-center text-xs text-muted-foreground">
                            {t('tradeEditor.importPlan.emptyPreview')}
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {/* Ringkasan Parameter Inti */}
                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                <div className="rounded-xl bg-muted/40 px-3 py-2">
                                    <div className="text-[11px] text-muted-foreground">
                                        {t('tradeEditor.importPlan.symbolLabel')}
                                    </div>
                                    <div className="mt-0.5 truncate text-xs font-semibold text-foreground">
                                        {parsed.symbol ?? t('tradeEditor.importPlan.notFound')}
                                    </div>
                                </div>
                                <div className="rounded-xl bg-muted/40 px-3 py-2">
                                    <div className="text-[11px] text-muted-foreground">
                                        {t('tradeEditor.importPlan.directionLabel')}
                                    </div>
                                    <div
                                        className={cn(
                                            'mt-0.5 text-xs font-semibold uppercase',
                                            parsed.direction === 'long'
                                                ? 'text-profit'
                                                : parsed.direction === 'short'
                                                  ? 'text-loss'
                                                  : 'text-muted-foreground'
                                        )}
                                    >
                                        {parsed.direction ?? t('tradeEditor.importPlan.notFound')}
                                    </div>
                                </div>
                                <div className="rounded-xl bg-muted/40 px-3 py-2">
                                    <div className="text-[11px] text-muted-foreground">
                                        {t('tradeEditor.importPlan.stopLossLabel')}
                                    </div>
                                    <div className="mt-0.5 font-mono text-xs font-semibold tabular text-foreground">
                                        {parsed.stopLoss !== null
                                            ? formatPrice(parsed.stopLoss)
                                            : t('tradeEditor.importPlan.notFound')}
                                    </div>
                                </div>
                                <div className="rounded-xl bg-muted/40 px-3 py-2">
                                    <div className="text-[11px] text-muted-foreground">
                                        {t('tradeEditor.importPlan.plannedRrLabel')}
                                    </div>
                                    <div className="mt-0.5 font-mono text-xs font-semibold tabular text-foreground">
                                        {activePlannedRr !== null
                                            ? `1:${activePlannedRr.toFixed(2)}`
                                            : 'n/a'}
                                    </div>
                                </div>
                            </div>

                            {/* Estimasi Risiko (patuh Hide USD) */}
                            {estimatedRiskAmount !== null && (
                                <div className="flex items-center justify-between rounded-xl bg-muted/35 px-3.5 py-2 text-xs">
                                    <span className="text-muted-foreground">
                                        {t('tradeEditor.importPlan.riskEstimateLabel')}
                                    </span>
                                    <span className="font-mono font-semibold tabular text-foreground">
                                        {hidePnl
                                            ? `•••• (${t('tradeEditor.importPlan.maskedHint')})`
                                            : formatPrice(estimatedRiskAmount)}
                                    </span>
                                </div>
                            )}

                            {/* Setup / Status / Confidence */}
                            {(parsed.setupTag || parsed.statusSetup || parsed.confidenceLevel) && (
                                <div className="flex flex-wrap gap-2 text-xs">
                                    {parsed.setupTag && (
                                        <span className="rounded-lg bg-muted/50 px-2.5 py-1 text-foreground">
                                            <span className="text-muted-foreground">
                                                {t('tradeEditor.importPlan.setupLabel')}:{' '}
                                            </span>
                                            <span className="font-medium">{parsed.setupTag}</span>
                                        </span>
                                    )}
                                    {parsed.statusSetup && (
                                        <span className="rounded-lg bg-muted/50 px-2.5 py-1 text-foreground">
                                            <span className="text-muted-foreground">
                                                {t('tradeEditor.importPlan.statusLabel')}:{' '}
                                            </span>
                                            <span className="font-medium">{parsed.statusSetup}</span>
                                        </span>
                                    )}
                                    {parsed.confidenceLevel && (
                                        <span className="rounded-lg bg-muted/50 px-2.5 py-1 text-foreground">
                                            <span className="text-muted-foreground">
                                                {t('tradeEditor.importPlan.confidenceLabel')}:{' '}
                                            </span>
                                            <span className="font-medium">
                                                {parsed.confidenceLevel}
                                            </span>
                                        </span>
                                    )}
                                </div>
                            )}

                            {/* Entry Selector (hanya trade manual dengan entryPrice kosong) */}
                            {canPickEntry && parsed.entries.length > 0 && (
                                <div className="space-y-1.5">
                                    <p className="text-xs font-medium text-foreground">
                                        {t('tradeEditor.importPlan.entryPicker')}
                                    </p>
                                    <div className="flex flex-wrap gap-2">
                                        {parsed.entries.map((entry) => {
                                            const active = entry.id === selectedEntryId
                                            return (
                                                <button
                                                    key={entry.id}
                                                    type="button"
                                                    onClick={() => setSelectedEntryId(entry.id)}
                                                    aria-pressed={active}
                                                    className={cn(
                                                        'min-h-11 cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs transition-colors sm:min-h-9',
                                                        active
                                                            ? 'border-primary bg-primary text-primary-foreground'
                                                            : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                                                    )}
                                                >
                                                    <span className="font-semibold">{entry.id}</span>{' '}
                                                    <span className="font-mono tabular">
                                                        {formatPrice(entry.price)}
                                                    </span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Target Selector (default TP2 / fallback TP1) */}
                            {parsed.targets.length > 0 && (
                                <div className="space-y-1.5">
                                    <p className="text-xs font-medium text-foreground">
                                        {t('tradeEditor.importPlan.targetPicker')}
                                    </p>
                                    <div className="flex flex-wrap gap-2">
                                        {parsed.targets.map((target) => {
                                            const active = target.id === selectedTargetId
                                            const rr = plannedRrForTarget(target.price)
                                            return (
                                                <button
                                                    key={target.id}
                                                    type="button"
                                                    onClick={() => setSelectedTargetId(target.id)}
                                                    aria-pressed={active}
                                                    className={cn(
                                                        'min-h-11 cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs transition-colors sm:min-h-9',
                                                        active
                                                            ? 'border-primary bg-primary text-primary-foreground'
                                                            : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                                                    )}
                                                >
                                                    <span className="font-semibold">{target.id}</span>{' '}
                                                    <span className="font-mono tabular">
                                                        {formatPrice(target.price)}
                                                    </span>
                                                    {rr !== null && (
                                                        <span className="ml-1.5 font-mono text-[11px] opacity-90">
                                                            (1:{rr.toFixed(2)})
                                                        </span>
                                                    )}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Warnings */}
                            {parsed.warnings.length > 0 && (
                                <div className="rounded-xl bg-muted/45 px-3.5 py-2.5 text-xs">
                                    <div className="font-medium text-foreground">
                                        {t('tradeEditor.importPlan.warningsTitle')}
                                    </div>
                                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                                        {parsed.warnings.map((w, idx) => (
                                            <li key={`${idx}-${w}`}>{w}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {/* Mode Gabung / Timpa jika jurnal sudah berisi */}
                            {hasExistingJournal && (
                                <div className="space-y-1.5">
                                    <p className="text-xs font-medium text-foreground">
                                        {t('tradeEditor.importPlan.journalModeTitle')}
                                    </p>
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setJournalMergeMode('append')}
                                            aria-pressed={journalMergeMode === 'append'}
                                            className={cn(
                                                'min-h-11 cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9',
                                                journalMergeMode === 'append'
                                                    ? 'border-primary bg-primary text-primary-foreground'
                                                    : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                                            )}
                                        >
                                            {t('tradeEditor.importPlan.modeAppend')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setJournalMergeMode('replace')}
                                            aria-pressed={journalMergeMode === 'replace'}
                                            className={cn(
                                                'min-h-11 cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-9',
                                                journalMergeMode === 'replace'
                                                    ? 'border-primary bg-primary text-primary-foreground'
                                                    : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                                            )}
                                        >
                                            {t('tradeEditor.importPlan.modeReplace')}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Tesis Pre-Trade Preview & Toggle Teks Mentah */}
                            <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label
                                        htmlFor="import-plan-thesis-preview"
                                        className="text-xs font-medium text-foreground"
                                    >
                                        {t('tradeEditor.importPlan.thesisTitle')}
                                        {!includeRawThesis && (
                                            <span className="ml-1.5 font-normal text-muted-foreground">
                                                ({t('tradeEditor.importPlan.thesisStructured')})
                                            </span>
                                        )}
                                    </label>
                                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-muted-foreground sm:min-h-9">
                                        <input
                                            type="checkbox"
                                            checked={includeRawThesis}
                                            onChange={(e) => setIncludeRawThesis(e.target.checked)}
                                            className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                                        />
                                        <span>{t('tradeEditor.importPlan.thesisRaw')}</span>
                                    </label>
                                </div>
                                <textarea
                                    id="import-plan-thesis-preview"
                                    value={thesisDraft}
                                    onChange={(e) => setThesisDraft(e.target.value)}
                                    className={textareaClass('min-h-24 text-xs leading-relaxed')}
                                />
                            </div>

                            {/* Saran Tag */}
                            {parsed.suggestedTags.length > 0 && (
                                <div className="space-y-1.5">
                                    <p className="text-xs font-medium text-foreground">
                                        {t('tradeEditor.importPlan.tagsTitle')}
                                    </p>
                                    <div className="flex flex-wrap gap-2">
                                        {parsed.suggestedTags.map((tag) => {
                                            const active = selectedTags.includes(tag)
                                            return (
                                                <button
                                                    key={tag}
                                                    type="button"
                                                    onClick={() => toggleTag(tag)}
                                                    aria-pressed={active}
                                                    className={cn(
                                                        'min-h-11 cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-9',
                                                        active
                                                            ? 'border-primary bg-primary/15 text-primary'
                                                            : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                                                    )}
                                                >
                                                    #{tag}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Rekomendasi Auto-Check Checklist */}
                            {checklistDraft.length > 0 && (
                                <div className="space-y-2">
                                    <p className="text-xs font-medium text-foreground">
                                        {t('tradeEditor.importPlan.checklistTitle')}
                                    </p>
                                    <div className="divide-y divide-border/60 rounded-xl bg-muted/30">
                                        {checklistDraft.map((item, idx) => (
                                            <label
                                                key={`${item.label}-${idx}`}
                                                className="flex min-h-11 cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={item.checked}
                                                    onChange={(e) => {
                                                        const next = [...checklistDraft]
                                                        next[idx] = {
                                                            ...item,
                                                            checked: e.target.checked,
                                                        }
                                                        setChecklistDraft(next)
                                                    }}
                                                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--primary)]"
                                                />
                                                <div className="min-w-0">
                                                    <div className="font-medium text-foreground">
                                                        {item.label}
                                                    </div>
                                                    <div className="text-[11px] text-muted-foreground">
                                                        {item.reason}
                                                    </div>
                                                </div>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
                    <Button
                        type="button"
                        variant="ghost"
                        className="min-h-11 sm:min-h-9"
                        onClick={onClose}
                        disabled={aiLoading}
                    >
                        {t('tradeEditor.importPlan.cancel')}
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        className="min-h-11 sm:min-h-9"
                        onClick={handleApply}
                        disabled={!parsed || aiLoading}
                    >
                        {t('tradeEditor.importPlan.apply')}
                    </Button>
                </div>
            </div>
        </div>
    )
}
