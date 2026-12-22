import { useEffect, useMemo, useRef, useState } from 'react'
import {
    computePlannedRR,
    computeRMultiple,
    computeSlDistanceInfo,
    computeTpDistanceInfo,
    DEFAULT_EMOTION_TAGS,
    normalizeTagName,
    parseTags,
    type ExchangeId,
    type ExecutionGrade,
    type MarginMode,
    type TradeDetail,
    type TradeDirection
} from '@shared/domain'
import type { TradeSavePayload, TradeMeta } from '@shared/ipc-contract'
import { Button, Card, CardHeader, ErrorNote, Field, NumberInput, Select, TextArea, TextInput } from '../components/ui'
import { CopyJournalModal } from '../components/CopyJournalModal'
import {
    ImportTradePlanModal,
    type ImportTradePlanApplyPayload
} from '../components/ImportTradePlanModal'
import { useI18n } from '../lib/i18n'
import { fromDateTimeLocalInput, formatR, toDateTimeLocalInput } from '../lib/format'
import { cn } from '../lib/utils'

/**
 * Form trade + jurnal.
 *
 * Satu formulir untuk membuat dan mengedit, karena field-nya identik.
 *
 * PRINSIP PEMISAHAN (brief §5.3 & §12):
 * Field jurnal (setup, thesis, review, emosi, grade, tags, screenshot) disimpan
 * di tabel yang BERBEDA dari field P&L. Form ini menyatukan tampilannya untuk
 * kenyamanan user, tapi tidak pernah menggabungkan keduanya menjadi satu nilai/skor.
 *
 * PRINSIP R-MULTIPLE (brief §5.2):
 * Kalau stop loss tidak diisi, R ditampilkan sebagai "—" dan tombol simpan tetap
 * aktif. R bukan field wajib, dan tidak diestimasi dari data yang tidak ada.
 *
 * FITUR 2 — RR RENCANA (plans/05-FEATURES-PLAN.md):
 * RR rencana dihitung otomatis dari entry/SL/TP via `computePlannedRR()`.
 * Tampilkan terpisah dari R-Multiple realisasi — keduanya punya arti berbeda:
 * RR rencana = rasio risk:reward saat trade direncanakan.
 * R-Multiple realisasi = hasil aktual relatif terhadap risiko yang diambil.
 */

interface FormState {
    exchange: ExchangeId
    symbol: string
    direction: TradeDirection
    entryPrice: number | null
    exitPrice: number | null
    entryTime: string
    exitTime: string
    size: number | null
    leverage: number | null
    marginMode: MarginMode | null
    realizedPnl: number | null
    feeOpen: number | null
    feeClose: number | null
    fundingFee: number | null

    setupTag: string
    preTradeThesis: string
    postTradeReview: string
    emotionTag: string
    executionGrade: ExecutionGrade | null
    checklist: { label: string; checked: boolean }[]

    plannedStop: number | null
    plannedTarget: number | null
    riskAmount: number | null

    /** Input teks multi-tag (dipisah spasi/koma). */
    tagsInput: string

    /** Path screenshot relatif (dari main process). */
    screenshotPath: string | null
    /** Preview data URL (dari getScreenshot). */
    screenshotPreview: string | null
}

function emptyForm(now: number, checklistTemplate: string[]): FormState {
    return {
        // Default `manual`: trade yang diinput tangan memang bukan dari exchange,
        // dan tidak boleh dipaksa mengaku berasal dari exchange tertentu.
        exchange: 'manual',
        symbol: '',
        direction: 'long',
        entryPrice: null,
        exitPrice: null,
        entryTime: toDateTimeLocalInput(now),
        exitTime: toDateTimeLocalInput(now),
        size: null,
        leverage: null,
        marginMode: null,
        realizedPnl: null,
        feeOpen: 0,
        feeClose: 0,
        fundingFee: 0,

        setupTag: '',
        preTradeThesis: '',
        postTradeReview: '',
        emotionTag: '',
        executionGrade: null,
        checklist: checklistTemplate.map((label) => ({ label, checked: false })),

        plannedStop: null,
        plannedTarget: null,
        riskAmount: null,

        tagsInput: '',
        screenshotPath: null,
        screenshotPreview: null
    }
}

