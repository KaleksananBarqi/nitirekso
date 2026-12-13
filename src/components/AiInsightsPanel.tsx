import { useEffect, useMemo, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import type {
    AiAnalysisFocus,
    AiConfigStatus,
    JournalAnalysisResult,
    TradeFilterPayload
} from '@shared/ipc-contract'
import { useI18n } from '../lib/i18n'
import { maskUsdText } from '../lib/privacy'
import { cn } from '../lib/utils'
import { Badge, Button, ErrorNote, TextInput } from './ui'

/**
 * Panel AI Insights (fitur 6) yang terhubung penuh ke Filter Global Analytics,
 * mode fokus analisa, persistensi hasil terakhir, mode privasi Hide USD,
 * serta konversi langsung menjadi Dokumen Evaluasi Berkala.
 */

const AI_CACHE_STORAGE_KEY = 'nitirekso_ai_last_insight_v1'

interface CachedAiInsight {
    result: JournalAnalysisResult
    generatedAt: number
    scopeLabel: string
    focus: AiAnalysisFocus
    tradeCount: number
}

function loadCachedInsight(): CachedAiInsight | null {
    if (typeof window === 'undefined' || !window.localStorage) return null
    try {
        const raw = window.localStorage.getItem(AI_CACHE_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw) as CachedAiInsight
        if (parsed && parsed.result && typeof parsed.result.summary === 'string') {
            return parsed
        }
        return null
    } catch {
        return null
    }
}

function saveCachedInsight(item: CachedAiInsight): void {
    if (typeof window === 'undefined' || !window.localStorage) return
    try {
        window.localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(item))
    } catch {
        // Abaikan kuota storage penuh
    }
}

interface MdLabels {
    title: string
    focus: string
    metrics: string
    weaknesses: string
    suggestions: string
}

function formatInsightAsMarkdown(
    insight: JournalAnalysisResult,
    focusLabel: string,
    labels: MdLabels
): string {
    const lines: string[] = [
        `## ${labels.title}`,
        `${labels.focus}: **${focusLabel}**`,
        '',
        insight.summary
    ]

    if (insight.metrics && insight.metrics.length > 0) {
        lines.push('', `### ${labels.metrics}`)
        for (const m of insight.metrics) {
            lines.push(`- **${m.label}**: ${m.value}`)
        }
    }

    if (insight.weaknesses.length > 0) {
        lines.push('', `### ${labels.weaknesses}`)
        for (const w of insight.weaknesses) {
            lines.push(`- ${w}`)
        }
    }

    if (insight.suggestions.length > 0) {
        lines.push('', `### ${labels.suggestions}`)
        for (const s of insight.suggestions) {
            lines.push(`- [ ] ${s}`)
        }
    }

    return lines.join('\n')
}

interface AiInsightsPanelProps {
    trades: TradeDetail[]
    filter?: TradeFilterPayload
    periodLabel?: string
    hidePnl?: boolean
    onOpenSettings?: () => void
    onCreateReviewFromAi?: (markdown: string, title: string) => void | Promise<void>
}

