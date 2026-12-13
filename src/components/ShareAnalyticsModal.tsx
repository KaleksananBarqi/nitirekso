import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import { Modal } from './ui'
import { compilePerformanceReport, type PerformanceReport } from '../lib/analytics'
import { formatPnl, formatRatio } from '../lib/format'
import { cn } from '../lib/utils'
import { useHidePnl } from '../hooks/useHidePnl'
import {
    BUILTIN_TEMPLATES,
    loadShareSettings,
    saveShareSettings,
    loadCustomBgList,
    initIndexedDbCustomBg,
    addCustomBgItem,
    getAllShareTemplates,
    saveCustomShareTemplate,
    deleteCustomShareTemplate,
    getActiveTemplateId,
    setActiveTemplateId,
    getAllBgTemplates,
    resolveMediaType,
    resolveInitialShareBgState,
    resolveTemplateBackgroundSelection,
    type BgTemplate,
    type ShareCardTemplate,
    type CustomBgItem
} from '../lib/shareSettings'
import {
    CardCanvasEngine,
    ExportFolderUnavailableError,
    buildPortfolioSummaryCardSpec,
    exportCardMedia,
    copyImageBlobToClipboard,
    shareMediaFile
} from '../lib/share'
import { isAndroidApp } from '../lib/platform'
import { AnalyticsCard } from './share/AnalyticsCard'
import { ExportFolderBar, useMediaExportFolder } from './ExportFolderPanel'

// ---------------------------------------------------------------------------
// Tipe Props & Opsi Rasio Kartu
// ---------------------------------------------------------------------------

export type CardAspectRatio = '16:9' | '1:1' | '4:5'

export interface ShareAnalyticsModalProps {
    isOpen: boolean
    onClose: () => void
    trades: TradeDetail[]
    initialPeriodLabel?: string
    /** Laporan performa terpadu opsional untuk menghemat komputasi ulang. */
    report?: PerformanceReport
}

// ---------------------------------------------------------------------------
// Komponen Utama Modal Pamer Analisa
// ---------------------------------------------------------------------------

export function ShareAnalyticsModal({
    isOpen,
    onClose,
    trades,
    initialPeriodLabel = 'All-Time Performance',
    report
}: ShareAnalyticsModalProps): React.JSX.Element | null {
    if (!isOpen) return null
    return (
        <ShareAnalyticsModalContent
            trades={trades}
            initialPeriodLabel={initialPeriodLabel}
            report={report}
            onClose={onClose}
        />
    )
}