function toFormState(detail: TradeDetail, checklistTemplate: string[]): FormState {
    const { trade, journal, plannedRisk, checklist, tags } = detail
    // Untuk trade Exchange Sync yang belum pernah dijurnal (journal === null & checklist kosong),
    // muat template checklist aktif. Trade yang sudah pernah dijurnal mempertahankan checklist
    // tersimpan apa adanya (termasuk bila sengaja dikosongkan).
    const initialChecklist =
        checklist.length === 0 && journal === null
            ? checklistTemplate.map((label) => ({ label, checked: false }))
            : checklist.map((item) => ({ label: item.label, checked: item.checked }))

    return {
        exchange: trade.exchange,
        symbol: trade.symbol,
        direction: trade.direction,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice,
        entryTime: toDateTimeLocalInput(trade.entryTime),
        exitTime: toDateTimeLocalInput(trade.exitTime),
        size: trade.size,
        leverage: trade.leverage,
        marginMode: trade.marginMode,
        realizedPnl: trade.realizedPnl,
        feeOpen: trade.feeOpen,
        feeClose: trade.feeClose,
        fundingFee: trade.fundingFee,

        setupTag: journal?.setupTag ?? '',
        preTradeThesis: journal?.preTradeThesis ?? '',
        postTradeReview: journal?.postTradeReview ?? '',
        emotionTag: journal?.emotionTag ?? '',
        executionGrade: journal?.executionGrade ?? null,
        checklist: initialChecklist,

        plannedStop: plannedRisk?.plannedStop ?? null,
        plannedTarget: plannedRisk?.plannedTarget ?? null,
        riskAmount: plannedRisk?.riskAmount ?? null,

        // Tampilkan tag yang sudah ada sebagai string dipisah spasi.
        tagsInput: tags.map((t) => t.name).join(' '),
        screenshotPath: journal?.screenshotPath ?? null,
        screenshotPreview: null
    }
}

interface TradeEditorProps {
    /** Trade yang diedit. `null` = mode buat baru. */
    detail: TradeDetail | null
    trades?: TradeDetail[]
    meta: TradeMeta | null
    hidePnl?: boolean
    onSaved: () => Promise<void> | void
    onDataChanged?: () => Promise<void> | void
    onCancel: () => void
}

function MaskedFieldBox({ onReveal }: { onReveal: () => void }): React.JSX.Element {
    return (
        <button
            type="button"
            onClick={onReveal}
            title="Klik untuk menampilkan dan mengedit nominal"
            className="flex h-9 w-full items-center justify-between rounded-md border border-border bg-muted/40 px-3 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/70"
        >
            <span className="tabular font-mono">••••</span>
            <span className="text-[10px] underline">Tampilkan</span>
        </button>
    )
}

