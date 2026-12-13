import { useEffect, useMemo, useState } from 'react'
import type { ExchangeId, TradeDetail } from '@shared/domain'
import type { ExportJournalOptions, TradeFilterPayload } from '@shared/ipc-contract'
import {
    buildPeriodFileLabel,
    filterTradesForExport,
    getPeriodPresetRange,
    localDateRangeToUtcMs,
    type ExportPeriodPresetId
} from '../lib/datePeriods'
import { useI18n } from '../lib/i18n'
import { cn } from '../lib/utils'
import { Button, ErrorNote, Modal, ToggleSwitch } from './ui'

export type ExportFormat = 'csv' | 'json' | 'pdf'

interface ExportTradesModalProps {
    isOpen: boolean
    onClose: () => void
    trades: TradeDetail[]
    initialFormat?: ExportFormat
    initialFrom?: string
    initialTo?: string
    initialSymbol?: string
    initialExchange?: string
    initialSetupTag?: string
    onExported?: (savedPath: string) => void
}

const FORMAT_OPTIONS: ReadonlyArray<{ id: ExportFormat; label: string; hintKey: 'export.fmt.csv' | 'export.fmt.json' | 'export.fmt.pdf' }> = [
    { id: 'csv', label: 'CSV', hintKey: 'export.fmt.csv' },
    { id: 'json', label: 'JSON', hintKey: 'export.fmt.json' },
    { id: 'pdf', label: 'PDF / HTML', hintKey: 'export.fmt.pdf' }
]

const PRESET_OPTIONS: ReadonlyArray<{ id: Exclude<ExportPeriodPresetId, 'custom'>; labelKey: 'export.preset.thisWeek' | 'export.preset.lastWeek' | 'export.preset.last7Days' | 'export.preset.thisMonth' | 'export.preset.lastMonth' | 'export.preset.all' }> = [
    { id: 'thisWeek', labelKey: 'export.preset.thisWeek' },
    { id: 'lastWeek', labelKey: 'export.preset.lastWeek' },
    { id: 'last7Days', labelKey: 'export.preset.last7Days' },
    { id: 'thisMonth', labelKey: 'export.preset.thisMonth' },
    { id: 'lastMonth', labelKey: 'export.preset.lastMonth' },
    { id: 'all', labelKey: 'export.preset.all' }
]