export function AiInsightsPanel({
    trades,
    filter,
    periodLabel,
    hidePnl = false,
    onOpenSettings,
    onCreateReviewFromAi
}: AiInsightsPanelProps): React.JSX.Element | null {
    const { t } = useI18n()
    const resolvedPeriodLabel = periodLabel ?? t('ai.panel.allPeriods')
    const [config, setConfig] = useState<AiConfigStatus | null>(null)
    const [focus, setFocus] = useState<AiAnalysisFocus>('comprehensive')
    const [customPrompt, setCustomPrompt] = useState('')
    const [analyzing, setAnalyzing] = useState(false)
    const [cached, setCached] = useState<CachedAiInsight | null>(() => loadCachedInsight())
    const [error, setError] = useState<string | null>(null)
    const [copiedMd, setCopiedMd] = useState(false)

    useEffect(() => {
        if (!window.api?.getAiConfig) return
        let mounted = true
        void window.api
            .getAiConfig()
            .then((s) => {
                if (mounted) setConfig(s)
            })
            .catch(() => {
                // Abaikan saat test SSR tanpa IPC
            })
        return () => {
            mounted = false
        }
    }, [])

    const focusOptions: ReadonlyArray<{ id: AiAnalysisFocus; label: string }> = [
        { id: 'comprehensive', label: t('ai.focus.comprehensive') },
        { id: 'psychology', label: t('ai.focus.psychology') },
        { id: 'risk_setup', label: t('ai.focus.riskSetup') }
    ]

    const scopeLabel = `${trades.length} trade · ${resolvedPeriodLabel}`

    const displayedResult = useMemo(() => {
        if (!cached) return null
        if (!hidePnl) return cached.result
        return {
            summary: maskUsdText(cached.result.summary),
            weaknesses: cached.result.weaknesses.map((w) => maskUsdText(w)),
            suggestions: cached.result.suggestions.map((s) => maskUsdText(s)),
            metrics: cached.result.metrics?.map((m) => ({
                label: m.label,
                value: maskUsdText(m.value)
            }))
        }
    }, [cached, hidePnl])

    async function handleAnalyze(): Promise<void> {
        setAnalyzing(true)
        setError(null)
        try {
            const res = await window.api.analyzeJournal(filter ?? {}, {
                focus,
                customPrompt: customPrompt.trim() || undefined,
                hideUsd: hidePnl
            })
            if (!res.ok || !res.data) {
                setError(res.error ?? t('ai.error.analyzeFailed'))
                return
            }
            const nextCached: CachedAiInsight = {
                result: res.data,
                generatedAt: Date.now(),
                scopeLabel,
                focus,
                tradeCount: trades.length
            }
            setCached(nextCached)
            saveCachedInsight(nextCached)
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setAnalyzing(false)
        }
    }

    const buildMdLabels = (scope: string): MdLabels => ({
        title: t('ai.panel.mdTitle', { scope }),
        focus: t('ai.panel.mdFocus'),
        metrics: t('ai.panel.mdMetrics'),
        weaknesses: t('ai.panel.mdWeaknesses'),
        suggestions: t('ai.panel.mdSuggestions')
    })

    const handleCopyMarkdown = async (): Promise<void> => {
        if (!displayedResult || !cached) return
        const focusLabel =
            focusOptions.find((f) => f.id === cached.focus)?.label ?? t('ai.focus.comprehensive')
        const md = formatInsightAsMarkdown(
            displayedResult,
            focusLabel,
            buildMdLabels(cached.scopeLabel)
        )
        try {
            await navigator.clipboard.writeText(md)
            setCopiedMd(true)
            setTimeout(() => setCopiedMd(false), 2200)
        } catch {
            // Abaikan error clipboard
        }
    }

    const handleConvertToReview = async (): Promise<void> => {
        if (!displayedResult || !cached || !onCreateReviewFromAi) return
        const focusLabel =
            focusOptions.find((f) => f.id === cached.focus)?.label ?? t('ai.focus.comprehensive')
        const md = formatInsightAsMarkdown(
            displayedResult,
            focusLabel,
            buildMdLabels(cached.scopeLabel)
        )
        const title = t('ai.panel.reviewTitle', { period: resolvedPeriodLabel })
        await onCreateReviewFromAi(md, title)
    }

    if (trades.length === 0) return null

    const isConfigured = config?.configured ?? true

    return (
        <section className="mt-4 rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-foreground">{t('ai.panel.title')}</h2>
                        <Badge tone="muted">{scopeLabel}</Badge>
                        {isConfigured && config?.model && (
                            <Badge tone="profit">{config.model}</Badge>
                        )}
                        {hidePnl && <Badge tone="warning">{t('ai.panel.privacyActive')}</Badge>}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {t('ai.panel.subtitle')}
                    </p>
                </div>

                {!isConfigured ? (
                    <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11 sm:min-h-9"
                        onClick={onOpenSettings}
                    >
                        {t('ai.panel.openSettings')}
                    </Button>
                ) : (
                    <div className="flex flex-wrap items-center gap-2">
                        {onOpenSettings && (
                            <Button
                                size="sm"
                                variant="ghost"
                                className="min-h-11 sm:min-h-9"
                                onClick={onOpenSettings}
                            >
                                {t('ai.panel.openSettings')}
                            </Button>
                        )}
                        <Button
                            size="sm"
                            variant="primary"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void handleAnalyze()}
                            disabled={analyzing}
                        >
                            {analyzing
                                ? t('ai.panel.analyzing')
                                : cached
                                  ? t('ai.panel.reanalyze')
                                  : t('ai.panel.analyze')}
                        </Button>
                    </div>
                )}
            </div>

            <div className="flex flex-col gap-3.5 p-4">
                {!isConfigured && (
                    <div className="rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                        {t('ai.panel.notConfigured')}
                    </div>
                )}

                {isConfigured && (
                    <div className="flex flex-col gap-2.5 rounded-lg border border-border/50 bg-muted/25 p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-[11px] font-semibold text-muted-foreground">
                                {t('ai.panel.focusLabel')}:
                            </span>
                            {focusOptions.map((opt) => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setFocus(opt.id)}
                                    className={cn(
                                        'min-h-11 sm:min-h-0 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                                        focus === opt.id
                                            ? 'bg-primary text-primary-foreground font-semibold'
                                            : 'bg-background/80 text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50'
                                    )}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <TextInput
                            value={customPrompt}
                            onChange={(e) => setCustomPrompt(e.target.value)}
                            placeholder={t('ai.panel.customPromptPlaceholder')}
                            className="h-9 text-xs"
                        />
                    </div>
                )}

                {error && <ErrorNote message={error} />}

                {displayedResult && cached && (
                    <div className="flex flex-col gap-4 rounded-xl border border-border/50 bg-background/50 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/45 pb-2.5">
                            <span className="text-[11px] text-muted-foreground">
                                {t('ai.panel.cachedMeta', {
                                    scope: cached.scopeLabel,
                                    time: new Date(cached.generatedAt).toLocaleString(undefined, {
                                        day: '2-digit',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit'
                                    })
                                })}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="min-h-11 sm:min-h-8 text-xs"
                                    onClick={() => void handleCopyMarkdown()}
                                >
                                    {copiedMd ? t('ai.panel.copiedMd') : t('ai.panel.copyMd')}
                                </Button>
                                {onCreateReviewFromAi && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="min-h-11 sm:min-h-8 text-xs"
                                        onClick={() => void handleConvertToReview()}
                                    >
                                        {t('ai.panel.saveAsReview')}
                                    </Button>
                                )}
                            </div>
                        </div>

                        <div>
                            <h3 className="text-xs font-semibold text-muted-foreground">
                                {t('ai.panel.summary')}
                            </h3>
                            <p className="mt-1 text-sm leading-relaxed text-foreground">
                                {displayedResult.summary}
                            </p>
                        </div>

                        {displayedResult.metrics && displayedResult.metrics.length > 0 && (
                            <div className="flex flex-wrap gap-2.5">
                                {displayedResult.metrics.map((metric, i) => (
                                    <div
                                        key={i}
                                        className="rounded-lg border border-border bg-card px-3 py-2"
                                    >
                                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                            {metric.label}
                                        </p>
                                        <p className="tabular text-sm font-semibold">{metric.value}</p>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div>
                            <h3 className="text-xs font-semibold text-muted-foreground">
                                {t('ai.panel.weaknesses')}
                            </h3>
                            <ul className="mt-1.5 flex flex-col gap-1.5">
                                {displayedResult.weaknesses.map((weakness, i) => (
                                    <li key={i} className="flex items-start gap-2 text-sm">
                                        <span
                                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-loss"
                                            aria-hidden="true"
                                        />
                                        <span>{weakness}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        <div>
                            <h3 className="text-xs font-semibold text-muted-foreground">
                                {t('ai.panel.suggestions')}
                            </h3>
                            <ul className="mt-1.5 flex flex-col gap-1.5">
                                {displayedResult.suggestions.map((suggestion, i) => (
                                    <li key={i} className="flex items-start gap-2 text-sm">
                                        <span className="font-semibold text-profit" aria-hidden="true">
                                            -&gt;
                                        </span>
                                        <span>{suggestion}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                )}

                {!displayedResult && !error && !analyzing && isConfigured && (
                    <p className="text-[11px] text-muted-foreground">
                        {t('ai.panel.readyHint')}
                    </p>
                )}
            </div>
        </section>
    )
}