function ShareAnalyticsModalContent({
    trades,
    initialPeriodLabel,
    report: initialReport,
    onClose
}: {
    trades: TradeDetail[]
    initialPeriodLabel: string
    report?: PerformanceReport
    onClose: () => void
}): React.JSX.Element {
    // --- Kalkulasi Metrik Analitik Terpadu ---
    const { hidePnl } = useHidePnl()
    const report = useMemo(
        () => initialReport ?? compilePerformanceReport(trades),
        [initialReport, trades]
    )
    const { summary, equityCurve: curve, drawdownStats: drawdown } = report
    const isProfit = summary.netPnlTotal >= 0

    // --- Muat Konfigurasi Branding, Template & Galeri Wallpaper ---
    const [savedSettings] = useState(() => loadShareSettings())
    const [customBgList, setCustomBgList] = useState<CustomBgItem[]>(() => loadCustomBgList())
    const [templates, setTemplates] = useState<ShareCardTemplate[]>(() => getAllShareTemplates())
    const [activeTemplateId, setActiveTplId] = useState<string>(() => getActiveTemplateId())

    const activeTemplate = templates.find((t) => t.id === activeTemplateId) || templates[0]!
    const [allBgTemplates] = useState<BgTemplate[]>(() => getAllBgTemplates())

    const [initialResolvedBg] = useState(() =>
        resolveInitialShareBgState({
            savedSettings,
            activeTemplate,
            allBgTemplates,
            customBgList
        })
    )

    // --- State: Skema Warna & Wallpaper ---
    const [selectedBgIdx, setSelectedBgIdx] = useState<number>(initialResolvedBg.selectedBgIdx)
    const [selectedCustomBgId, setSelectedCustomBgId] = useState<string | null>(initialResolvedBg.selectedCustomBgId)
    const [isCustomBgActive, setIsCustomBgActive] = useState<boolean>(initialResolvedBg.isCustomBgActive)
    const [uploadBgError, setUploadBgError] = useState<string | null>(null)
    const hasUserModifiedBgRef = useRef<boolean>(false)

    // Wallpaper kustom yang sedang aktif (hanya gunakan wallpaper bertipe gambar di kartu analitik)
    const imageBgList = customBgList.filter((b) => resolveMediaType(b.mediaType, b.dataUrl, 'image') === 'image')
    const activeCustomBgItem = imageBgList.find((b) => b.id === selectedCustomBgId) || imageBgList[0] || null
    const savedImageFallback =
        savedSettings.customBgUrl &&
        resolveMediaType(savedSettings.customBgMediaType, savedSettings.customBgUrl, 'image') === 'image'
            ? savedSettings.customBgUrl
            : null
    const activeCustomBgUrl = activeCustomBgItem ? activeCustomBgItem.dataUrl : savedImageFallback
    const isEffectiveCustomBgActive = isCustomBgActive && Boolean(activeCustomBgUrl)
    const bgPosX = activeCustomBgItem?.bgPosX ?? activeCustomBgItem?.posX ?? savedSettings.bgPosX ?? 50
    const bgPosY = activeCustomBgItem?.bgPosY ?? activeCustomBgItem?.posY ?? savedSettings.bgPosY ?? 50

    const bg: BgTemplate = allBgTemplates[selectedBgIdx] ?? allBgTemplates[0]!
    const accent = isProfit ? bg.accentProfit : bg.accentLoss

    // Data Identitas & Branding dari Settings
    const avatarUrl = savedSettings.avatarUrl
    const traderHandle = savedSettings.traderHandle
    const brandTitle = savedSettings.brandTitle || 'NITIREKSO'
    const brandSubtitle = 'ANALYTICS'
    const bgDimming = savedSettings.bgDimming

    // Referral code dari settings jika tersedia
    const activeReferral = savedSettings.mexcReferralCode || savedSettings.bitunixReferralCode || ''

    // State Format & Rasio Kartu
    const [aspectRatio, setAspectRatio] = useState<CardAspectRatio>('16:9')

    // State Toggle Tampilan Komponen
    const [showProfile, setShowProfile] = useState<boolean>(activeTemplate?.showProfile ?? true)
    const [showWatermark, setShowWatermark] = useState<boolean>(activeTemplate?.showWatermark ?? true)
    const [showChart, setShowChart] = useState<boolean>(true)
    const [hideNominal, setHideNominal] = useState<boolean>(false)
    const [showReferral, setShowReferral] = useState<boolean>(activeTemplate ? activeTemplate.showReferral : savedSettings.showReferral)
    const [periodLabel, setPeriodLabel] = useState<string>(initialPeriodLabel)
    const [customTraderNote, setCustomTraderNote] = useState<string>('')

    // State Template Management Modal
    const [isSavingTemplate, setIsSavingTemplate] = useState<boolean>(false)
    const [newTemplateName, setNewTemplateName] = useState<string>('')

    // State Notifikasi Feedback
    const [copied, setCopied] = useState(false)
    const [downloading, setDownloading] = useState(false)

    // Refs
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const uploadBgModalInputRef = useRef<HTMLInputElement | null>(null)
    const avatarImgRef = useRef<HTMLImageElement | null>(null)
    const customBgImgRef = useRef<HTMLImageElement | null>(null)

    // Rehidrasi galeri wallpaper dari IndexedDB saat modal analitik dibuka
    useEffect(() => {
        let active = true
        void initIndexedDbCustomBg().then((items) => {
            if (!active) return
            setCustomBgList(items)
            if (hasUserModifiedBgRef.current) return

            const imgItems = items.filter((b) => resolveMediaType(b.mediaType, b.dataUrl, 'image') === 'image')
            if (imgItems.length === 0) {
                if (savedSettings.isCustomBg) {
                    setIsCustomBgActive(false)
                    setSelectedCustomBgId(null)
                }
                return
            }

            const matched = savedSettings.customBgId
                ? imgItems.find((b) => b.id === savedSettings.customBgId)
                : null
            const targetItem = matched || imgItems[0]!
            setSelectedCustomBgId(targetItem.id)
            if (savedSettings.isCustomBg) {
                setIsCustomBgActive(true)
            }
        })
        return () => {
            active = false
        }
    }, [savedSettings.customBgId, savedSettings.isCustomBg])

    // Upload background baru langsung dari modal (tersimpan sebagai Blob di IndexedDB)
    const handleUploadNewBg = async (file?: File) => {
        if (!file) return
        setUploadBgError(null)
        if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|svg|gif|avif)$/i.test(file.name)) {
            setUploadBgError('Harap pilih berkas gambar (PNG, JPG, WebP, atau SVG).')
            return
        }
        if (file.size > 15 * 1024 * 1024) {
            setUploadBgError('Ukuran gambar maksimal 15MB.')
            return
        }
        try {
            hasUserModifiedBgRef.current = true
            const name = file.name.replace(/\.[^/.]+$/, '').slice(0, 15) || `Wallpaper ${customBgList.length + 1}`
            const newItem = await addCustomBgItem({ name, mediaType: 'image', blob: file })
            const updated = loadCustomBgList()
            setCustomBgList(updated)
            setSelectedCustomBgId(newItem.id)
            setIsCustomBgActive(true)
            saveShareSettings({
                customBgId: newItem.id,
                isCustomBg: true,
                customBgMediaType: 'image',
                customBgUrl: newItem.dataUrl,
                bgPosX: 50,
                bgPosY: 50
            })
        } catch {
            setUploadBgError('Gagal menyimpan gambar latar belakang ke penyimpanan lokal.')
        }
    }

    // Preload Avatar
    useEffect(() => {
        if (avatarUrl) {
            const img = new Image()
            if (avatarUrl.startsWith('http://') || avatarUrl.startsWith('https://')) {
                img.crossOrigin = 'anonymous'
            }
            img.src = avatarUrl
            img.onload = () => {
                avatarImgRef.current = img
                setMediaLoadTick((v) => v + 1)
            }
        } else {
            avatarImgRef.current = null
        }
    }, [avatarUrl])

    // Preload Custom Wallpaper
    useEffect(() => {
        if (activeCustomBgUrl) {
            const img = new Image()
            if (activeCustomBgUrl.startsWith('http://') || activeCustomBgUrl.startsWith('https://')) {
                img.crossOrigin = 'anonymous'
            }
            img.src = activeCustomBgUrl
            img.onload = () => {
                customBgImgRef.current = img
                setMediaLoadTick((v) => v + 1)
            }
        } else {
            customBgImgRef.current = null
        }
    }, [activeCustomBgUrl])

    const [mediaLoadTick, setMediaLoadTick] = useState(0)

    // Switch Template
    const handleApplyTemplate = (tpl: ShareCardTemplate) => {
        hasUserModifiedBgRef.current = true
        setActiveTplId(tpl.id)
        setActiveTemplateId(tpl.id)

        const nextBg = resolveTemplateBackgroundSelection({
            template: tpl,
            allBgTemplates,
            customBgList: imageBgList,
            currentState: {
                isCustomBgActive,
                selectedCustomBgId,
                bgPosX,
                bgPosY,
                bgDimming,
                bgDimmingDirection: savedSettings.bgDimmingDirection
            }
        })

        setSelectedBgIdx(nextBg.selectedBgIdx)
        setSelectedCustomBgId(nextBg.selectedCustomBgId)
        setIsCustomBgActive(nextBg.isCustomBgActive)

        const nextPresetId = allBgTemplates[nextBg.selectedBgIdx]?.id || tpl.bgPresetId
        const nextBgItem = imageBgList.find((b) => b.id === nextBg.selectedCustomBgId) || null
        saveShareSettings({
            bgPresetId: nextPresetId,
            isCustomBg: nextBg.isCustomBgActive,
            customBgId: nextBg.selectedCustomBgId,
            ...(nextBg.isCustomBgActive && nextBgItem ? { customBgMediaType: 'image' as const } : {})
        })

        setShowProfile(tpl.showProfile)
        setShowWatermark(tpl.showWatermark)
        setShowReferral(tpl.showReferral)
    }

    // Simpan Template Kustom Baru
    const handleSaveNewTemplate = () => {
        if (!newTemplateName.trim()) return
        const newTpl: ShareCardTemplate = {
            id: `custom-${Date.now()}`,
            name: newTemplateName.trim(),
            isBuiltin: false,
            bgPresetId: bg.id,
            isCustomBg: isCustomBgActive,
            customBgId: isCustomBgActive ? selectedCustomBgId : null,
            bgDimming,
            showSide: true,
            showPnl: true,
            showRoi: true,
            showTradeTimes: true,
            showProfile,
            showWatermark,
            showDuration: true,
            showPlan: true,
            showSetup: true,
            showGrade: true,
            showEmotion: true,
            showReferral,
            showThesis: false,
            showReview: false,
            showFullText: false
        }
        saveCustomShareTemplate(newTpl)
        const updated = getAllShareTemplates()
        setTemplates(updated)
        setActiveTplId(newTpl.id)
        setActiveTemplateId(newTpl.id)
        setNewTemplateName('')
        setIsSavingTemplate(false)
    }

    // Hapus Template Kustom
    const handleDeleteTemplate = (id: string, e: React.MouseEvent) => {
        e.stopPropagation()
        deleteCustomShareTemplate(id)
        const updated = getAllShareTemplates()
        setTemplates(updated)
        if (activeTemplateId === id) {
            setActiveTplId(updated[0]?.id || BUILTIN_TEMPLATES[0]!.id)
            setActiveTemplateId(updated[0]?.id || BUILTIN_TEMPLATES[0]!.id)
        }
    }

    // --- Pemetaan Spesifikasi Murni Kartu Analitik ---
    const buildCurrentSpec = useCallback(() => {
        return buildPortfolioSummaryCardSpec({
            report,
            bg,
            accent,
            isCustomBgActive: isEffectiveCustomBgActive,
            customMedia: isEffectiveCustomBgActive ? customBgImgRef.current : null,
            bgDimming,
            bgPosX,
            bgPosY,
            brandTitle,
            brandSubtitle,
            traderHandle,
            activeReferral: showReferral ? activeReferral : null,
            avatarImage: avatarImgRef.current,
            showProfile,
            showWatermark,
            showReferral,
            showChart,
            hideNominal: hideNominal || hidePnl,
            periodLabel,
            customTraderNote,
            aspect: aspectRatio,
        })
    }, [
        report,
        bg,
        accent,
        isEffectiveCustomBgActive,
        bgDimming,
        bgPosX,
        bgPosY,
        brandTitle,
        brandSubtitle,
        traderHandle,
        activeReferral,
        showProfile,
        showWatermark,
        showReferral,
        showChart,
        hideNominal,
        hidePnl,
        periodLabel,
        customTraderNote,
        aspectRatio
    ])

    // --- Render ke Canvas Beresolusi Tinggi via CardCanvasEngine ---
    const renderCanvas = useCallback((): HTMLCanvasElement | null => {
        const canvas = canvasRef.current
        if (!canvas) return null
        const spec = buildCurrentSpec()
        CardCanvasEngine.render(spec, canvas)
        return canvas
    }, [buildCurrentSpec])

    // Update canvas render saat spesifikasi atau media gambar selesai dimuat
    useEffect(() => {
        renderCanvas()
    }, [renderCanvas, mediaLoadTick])

    // --- Action Handlers ---

    const handleCopy = async (): Promise<void> => {
        const canvas = renderCanvas()
        if (!canvas) return
        try {
            canvas.toBlob(async (blob) => {
                if (!blob) return
                await copyImageBlobToClipboard(blob, `nitirekso-analytics-${Date.now()}.png`)
                setCopied(true)
                setTimeout(() => setCopied(false), 2500)
            }, 'image/png')
        } catch (err) {
            console.error('Gagal menyalin gambar:', err)
        }
    }

    const exportFolderState = useMediaExportFolder()
    const [lastSavedLocation, setLastSavedLocation] = useState<string | null>(null)
    const [folderError, setFolderError] = useState<string | null>(null)

    const handleDownload = async (saveMode: 'default' | 'save_as' = 'default'): Promise<void> => {
        setDownloading(true)
        setFolderError(null)
        setLastSavedLocation(null)
        try {
            const spec = buildCurrentSpec()
            const filename = `Analytics-${periodLabel.replace(/\s+/g, '-')}-${Date.now()}.png`
            const res = await exportCardMedia({
                spec,
                format: 'png',
                filename,
                saveMode,
                wallpaperMediaElement: isCustomBgActive ? customBgImgRef.current : null
            })
            if (res.savedFilePath) {
                setLastSavedLocation(res.savedFilePath)
                void exportFolderState.refresh()
            }
        } catch (err) {
            if (err instanceof ExportFolderUnavailableError) {
                setFolderError(err.message)
            } else {
                console.error('Gagal mengekspor kartu analitik:', err)
            }
        } finally {
            setDownloading(false)
        }
    }

    const handleTwitterShare = (): void => {
        const refStr = showReferral && activeReferral ? `\nRef Code: ${activeReferral}` : ''
        const winRateStr = summary.winRate !== null ? (summary.winRate * 100).toFixed(1) : '0.0'
        const pfStr = summary.profitFactor !== Number.POSITIVE_INFINITY ? formatRatio(summary.profitFactor) : '∞'
        const noteStr = customTraderNote ? `\n\n"${customTraderNote}"` : ''

        let summaryLine: string
        if (hideNominal || hidePnl) {
            const totalRStr =
                summary.totalR !== null
                    ? `${summary.totalR >= 0 ? '+' : ''}${summary.totalR.toFixed(2)} R`
                    : `${winRateStr}% WR`
            const expRStr =
                summary.expectancyR !== null
                    ? `${summary.expectancyR >= 0 ? '+' : ''}${summary.expectancyR.toFixed(2)} R`
                    : '-'
            summaryLine = `Total R: ${totalRStr} | ${winRateStr}% Win Rate (${summary.totalTrades} Trades)\nExpectancy: ${expRStr} | Profit Factor: ${pfStr}`
        } else {
            const pnlStr = `${isProfit ? '+' : ''}${formatPnl(summary.netPnlTotal)} USDT`
            const ddStr = `${formatPnl(drawdown.maxDrawdown)} USDT`
            summaryLine = `Net P&L: ${pnlStr} | ${winRateStr}% Win Rate (${summary.totalTrades} Trades)\nMax Drawdown: ${ddStr} | Profit Factor: ${pfStr}`
        }

        const text = `Performance Report (${periodLabel}):\n${summaryLine}${refStr}${noteStr}\n\n#DYOR #notfinancialadvice #CryptoTrading #TradingJournal #Crypto`

        const tweetUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`
        if (window.api?.openExternalUrl) {
            void window.api.openExternalUrl(tweetUrl)
        } else {
            window.open(tweetUrl, '_blank')
        }
    }

    return (
        <Modal
            isOpen={true}
            onClose={onClose}
            title="📊 Pamer Analytics (Performance Card)"
            size="xl"
        >
            <div className="flex flex-col gap-3.5 max-h-[85vh] overflow-y-auto pr-1">
                {/* ── BAR TEMPLATE KARTU ── */}
                <div className="flex items-center justify-between flex-wrap gap-2 px-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-muted-foreground mr-1 flex items-center gap-1">
                            <span>📋</span>
                            <span>Template:</span>
                        </span>
                        {templates.map((tpl) => {
                            const isActive = tpl.id === activeTemplateId
                            return (
                                <button
                                    key={tpl.id}
                                    type="button"
                                    onClick={() => handleApplyTemplate(tpl)}
                                    className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                                        isActive
                                            ? 'border-primary bg-primary/20 text-foreground font-bold shadow-xs ring-1 ring-primary/50'
                                            : 'border-border/60 bg-muted/20 text-muted-foreground hover:text-foreground hover:border-border'
                                    }`}
                                >
                                    <span>{tpl.name}</span>
                                    {!tpl.isBuiltin && (
                                        <span
                                            onClick={(e) => handleDeleteTemplate(tpl.id, e)}
                                            className="text-[11px] text-muted-foreground hover:text-destructive transition-colors ml-0.5"
                                            title="Hapus template kustom"
                                        >
                                            ✕
                                        </span>
                                    )}
                                </button>
                            )
                        })}

                        {!isSavingTemplate ? (
                            <button
                                type="button"
                                onClick={() => setIsSavingTemplate(true)}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-dashed border-border bg-muted/20 text-muted-foreground hover:text-primary hover:border-primary/60 transition-all"
                            >
                                <span>+ Simpan Template</span>
                            </button>
                        ) : (
                            <div className="flex items-center gap-1.5 bg-muted/30 p-1 rounded-lg border border-border">
                                <input
                                    type="text"
                                    value={newTemplateName}
                                    onChange={(e) => setNewTemplateName(e.target.value)}
                                    placeholder="Nama Template..."
                                    className="px-2 py-0.5 text-xs bg-background border border-border/60 rounded focus:border-primary focus:outline-none"
                                />
                                <button
                                    type="button"
                                    onClick={handleSaveNewTemplate}
                                    className="px-2 py-0.5 text-xs font-bold bg-primary text-primary-foreground rounded hover:opacity-90"
                                >
                                    Simpan
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsSavingTemplate(false)}
                                    className="px-1 text-xs text-muted-foreground hover:text-foreground"
                                >
                                    ✕
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Selector Rasio Kartu */}
                    <div className="flex items-center gap-1 bg-muted/30 p-0.5 rounded-lg border border-border/50 text-xs">
                        <span className="text-[11px] font-medium text-muted-foreground px-1.5">Rasio:</span>
                        {(['16:9', '1:1', '4:5'] as CardAspectRatio[]).map((r) => (
                            <button
                                key={r}
                                type="button"
                                onClick={() => setAspectRatio(r)}
                                className={`px-2 py-0.5 rounded font-semibold transition-all ${
                                    aspectRatio === r
                                        ? 'bg-primary text-primary-foreground shadow-xs'
                                        : 'text-muted-foreground hover:text-foreground'
                                }`}
                            >
                                {r}
                            </button>
                        ))}
                    </div>
                </div>

                {/* ── CARD PREVIEW CONTAINER ── */}
                <div className="flex flex-col items-center justify-center rounded-2xl border border-border/60 bg-muted/20 p-4">
                    <div className={cn(
                        "w-full transition-all duration-200",
                        aspectRatio === '16:9' ? 'max-w-[580px]' : aspectRatio === '1:1' ? 'max-w-[480px]' : 'max-w-[420px]'
                    )}>
                        <AnalyticsCard
                            summary={summary}
                            curve={curve}
                            drawdown={drawdown}
                            bg={bg}
                            accent={accent}
                            isProfit={isProfit}
                            traderHandle={traderHandle}
                            brandTitle={brandTitle}
                            brandSubtitle={brandSubtitle}
                            activeReferral={activeReferral}
                            avatarUrl={avatarUrl}
                            isCustomBgActive={isEffectiveCustomBgActive}
                            customBgUrl={activeCustomBgUrl}
                            bgDimming={bgDimming}
                            bgPosX={bgPosX}
                            bgPosY={bgPosY}
                            showProfile={showProfile}
                            showWatermark={showWatermark}
                            showChart={showChart}
                            hideNominal={hideNominal || hidePnl}
                            showReferral={showReferral}
                            periodLabel={periodLabel}
                            customTraderNote={customTraderNote}
                            aspectRatio={aspectRatio}
                        />
                    </div>
                </div>

                {/* Canvas tersembunyi untuk ekspor kualitas tinggi */}
                <canvas ref={canvasRef} className="hidden" />

                {/* ── BACKGROUND & WALLPAPER SELECTOR (SINKRON DENGAN SHARE PNL) ── */}
                <div className="border-t border-border/40 px-3 py-2.5 bg-card/30 rounded-xl flex flex-col gap-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        {/* Grup 1: Skema Warna (Aksen & Teks) */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-muted-foreground mr-1 flex items-center gap-1">
                                <span>🎨</span>
                                <span>Skema Warna:</span>
                            </span>
                            {allBgTemplates.map((t, i) => {
                                const isColorSelected = selectedBgIdx === i
                                return (
                                    <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => {
                                            setSelectedBgIdx(i)
                                            saveShareSettings({ bgPresetId: t.id })
                                        }}
                                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                                            isColorSelected
                                                ? isCustomBgActive
                                                    ? 'border-primary/80 bg-primary/15 text-foreground font-semibold shadow-xs ring-1 ring-primary/50'
                                                    : 'border-primary bg-primary/20 text-foreground font-bold shadow-xs ring-2 ring-primary/60'
                                                : 'border-border/60 bg-muted/30 text-muted-foreground hover:text-foreground'
                                        }`}
                                        title={
                                            isCustomBgActive
                                                ? `${t.label}${t.isCustom ? ' (Kustom)' : ''} (Aktif sebagai warna aksen & teks kartu)`
                                                : `${t.label}${t.isCustom ? ' (Kustom)' : ''} (Aktif sebagai background & warna aksen)`
                                        }
                                    >
                                        <span
                                            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                                            style={{
                                                background: t.isTransparent
                                                    ? 'linear-gradient(45deg, #38bdf8 0%, #a855f7 100%)'
                                                    : t.isCustom && t.bgStart && t.bgEnd
                                                        ? `linear-gradient(135deg, ${t.bgStart}, ${t.bgEnd})`
                                                        : t.accentProfit,
                                            }}
                                        />
                                        <span>{t.label}</span>
                                        {t.isCustom && (
                                            <span className="text-[9px] px-1 py-0.2 rounded bg-primary/20 text-primary font-mono">
                                                custom
                                            </span>
                                        )}
                                        {isColorSelected && (
                                            <span className="text-[10px] opacity-75 font-mono">
                                                {isCustomBgActive ? '(Aksen)' : '✓'}
                                            </span>
                                        )}
                                    </button>
                                )
                            })}
                        </div>

                        <span className="text-[11px] text-muted-foreground hidden sm:inline">
                            ⚙️ Brand & Reff di <span className="font-medium text-foreground">Settings</span>
                        </span>
                    </div>

                    {/* Grup 2: Galeri Wallpaper Kustom */}
                    <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-border/20">
                        <span className="text-xs font-semibold text-muted-foreground mr-1 flex items-center gap-1">
                            <span>🖼️</span>
                            <span>Wallpaper:</span>
                        </span>

                        {/* Opsi Polos (Gunakan Warna Tema Saja) */}
                        <button
                            type="button"
                            onClick={() => {
                                hasUserModifiedBgRef.current = true
                                setIsCustomBgActive(false)
                                saveShareSettings({ isCustomBg: false })
                            }}
                            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition-all ${
                                !isCustomBgActive
                                    ? 'border-primary bg-primary/20 text-foreground font-bold shadow-xs ring-1 ring-primary/50'
                                    : 'border-border/60 bg-muted/20 text-muted-foreground hover:text-foreground hover:border-border'
                            }`}
                            title="Gunakan latar belakang warna solid/gradien dari tema di atas"
                        >
                            <span>🚫</span>
                            <span>Warna Tema Polos</span>
                        </button>

                        {imageBgList.map((bgItem) => {
                            const isSelected = isCustomBgActive && selectedCustomBgId === bgItem.id
                            return (
                                <button
                                    key={bgItem.id}
                                    type="button"
                                    onClick={() => {
                                        hasUserModifiedBgRef.current = true
                                        setSelectedCustomBgId(bgItem.id)
                                        setIsCustomBgActive(true)
                                        const px = bgItem.bgPosX ?? bgItem.posX ?? 50
                                        const py = bgItem.bgPosY ?? bgItem.posY ?? 50
                                        saveShareSettings({
                                            customBgId: bgItem.id,
                                            isCustomBg: true,
                                            customBgMediaType: 'image',
                                            customBgUrl: bgItem.dataUrl,
                                            bgPosX: px,
                                            bgPosY: py
                                        })
                                    }}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium border transition-all ${
                                        isSelected
                                            ? 'border-primary bg-primary/20 text-foreground font-bold shadow-xs ring-1 ring-primary/50'
                                            : 'border-border/60 bg-muted/20 text-muted-foreground hover:text-foreground hover:border-border'
                                    }`}
                                >
                                    <img
                                        src={bgItem.dataUrl}
                                        alt={bgItem.name}
                                        className="w-4 h-4 rounded object-cover border border-white/20"
                                    />
                                    <span className="truncate max-w-[100px]">{bgItem.name}</span>
                                </button>
                            )
                        })}

                        {/* Hidden input file untuk upload */}
                        <input
                            ref={uploadBgModalInputRef}
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                                void handleUploadNewBg(e.target.files?.[0])
                                if (uploadBgModalInputRef.current) uploadBgModalInputRef.current.value = ''
                            }}
                            className="hidden"
                        />

                        {/* Tombol Upload Cepat Langsung di Modal */}
                        <button
                            type="button"
                            onClick={() => uploadBgModalInputRef.current?.click()}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-dashed border-border bg-muted/30 text-muted-foreground hover:text-primary hover:border-primary/60 transition-all"
                            title="Upload gambar wallpaper baru ke koleksi Anda"
                        >
                            <span>+ Upload BG</span>
                        </button>
                    </div>

                    {uploadBgError && (
                        <p className="text-xs text-destructive" role="alert">
                            {uploadBgError}
                        </p>
                    )}

                    <div className="text-[11px] text-muted-foreground/80 italic flex items-center gap-1">
                        <span>💡</span>
                        <span>
                            {isCustomBgActive
                                ? `Wallpaper kustom aktif. Skema warna '${bg.label}' mengatur warna aksen PnL & teks.`
                                : `Menggunakan latar belakang warna murni '${bg.label}'.`}
                        </span>
                    </div>
                </div>

                {/* ── TOGGLE OPTIONS & CATATAN TRADER ── */}
                <div className="border-t border-border/40 px-2 pt-2.5 flex flex-col gap-2.5">
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                        {([
                            { label: 'Profil Trader', checked: showProfile, setter: setShowProfile, disabled: false },
                            { label: 'Watermark', checked: showWatermark, setter: setShowWatermark, disabled: false },
                            { label: 'Kurva Equity', checked: showChart, setter: setShowChart, disabled: false },
                            {
                                label: hidePnl ? 'Sembunyikan Nominal ($) (Hide USD)' : 'Sembunyikan Nominal ($)',
                                checked: hideNominal || hidePnl,
                                setter: setHideNominal,
                                disabled: hidePnl
                            },
                            { label: 'Kode Referral', checked: showReferral, setter: setShowReferral, disabled: false },
                        ]).map(({ label, checked, setter, disabled }) => (
                            <label
                                key={label}
                                className={cn(
                                    'flex items-center gap-1.5 text-xs select-none',
                                    disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                                )}
                            >
                                <span
                                    className="inline-flex items-center justify-center rounded w-4 h-4 flex-shrink-0 transition-colors"
                                    style={{
                                        background: checked ? accent : 'transparent',
                                        border: `1.5px solid ${checked ? accent : 'rgba(148,163,184,0.5)'}`,
                                    }}
                                    onClick={() => {
                                        if (!disabled) setter(!checked)
                                    }}
                                >
                                    {checked && (
                                        <svg viewBox="0 0 12 12" width="10" height="10" fill="none">
                                            <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                        </svg>
                                    )}
                                </span>
                                <span className="text-foreground font-medium">{label}</span>
                            </label>
                        ))}
                    </div>

                    {/* Baris Input Label Periode & Catatan Trader */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">Label Periode:</span>
                            <input
                                type="text"
                                value={periodLabel}
                                onChange={(e) => setPeriodLabel(e.target.value)}
                                placeholder="All-Time Performance"
                                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1 text-xs text-foreground focus:border-primary focus:outline-none"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">Catatan/Quote:</span>
                            <input
                                type="text"
                                value={customTraderNote}
                                onChange={(e) => setCustomTraderNote(e.target.value)}
                                placeholder="Contoh: Disiplin pada trading plan..."
                                className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1 text-xs text-foreground focus:border-primary focus:outline-none"
                            />
                        </div>
                    </div>
                </div>

                {/* ── INFO PORTOFOLIO / FOOTER KONTROL ── */}
                <div className="flex items-center justify-between gap-3 px-3 py-2 border-t border-border/40 bg-card/20 rounded-lg">
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                            Portofolio: Semua Akun / Multi-Exchange
                        </span>
                        {showReferral && activeReferral && (
                            <span className="text-[11px] font-semibold text-sky-400 ml-1">
                                (Kode Reff: {activeReferral})
                            </span>
                        )}
                    </div>

                    <div className="text-xs text-muted-foreground">
                        Trader: <span className="font-semibold text-foreground">{traderHandle}</span>
                    </div>
                </div>

                {/* ── FOLDER DEFAULT EKSPOR ── */}
                <ExportFolderBar
                    folderState={exportFolderState}
                    onSaveAs={() => void handleDownload('save_as')}
                    saveAsDisabled={downloading}
                    savedLocation={lastSavedLocation}
                    folderUnavailableError={folderError}
                    onClearError={() => setFolderError(null)}
                />

                {/* ── ACTION BUTTONS ── */}
                <div className="flex items-center justify-between gap-3 px-2 py-2 border-t border-border/40">
                    {[
                        {
                            icon: (
                                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
                                    <path d="M4 14l6 6 6-6" />
                                    <path d="M10 3v17" />
                                    <path d="M2 17v1a2 2 0 002 2h12a2 2 0 002-2v-1" />
                                </svg>
                            ),
                            label: downloading ? 'Menyimpan...' : 'Save PNG (HQ)',
                            onClick: () => void handleDownload(),
                            disabled: downloading
                        },
                        {
                            icon: (
                                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
                                    <rect x="9" y="9" width="13" height="13" rx="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                            ),
                            label: copied ? 'Tersalin!' : 'Copy Image',
                            onClick: () => {
                                void handleCopy()
                            },
                            disabled: false
                        },
                        ...(isAndroidApp()
                            ? [
                                  {
                                      icon: (
                                          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
                                              <circle cx="18" cy="5" r="3" />
                                              <circle cx="6" cy="12" r="3" />
                                              <circle cx="18" cy="19" r="3" />
                                              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                                              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                                          </svg>
                                      ),
                                      label: 'Bagikan PNG',
                                      onClick: () => {
                                          void (async () => {
                                              const spec = buildCurrentSpec()
                                              const filename = `Analytics-${periodLabel.replace(/\s+/g, '-')}-${Date.now()}.png`
                                              const res = await exportCardMedia({
                                                  spec,
                                                  format: 'png',
                                                  filename,
                                                  wallpaperMediaElement: isCustomBgActive ? customBgImgRef.current : null
                                              })
                                              await shareMediaFile(res.filename, 'Laporan Performa nitirekso', res.blob)
                                          })()
                                      },
                                      disabled: false
                                  }
                              ]
                            : []),
                        {
                            icon: (
                                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                                    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                                </svg>
                            ),
                            label: 'Share Twitter / X',
                            onClick: handleTwitterShare,
                            disabled: false
                        }
                    ].map(({ icon, label, onClick, disabled }) => (
                        <button
                            key={label}
                            type="button"
                            onClick={onClick}
                            disabled={disabled}
                            className="flex flex-1 flex-col items-center gap-1 py-2 text-foreground/85 hover:text-foreground transition-all rounded-xl hover:bg-muted/40 disabled:opacity-50"
                        >
                            <div
                                className="flex h-9 w-9 items-center justify-center rounded-full transition-transform hover:scale-105"
                                style={{ background: 'rgba(255, 255, 255, 0.08)', color: accent }}
                            >
                                {icon}
                            </div>
                            <span className="text-[11px] font-medium leading-tight">{label}</span>
                        </button>
                    ))}
                </div>
            </div>
        </Modal>
    )
}