export function ExportTradesModal({
    isOpen,
    onClose,
    trades,
    initialFormat = 'csv',
    initialFrom,
    initialTo,
    initialSymbol = '',
    initialExchange = '',
    initialSetupTag = '',
    onExported
}: ExportTradesModalProps): React.JSX.Element | null {
    const { t } = useI18n()
    const [format, setFormat] = useState<ExportFormat>(initialFormat)
    const [fromDate, setFromDate] = useState<string>('')
    const [toDate, setToDate] = useState<string>('')
    const [hideUsd, setHideUsd] = useState<boolean>(false)
    const [exporting, setExporting] = useState<boolean>(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (!isOpen) return
        setFormat(initialFormat)
        if (initialFrom !== undefined || initialTo !== undefined) {
            setFromDate(initialFrom ?? '')
            setToDate(initialTo ?? '')
        } else {
            const weekly = getPeriodPresetRange('thisWeek')
            setFromDate(weekly.from)
            setToDate(weekly.to)
        }
        setHideUsd(false)
        setError(null)
    }, [isOpen, initialFormat, initialFrom, initialTo])

    const effectiveFilter = useMemo<TradeFilterPayload>(() => {
        const rangeMs = localDateRangeToUtcMs(fromDate || undefined, toDate || undefined)
        return {
            ...rangeMs,
            symbol: initialSymbol || undefined,
            exchange: (initialExchange || undefined) as ExchangeId | undefined,
            setupTag: initialSetupTag || undefined
        }
    }, [fromDate, toDate, initialSymbol, initialExchange, initialSetupTag])

    const matchingCount = useMemo(
        () => filterTradesForExport(trades, effectiveFilter).length,
        [trades, effectiveFilter]
    )

    const fileLabel = useMemo(
        () => buildPeriodFileLabel(fromDate, toDate, 'all'),
        [fromDate, toDate]
    )

    const ext = format === 'pdf' ? 'html' : format
    const previewFileName = `nitirekso-trades-${fileLabel}.${ext}`

    if (!isOpen) return null

    const handleExport = async (): Promise<void> => {
        if (fromDate && toDate && fromDate > toDate) {
            setError(t('export.error.invalidRange'))
            return
        }
        setExporting(true)
        setError(null)
        try {
            const options: ExportJournalOptions = {
                hideUsd,
                fileLabel
            }
            const res = await window.api.exportJournal(format, effectiveFilter, options)
            if (!res.ok) {
                setError(res.error ?? t('export.error.failed'))
                return
            }
            if (res.data) {
                onExported?.(res.data)
            }
            onClose()
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setExporting(false)
        }
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={t('export.title')}
            description={t('export.subtitle')}
            size="md"
            footer={
                <>
                    <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onClose} disabled={exporting}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => void handleExport()}
                        disabled={exporting || matchingCount === 0}
                    >
                        {exporting ? t('export.exporting') : t('export.submit', { format: format.toUpperCase() })}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                {error && <ErrorNote message={error} />}

                {/* Format Ekspor */}
                <div>
                    <p className="mb-1.5 text-xs font-semibold text-foreground">{t('export.formatLabel')}</p>
                    <div className="grid grid-cols-3 gap-2">
                        {FORMAT_OPTIONS.map((opt) => {
                            const active = format === opt.id
                            return (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setFormat(opt.id)}
                                    className={cn(
                                        'flex min-h-11 flex-col items-start justify-center rounded-lg border px-3 py-2 text-left transition-colors',
                                        active
                                            ? 'border-primary bg-primary/10 text-foreground'
                                            : 'border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                                    )}
                                >
                                    <span className="text-xs font-bold">{opt.label}</span>
                                    <span className="text-[10px] text-muted-foreground leading-tight mt-0.5">
                                        {t(opt.hintKey)}
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* Preset Periode */}
                <div>
                    <p className="mb-1.5 text-xs font-semibold text-foreground">{t('export.periodLabel')}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {PRESET_OPTIONS.map((preset) => {
                            const range = getPeriodPresetRange(preset.id)
                            const isMatch = fromDate === range.from && toDate === range.to
                            return (
                                <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => {
                                        setFromDate(range.from)
                                        setToDate(range.to)
                                        setError(null)
                                    }}
                                    className={cn(
                                        'min-h-11 sm:min-h-8 rounded-lg px-3 text-xs font-medium transition-colors',
                                        isMatch
                                            ? 'bg-primary text-primary-foreground font-semibold'
                                            : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                >
                                    {t(preset.labelKey)}
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* Rentang Tanggal Kustom */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-muted-foreground">
                            {t('export.fromDate')}
                        </span>
                        <input
                            type="date"
                            value={fromDate}
                            onChange={(e) => setFromDate(e.target.value)}
                            className="h-11 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs text-foreground"
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-muted-foreground">
                            {t('export.toDate')}
                        </span>
                        <input
                            type="date"
                            value={toDate}
                            onChange={(e) => setToDate(e.target.value)}
                            className="h-11 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs text-foreground"
                        />
                    </label>
                </div>

                {(initialSymbol || initialExchange || initialSetupTag) && (
                    <div className="rounded-lg border border-border/60 bg-muted/35 px-3 py-2 text-[11px] text-muted-foreground">
                        {t('export.activeFilterNote')}:{' '}
                        {[initialSymbol, initialExchange?.toUpperCase(), initialSetupTag].filter(Boolean).join(' · ')}
                    </div>
                )}

                {/* Opsi Mode Privasi Hide USD */}
                {format !== 'json' && (
                    <ToggleSwitch
                        checked={hideUsd}
                        onChange={setHideUsd}
                        label={t('export.hideUsdLabel')}
                        description={t('export.hideUsdDesc')}
                    />
                )}

                {/* Preview Jumlah Trade & Nama Berkas */}
                <div className="rounded-lg border border-border/60 bg-muted/30 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{t('export.matchCountLabel')}</span>
                        <span className={cn('tabular font-semibold', matchingCount > 0 ? 'text-foreground' : 'text-loss')}>
                            {t('export.matchCountValue', { count: matchingCount })}
                        </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>{t('export.filenamePreview')}</span>
                        <span className="truncate font-mono text-foreground">{previewFileName}</span>
                    </div>
                </div>
            </div>
        </Modal>
    )
}