export function TradeEditor({
    detail,
    trades = [],
    meta,
    hidePnl = false,
    onSaved,
    onDataChanged,
    onCancel
}: TradeEditorProps): React.JSX.Element {
    const { t } = useI18n()
    const checklistTemplate = meta?.checklistTemplate ?? []
    const checklistTemplateKey = checklistTemplate.join('\u0000')
    const [form, setForm] = useState<FormState>(() =>
        detail
            ? toFormState(detail, checklistTemplate)
            : emptyForm(Date.now(), checklistTemplate)
    )
    const [revealNominal, setRevealNominal] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [copySource, setCopySource] = useState<TradeDetail | null>(null)
    const [copyBanner, setCopyBanner] = useState<string | null>(null)
    const [importOpen, setImportOpen] = useState(false)
    const [importBanner, setImportBanner] = useState<string | null>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)

    const isNominalMasked = Boolean(hidePnl && !revealNominal)
    const isExchangeSynced = detail !== null && detail.trade.exchange !== 'manual'
    const hasExistingJournal = Boolean(
        form.preTradeThesis.trim() || form.setupTag.trim() || form.tagsInput.trim()
    )
    const activeChecklistLabels = useMemo(
        () =>
            form.checklist.length > 0
                ? form.checklist.map((item) => item.label)
                : checklistTemplate,
        [form.checklist, checklistTemplateKey]
    )

    // Muat ulang form saat trade yang diedit berubah, ditambah defensive fetch detail penuh.
    useEffect(() => {
        setRevealNominal(false)
        if (!detail) {
            setForm(emptyForm(Date.now(), checklistTemplate))
            setError(null)
            return
        }
        setForm(toFormState(detail, checklistTemplate))
        setError(null)

        let isCurrent = true
        void window.api.getTrade(detail.trade.id).then((fullTrade) => {
            if (isCurrent && fullTrade) {
                setForm(toFormState(fullTrade, checklistTemplate))
            }
        })
        return () => {
            isCurrent = false
        }
    }, [detail?.trade.id])

    // Sinkronkan template checklist bila meta selesai dimuat asinkron dan trade belum pernah dijurnal.
    useEffect(() => {
        if (checklistTemplate.length === 0) return
        if (detail && detail.journal !== null) return
        setForm((prev) => {
            if (prev.checklist.length > 0) return prev
            return {
                ...prev,
                checklist: checklistTemplate.map((label) => ({ label, checked: false }))
            }
        })
    }, [detail?.trade.id, detail?.journal, checklistTemplateKey])

    // Fitur 1: Muat preview screenshot saat form punya screenshotPath.
    useEffect(() => {
        if (!form.screenshotPath) {
            return
        }
        let cancelled = false
        void window.api.getScreenshot(form.screenshotPath).then((result) => {
            if (cancelled) return
            if (result.ok && result.data) {
                setForm((prev) => ({ ...prev, screenshotPreview: result.data ?? null }))
            }
        })
        return () => {
            cancelled = true
        }
    }, [form.screenshotPath])

    const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
        setForm((prev) => ({ ...prev, [key]: value }))
    }

    /**
     * Memuat ulang checklist dari template aktif di Settings sambil mempertahankan
     * status centang untuk label yang identik (case-insensitive).
     */
    function handleLoadChecklistTemplate(): void {
        if (checklistTemplate.length === 0) return
        setForm((prev) => {
            const existingMap = new Map<string, boolean>()
            for (const item of prev.checklist) {
                existingMap.set(item.label.trim().toLowerCase(), item.checked)
            }
            return {
                ...prev,
                checklist: checklistTemplate.map((label) => ({
                    label,
                    checked: existingMap.get(label.trim().toLowerCase()) ?? false
                }))
            }
        })
    }

    /**
     * Menerapkan hasil parsing rencana trading ke form tanpa menimpa data eksekusi Exchange Sync.
     */
    function handleApplyImportedPlan(payload: ImportTradePlanApplyPayload): void {
        setForm((prev) => {
            const nextSymbol =
                !isExchangeSynced && payload.symbol && prev.symbol.trim() === ''
                    ? payload.symbol
                    : prev.symbol
            const nextDirection =
                !isExchangeSynced && !detail && payload.direction
                    ? payload.direction
                    : prev.direction
            const nextEntryPrice =
                !isExchangeSynced && prev.entryPrice === null && payload.selectedEntryPrice !== null
                    ? payload.selectedEntryPrice
                    : prev.entryPrice

            const nextPlannedStop =
                payload.stopLoss !== null ? payload.stopLoss : prev.plannedStop
            const nextPlannedTarget =
                payload.selectedTargetPrice !== null
                    ? payload.selectedTargetPrice
                    : prev.plannedTarget

            let nextRiskAmount = prev.riskAmount
            if (
                nextEntryPrice !== null &&
                nextPlannedStop !== null &&
                prev.size !== null &&
                (payload.stopLoss !== null || nextEntryPrice !== prev.entryPrice)
            ) {
                nextRiskAmount = Math.abs(nextEntryPrice - nextPlannedStop) * prev.size
            }

            const isReplace = payload.journalMergeMode === 'replace'
            const nextSetupTag =
                payload.setupTag && payload.setupTag.trim() !== ''
                    ? isReplace || prev.setupTag.trim() === ''
                        ? payload.setupTag.trim()
                        : prev.setupTag
                    : prev.setupTag

            let nextThesis = prev.preTradeThesis
            if (payload.thesisText.trim() !== '') {
                nextThesis =
                    isReplace || prev.preTradeThesis.trim() === ''
                        ? payload.thesisText.trim()
                        : `${prev.preTradeThesis.trim()}\n\n${payload.thesisText.trim()}`
            }

            let nextTagsInput = prev.tagsInput
            if (payload.selectedTags.length > 0) {
                if (isReplace || prev.tagsInput.trim() === '') {
                    nextTagsInput = payload.selectedTags.join(' ')
                } else {
                    const merged = parseTags(
                        `${prev.tagsInput} ${payload.selectedTags.join(' ')}`
                    )
                    nextTagsInput = merged.join(' ')
                }
            }

            // Perbarui status centang tanpa menghapus item checklist yang sudah ada
            const checkMap = new Map<string, boolean>()
            for (const rec of payload.checklistChecks) {
                checkMap.set(rec.label.trim().toLowerCase(), rec.checked)
            }
            const nextChecklist =
                prev.checklist.length > 0
                    ? prev.checklist.map((item) => {
                          const key = item.label.trim().toLowerCase()
                          if (checkMap.has(key)) {
                              return { ...item, checked: Boolean(checkMap.get(key)) }
                          }
                          return item
                      })
                    : checklistTemplate.map((label) => ({
                          label,
                          checked: Boolean(checkMap.get(label.trim().toLowerCase()))
                      }))

            return {
                ...prev,
                symbol: nextSymbol,
                direction: nextDirection,
                entryPrice: nextEntryPrice,
                plannedStop: nextPlannedStop,
                plannedTarget: nextPlannedTarget,
                riskAmount: nextRiskAmount,
                setupTag: nextSetupTag,
                preTradeThesis: nextThesis,
                tagsInput: nextTagsInput,
                checklist: nextChecklist
            }
        })

        setImportBanner(t('tradeEditor.importPlan.appliedBanner'))
        setTimeout(() => setImportBanner(null), 4000)
    }

    /**
     * Handler khusus untuk Stop Loss Direncanakan.
     * Jika Entry Price dan Size sudah terisi, Nominal Risiko akan dihitung otomatis:
     * Nominal Risiko = |Entry Price − Stop Loss| × Size
     */
    function handlePlannedStopChange(v: number | null): void {
        setForm((prev) => {
            const updates: Partial<FormState> = { plannedStop: v }
            if (v !== null && prev.entryPrice !== null && prev.size !== null) {
                updates.riskAmount = Math.abs(prev.entryPrice - v) * prev.size
            }
            return { ...prev, ...updates }
        })
    }

    // Kalkulasi jarak dan validitas arah Stop Loss
    const slDistanceInfo = useMemo(() => {
        return computeSlDistanceInfo(form.direction, form.entryPrice, form.plannedStop)
    }, [form.direction, form.entryPrice, form.plannedStop])

    // Kalkulasi jarak dan validitas arah Target Profit
    const tpDistanceInfo = useMemo(() => {
        return computeTpDistanceInfo(form.direction, form.entryPrice, form.plannedTarget)
    }, [form.direction, form.entryPrice, form.plannedTarget])

    // Fitur 2: RR rencana dihitung otomatis dari direction/entry/SL/TP.
    const plannedRrPreview = useMemo((): number | null => {
        if (form.entryPrice === null || form.plannedStop === null || form.plannedTarget === null) {
            return null
        }
        return computePlannedRR(
            form.direction,
            form.entryPrice,
            form.plannedStop,
            form.plannedTarget
        )
    }, [form.direction, form.entryPrice, form.plannedStop, form.plannedTarget])

    const validation = useMemo((): string | null => {
        if (form.symbol.trim() === '') return 'Symbol wajib diisi.'
        if (form.entryPrice === null) return 'Harga entry wajib diisi.'
        if (form.exitPrice === null) return 'Harga exit wajib diisi.'
        if (form.realizedPnl === null) return 'P&L wajib diisi.'

        const entryTime = fromDateTimeLocalInput(form.entryTime)
        const exitTime = fromDateTimeLocalInput(form.exitTime)
        if (entryTime === null) return 'Waktu entry tidak valid.'
        if (exitTime === null) return 'Waktu exit tidak valid.'
        if (exitTime < entryTime) return 'Waktu exit tidak boleh sebelum waktu entry.'

        // CATATAN: `plannedStop` sengaja TIDAK divalidasi wajib. R-multiple akan
        // bernilai NULL bila kosong, dan itu perilaku yang benar (brief §5.2).
        return null
    }, [form])

    // Fitur 1: Upload screenshot.
    async function handleScreenshotSelect(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
        const file = event.target.files?.[0]
        if (!file) return
        setError(null)
        try {
            const buffer = await file.arrayBuffer()
            const result = await window.api.uploadScreenshot({
                fileName: file.name,
                data: new Uint8Array(buffer)
            })
            if (!result.ok || !result.data) {
                setError(result.error ?? 'Gagal mengunggah screenshot.')
                return
            }
            // Hapus screenshot lama jika ada.
            const oldPath = form.screenshotPath
            if (oldPath && oldPath !== result.data) {
                // Tidak perlu hapus di sini — akan diganti saat save.
            }
            // Dapatkan preview data URL.
            const previewResult = await window.api.getScreenshot(result.data)
            setForm((prev) => ({
                ...prev,
                screenshotPath: result.data ?? null,
                screenshotPreview: previewResult.ok ? previewResult.data ?? null : null
            }))
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            // Reset input supaya bisa pilih file yang sama lagi.
            if (fileInputRef.current) fileInputRef.current.value = ''
        }
    }

    function handleRemoveScreenshot(): void {
        setForm((prev) => ({
            ...prev,
            screenshotPath: null,
            screenshotPreview: null
        }))
    }

    function buildTradePayload(): TradeSavePayload | null {
        if (validation) {
            setError(validation)
            return null
        }

        const entryTime = fromDateTimeLocalInput(form.entryTime)
        const exitTime = fromDateTimeLocalInput(form.exitTime)
        if (entryTime === null || exitTime === null) return null

        const tags = parseTags(form.tagsInput)
        return {
            trade: {
                exchange: form.exchange,
                externalId: detail?.trade.externalId ?? null,
                symbol: form.symbol.trim(),
                direction: form.direction,
                entryPrice: form.entryPrice as number,
                exitPrice: form.exitPrice as number,
                entryTime,
                exitTime,
                size: form.size ?? 0,
                leverage: form.leverage ?? 1,
                marginMode: form.marginMode,
                realizedPnl: form.realizedPnl as number,
                feeOpen: form.feeOpen ?? 0,
                feeClose: form.feeClose ?? 0,
                fundingFee: form.fundingFee ?? 0
            },
            journal: {
                setupTag: form.setupTag,
                preTradeThesis: form.preTradeThesis,
                postTradeReview: form.postTradeReview,
                emotionTag: form.emotionTag,
                executionGrade: form.executionGrade,
                screenshotPath: form.screenshotPath,
                tags,
                checklist: form.checklist
            },
            plannedRisk: {
                plannedStop: form.plannedStop,
                plannedTarget: form.plannedTarget,
                riskAmount: form.riskAmount,
                plannedRr: plannedRrPreview
            }
        }
    }

    async function handleOpenCopyModal(): Promise<void> {
        if (!detail) return
        const payload = buildTradePayload()
        if (!payload) return

        setSaving(true)
        setError(null)
        try {
            const result = await window.api.updateTrade(detail.trade.id, payload)
            if (!result.ok) {
                setError(result.error ?? 'Gagal menyimpan perubahan sebelum menyalin jurnal.')
                return
            }
            const fresh = await window.api.getTrade(detail.trade.id)
            setCopySource(fresh ?? detail)
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setSaving(false)
        }
    }

    async function handleSubmit(): Promise<void> {
        const payload = buildTradePayload()
        if (!payload) return

        setSaving(true)
        setError(null)
        try {
            const result = detail
                ? await window.api.updateTrade(detail.trade.id, payload)
                : await window.api.createTrade(payload)
            if (!result.ok) {
                setError(result.error ?? 'Gagal menyimpan trade.')
                return
            }
            await onSaved()
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setSaving(false)
        }
    }

    const rPreview = computeRMultiple(form.realizedPnl ?? 0, form.riskAmount)

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6 md:py-4">
                <div className="min-w-0">
                    <h2 className="text-base font-semibold">
                        {detail ? `Edit Trade #${detail.trade.id}` : 'Trade Baru'}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                        {detail
                            ? 'Perubahan P&L dan catatan jurnal disimpan terpisah.'
                            : 'Input manual untuk data historis atau trade di luar exchange.'}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                        variant="outline"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => setImportOpen(true)}
                        disabled={saving}
                    >
                        {t('tradeEditor.importPlan.button')}
                    </Button>
                    {detail && trades.length > 1 && (
                        <Button
                            variant="outline"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void handleOpenCopyModal()}
                            disabled={saving}
                        >
                            {t('journal.copy.button')}
                        </Button>
                    )}
                    <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onCancel} disabled={saving}>
                        Batal
                    </Button>
                    <Button variant="primary" className="min-h-11 sm:min-h-9" onClick={() => void handleSubmit()} disabled={saving}>
                        {saving ? 'Menyimpan…' : 'Simpan'}
                    </Button>
                </div>
            </header>

            <div className="flex-1 overflow-y-auto px-4 py-4 pb-[calc(2rem+env(safe-area-inset-bottom))] md:px-6">
                {error && (
                    <div className="mb-4">
                        <ErrorNote message={error} />
                    </div>
                )}

                <div className="flex flex-col gap-4">
                    {/* --- Data dari exchange / posisi --- */}
                    <Card>
                        <CardHeader
                            title="Data Posisi"
                            description="Angka dari exchange atau hasil input manual"
                            action={
                                hidePnl ? (
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className="min-h-9 px-2.5 text-[11px]"
                                        onClick={() => setRevealNominal((v) => !v)}
                                    >
                                        {revealNominal ? 'Samarkan Nominal' : 'Tampilkan untuk Edit'}
                                    </Button>
                                ) : undefined
                            }
                        />
                        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 md:grid-cols-4">
                            <Field label="Exchange">
                                <Select
                                    value={form.exchange}
                                    onChange={(e) => update('exchange', e.target.value as ExchangeId)}
                                >
                                    <option value="manual">Manual</option>
                                    <option value="mexc">MEXC</option>
                                    <option value="bitunix">Bitunix</option>
                                </Select>
                            </Field>

                            <Field label="Symbol" hint="mis. BTCUSDT">
                                <TextInput
                                    value={form.symbol}
                                    onChange={(e) => update('symbol', e.target.value)}
                                    placeholder="BTCUSDT"
                                    list="symbol-suggestions"
                                />
                                <datalist id="symbol-suggestions">
                                    {(meta?.symbols ?? []).map((s) => (
                                        <option key={s} value={s} />
                                    ))}
                                </datalist>
                            </Field>

                            <Field label="Arah">
                                <Select
                                    value={form.direction}
                                    onChange={(e) => update('direction', e.target.value as TradeDirection)}
                                >
                                    <option value="long">Long</option>
                                    <option value="short">Short</option>
                                </Select>
                            </Field>

                            <Field label="Margin Mode">
                                <Select
                                    value={form.marginMode ?? ''}
                                    onChange={(e) =>
                                        update('marginMode', e.target.value === '' ? null : (e.target.value as MarginMode))
                                    }
                                >
                                    <option value="">—</option>
                                    <option value="isolated">Isolated</option>
                                    <option value="cross">Cross</option>
                                </Select>
                            </Field>

                            <Field label="Harga Entry">
                                <NumberInput
                                    value={form.entryPrice}
                                    onValueChange={(v) => update('entryPrice', v)}
                                    placeholder="0.00"
                                />
                            </Field>

                            <Field label="Harga Exit">
                                <NumberInput
                                    value={form.exitPrice}
                                    onValueChange={(v) => update('exitPrice', v)}
                                    placeholder="0.00"
                                />
                            </Field>

                            <Field label="Size" hint="Qty base asset">
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput value={form.size} onValueChange={(v) => update('size', v)} />
                                )}
                            </Field>

                            <Field label="Leverage">
                                <NumberInput value={form.leverage} onValueChange={(v) => update('leverage', v)} />
                            </Field>

                            <Field label="Waktu Entry" hint="Waktu lokal, disimpan UTC">
                                <TextInput
                                    type="datetime-local"
                                    value={form.entryTime}
                                    onChange={(e) => update('entryTime', e.target.value)}
                                />
                            </Field>

                            <Field label="Waktu Exit" hint="Waktu lokal, disimpan UTC">
                                <TextInput
                                    type="datetime-local"
                                    value={form.exitTime}
                                    onChange={(e) => update('exitTime', e.target.value)}
                                />
                            </Field>

                            <Field label="Realized P&L" className="md:col-span-2">
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput
                                        value={form.realizedPnl}
                                        onValueChange={(v) => update('realizedPnl', v)}
                                        placeholder="0.00"
                                    />
                                )}
                            </Field>

                            <Field label="Fee Buka">
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput value={form.feeOpen} onValueChange={(v) => update('feeOpen', v)} />
                                )}
                            </Field>

                            <Field label="Fee Tutup">
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput value={form.feeClose} onValueChange={(v) => update('feeClose', v)} />
                                )}
                            </Field>

                            <Field
                                label="Funding Fee"
                                hint="Total biaya funding selama posisi terbuka"
                                className="md:col-span-2"
                            >
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput
                                        value={form.fundingFee}
                                        onValueChange={(v) => update('fundingFee', v)}
                                    />
                                )}
                            </Field>
                        </div>
                    </Card>

                    {/* --- Rencana risiko --- */}
                    <Card>
                        <CardHeader
                            title="Rencana Risiko"
                            description={t('tradeEditor.riskPlan.description')}
                            action={
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="min-h-11 px-2.5 text-xs sm:min-h-9"
                                    onClick={() => setImportOpen(true)}
                                    disabled={saving}
                                >
                                    {t('tradeEditor.importPlan.button')}
                                </Button>
                            }
                        />
                        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 md:grid-cols-4">
                            <Field
                                label="Stop Loss Direncanakan"
                                hint={
                                    slDistanceInfo
                                        ? slDistanceInfo.isTooTight
                                            ? `⚠️ Terlalu rapat: ${slDistanceInfo.distance.toLocaleString()} pts (${slDistanceInfo.percent.toFixed(2)}%). Rawan noise & R terdistorsi.`
                                            : `Jarak: ${slDistanceInfo.distance.toLocaleString()} pts (${slDistanceInfo.percent.toFixed(2)}%)`
                                        : form.entryPrice !== null && form.size !== null
                                            ? 'Akan menghitung nominal risiko otomatis'
                                            : 'Lengkapi entry & size untuk auto-hitung'
                                }
                                error={
                                    slDistanceInfo && !slDistanceInfo.isValidDirection
                                        ? `Arah salah: SL harus ${form.direction === 'long' ? '< entry' : '> entry'}`
                                        : undefined
                                }
                            >
                                <NumberInput value={form.plannedStop} onValueChange={handlePlannedStopChange} />
                            </Field>
                            <Field
                                label="Target Direncanakan"
                                hint={
                                    tpDistanceInfo
                                        ? `Jarak: ${tpDistanceInfo.distance.toLocaleString()} pts (${tpDistanceInfo.percent.toFixed(2)}%)`
                                        : 'Target profit yang direncanakan'
                                }
                                error={
                                    tpDistanceInfo && !tpDistanceInfo.isValidDirection
                                        ? `Arah salah: TP harus ${form.direction === 'long' ? '> entry' : '< entry'}`
                                        : undefined
                                }
                            >
                                <NumberInput
                                    value={form.plannedTarget}
                                    onValueChange={(v) => update('plannedTarget', v)}
                                />
                            </Field>
                            <Field
                                label="Nominal Risiko"
                                hint={
                                    form.plannedStop !== null &&
                                    form.entryPrice !== null &&
                                    form.size !== null
                                        ? 'Dihitung dari stop loss · bisa diubah manual'
                                        : 'Dasar perhitungan R'
                                }
                            >
                                {isNominalMasked ? (
                                    <MaskedFieldBox onReveal={() => setRevealNominal(true)} />
                                ) : (
                                    <NumberInput value={form.riskAmount} onValueChange={(v) => update('riskAmount', v)} />
                                )}
                            </Field>
                            <Field
                                label="RR Rencana"
                                hint={
                                    plannedRrPreview !== null
                                        ? plannedRrPreview > 15
                                            ? 'R:R tinggi karena jarak SL sangat rapat'
                                            : 'Risk:Reward — dihitung dari entry/SL/TP'
                                        : form.plannedStop !== null && form.plannedTarget !== null
                                            ? 'Tidak valid (orientasi harga berlawanan)'
                                            : 'Isi SL & TP untuk auto-hitung'
                                }
                            >
                                <div className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-3">
                                    <span className="tabular text-sm font-medium">
                                        {plannedRrPreview === null ? '—' : `1:${plannedRrPreview.toFixed(2)}`}
                                    </span>
                                </div>
                            </Field>
                            <Field
                                label="R-Multiple Realisasi"
                                hint={
                                    form.riskAmount === null
                                        ? 'Isi nominal risiko untuk menghitung R'
                                        : 'Hasil aktual relatif terhadap risiko'
                                }
                            >
                                <div className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-3">
                                    <span className="tabular text-sm font-medium">{formatR(rPreview)}</span>
                                </div>
                            </Field>
                        </div>
                    </Card>

                    {/* --- Jurnal --- */}
                    <Card>
                        <CardHeader
                            title="Jurnal"
                            description="Catatan subjektif. Tidak pernah ditimpa oleh sync exchange."
                        />
                        <div className="flex flex-col gap-3 p-4">
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                                <Field label="Setup / Strategi" hint="Bebas, mis. breakout, pullback">
                                    <TextInput
                                        value={form.setupTag}
                                        onChange={(e) => update('setupTag', e.target.value)}
                                        list="setup-suggestions"
                                    />
                                    <datalist id="setup-suggestions">
                                        {(meta?.setupTags ?? []).map((s) => (
                                            <option key={s} value={s} />
                                        ))}
                                    </datalist>
                                </Field>

                                <Field label="Tag Emosi" hint="Pilih cepat pill di bawah atau ketik kustom">
                                    <div className="relative">
                                        <TextInput
                                            value={form.emotionTag}
                                            onChange={(e) => update('emotionTag', e.target.value)}
                                            list="emotion-suggestions"
                                            placeholder="mis. calm, fomo, sabar"
                                            className="pr-8"
                                        />
                                        {form.emotionTag.trim() !== '' && (
                                            <button
                                                type="button"
                                                onClick={() => update('emotionTag', '')}
                                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs p-1 rounded transition-colors"
                                                title="Hapus tag emosi"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                    <datalist id="emotion-suggestions">
                                        {[...new Set([...(meta?.emotionTags ?? []), ...DEFAULT_EMOTION_TAGS])].map((t) => (
                                            <option key={t} value={t} />
                                        ))}
                                    </datalist>
                                    <div className="mt-1.5 flex flex-wrap gap-1">
                                        {[
                                            { id: 'calm', label: 'Calm', emoji: '😌' },
                                            { id: 'fomo', label: 'FOMO', emoji: '⚡' },
                                            { id: 'revenge', label: 'Revenge', emoji: '😤' },
                                            { id: 'anxious', label: 'Anxious', emoji: '😰' },
                                            { id: 'overconfident', label: 'Overconfident', emoji: '😎' }
                                        ].map((item) => {
                                            const isSelected = form.emotionTag.toLowerCase().trim() === item.id.toLowerCase()
                                            return (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    onClick={() => update('emotionTag', isSelected ? '' : item.id)}
                                                    className={cn(
                                                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all border',
                                                        isSelected
                                                            ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                                                            : 'bg-muted/50 text-muted-foreground border-border hover:bg-muted hover:text-foreground'
                                                    )}
                                                >
                                                    <span>{item.emoji}</span>
                                                    <span>{item.label}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </Field>

                                <Field
                                    label="Grade Eksekusi"
                                    hint="Menilai PROSES, bukan hasil. Trade rugi bisa bergrade A."
                                >
                                    <Select
                                        value={form.executionGrade ?? ''}
                                        onChange={(e) =>
                                            update('executionGrade', e.target.value === '' ? null : (e.target.value as ExecutionGrade))
                                        }
                                    >
                                        <option value="">—</option>
                                        <option value="A">A — sesuai rencana</option>
                                        <option value="B">B — minor deviasi</option>
                                        <option value="C">C — banyak deviasi</option>
                                        <option value="D">D — melanggar aturan</option>
                                    </Select>
                                </Field>
                            </div>

                            {/* --- Fitur 3: Tag kustom multi-nilai --- */}
                            <Field
                                label="Tag Kustom"
                                hint="Pisahkan dengan spasi atau koma. Mis. BTC_Scalp SaldoReset"
                            >
                                <TextInput
                                    value={form.tagsInput}
                                    onChange={(e) => update('tagsInput', e.target.value)}
                                    placeholder="mis. breakout high_vol"
                                    list="tag-suggestions"
                                />
                                <datalist id="tag-suggestions">
                                    {(meta?.tags ?? []).map((t) => (
                                        <option key={t} value={t} />
                                    ))}
                                </datalist>
                                {form.tagsInput.trim() !== '' && (
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {parseTags(form.tagsInput).map((tag) => (
                                            <span
                                                key={tag}
                                                className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                                            >
                                                #{normalizeTagName(tag)}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </Field>

                            <Field label="Tesis Pre-Trade">
                                <TextArea
                                    value={form.preTradeThesis}
                                    onChange={(e) => update('preTradeThesis', e.target.value)}
                                    placeholder="Kenapa entry ini diambil? Apa yang diharapkan terjadi?"
                                />
                            </Field>

                            <Field label="Review Post-Trade">
                                <TextArea
                                    value={form.postTradeReview}
                                    onChange={(e) => update('postTradeReview', e.target.value)}
                                    placeholder="Apa yang berjalan baik? Apa yang perlu diperbaiki?"
                                />
                            </Field>

                            {/* --- Fitur 1: Screenshot --- */}
                            <Field label="Screenshot" hint="Lampirkan chart atau bukti eksekusi (maks 4 MB)">
                                <div className="flex flex-col gap-2">
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp,image/gif"
                                        onChange={(e) => void handleScreenshotSelect(e)}
                                        className="hidden"
                                    />
                                    {form.screenshotPreview ? (
                                        <div className="relative w-fit">
                                            <img
                                                src={form.screenshotPreview}
                                                alt="Screenshot"
                                                className="max-h-48 rounded-md border border-border"
                                            />
                                            <Button
                                                size="sm"
                                                variant="danger"
                                                className="absolute right-1 top-1 h-6 px-2 text-[10px]"
                                                onClick={handleRemoveScreenshot}
                                            >
                                                Hapus
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => fileInputRef.current?.click()}
                                        >
                                            + Pilih Screenshot
                                        </Button>
                                    )}
                                </div>
                            </Field>

                            <div>
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        {t('tradeEditor.checklist.title')}
                                    </p>
                                    {checklistTemplate.length > 0 && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="min-h-11 px-2.5 text-xs sm:min-h-9"
                                            onClick={handleLoadChecklistTemplate}
                                        >
                                            {t('tradeEditor.checklist.loadTemplate')}
                                        </Button>
                                    )}
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    {form.checklist.map((item, index) => (
                                        <label key={`${item.label}-${index}`} className="flex min-h-11 cursor-pointer items-center gap-2 text-xs sm:min-h-9">
                                            <input
                                                type="checkbox"
                                                checked={item.checked}
                                                onChange={(e) => {
                                                    const next = [...form.checklist]
                                                    next[index] = { ...item, checked: e.target.checked }
                                                    update('checklist', next)
                                                }}
                                                className="h-3.5 w-3.5 cursor-pointer accent-[var(--primary)]"
                                            />
                                            <span>{item.label}</span>
                                        </label>
                                    ))}
                                    {form.checklist.length === 0 && (
                                        <p className="text-[11px] text-muted-foreground">
                                            {checklistTemplate.length === 0
                                                ? t('tradeEditor.checklist.noTemplate')
                                                : t('tradeEditor.checklist.emptyForTrade')}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </Card>
                </div>
            </div>

            {(copyBanner || importBanner) && (
                <div className="fixed bottom-4 right-4 z-40 rounded-xl border border-profit/40 bg-card px-4 py-2.5 text-xs font-medium text-profit shadow-lg">
                    {importBanner ?? copyBanner}
                </div>
            )}

            <ImportTradePlanModal
                isOpen={importOpen}
                isNewTrade={detail === null}
                isExchangeSynced={isExchangeSynced}
                currentDirection={form.direction}
                currentEntryPrice={form.entryPrice}
                currentSize={form.size}
                hasExistingJournal={hasExistingJournal}
                activeChecklistLabels={activeChecklistLabels}
                onApply={handleApplyImportedPlan}
                onClose={() => setImportOpen(false)}
            />

            {copySource && (
                <CopyJournalModal
                    isOpen={Boolean(copySource)}
                    source={copySource}
                    trades={trades}
                    onClose={() => setCopySource(null)}
                    onCopied={async (count) => {
                        await onDataChanged?.()
                        setCopyBanner(t('journal.copy.success', { count }))
                        setTimeout(() => setCopyBanner(null), 3500)
                    }}
                />
            )}
        </div>
    )
}
