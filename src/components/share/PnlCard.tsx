import { useEffect, useMemo, useRef } from 'react'
import type { ExecutionGrade, TradeDetail } from '@shared/domain'
import { formatDate, formatDateTime, formatPercent, formatPnl, formatPrice, formatR } from '../../lib/format'
import {
    getPlayableMediaUrl,
    type BgDimmingDirection,
    type BgTemplate,
    type ExchangeName
} from '../../lib/shareSettings'
import { nitireksoLogo } from '../../lib/exchangeAssets'
import { useHidePnl } from '../../hooks/useHidePnl'
import { useI18n } from '../../lib/i18n'
import {
    formatEmotionLabel,
    formatShareNoteText,
    getExecutionGradeColor,
    getGradientDimmingStyle,
    SHARE_FONT_MONO,
    SHARE_FONT_SANS,
    type CardRenderSpec,
    type SingleTradeData
} from '../../lib/share'

export interface PnlCardProps {
    /**
     * Spesifikasi render kanvas independen (opsional).
     * Jika disediakan, properti visual kartu diekstrak langsung dari spec ini
     * untuk mencegah terjadinya data clumping.
     */
    spec?: CardRenderSpec

    // Props granular / backwards-compatible
    trade?: TradeDetail
    bg?: BgTemplate
    accent?: string
    roiPercent?: number
    duration?: string
    leverage?: number
    selectedExchange?: ExchangeName
    traderHandle?: string
    brandTitle?: string
    brandSubtitle?: string
    activeLogoUrl?: string | null
    activeReferral?: string
    avatarUrl?: string | null
    isCustomBgActive?: boolean
    customBgUrl?: string | null
    customBgMediaType?: 'image' | 'video'
    bgDimming?: number
    bgDimmingDirection?: BgDimmingDirection
    bgPosX?: number
    bgPosY?: number
    videoRef?: React.RefObject<HTMLVideoElement | null>
    showSide?: boolean
    showPnl?: boolean
    showRoi?: boolean
    showTradeTimes?: boolean
    showProfile?: boolean
    showWatermark?: boolean
    showDuration?: boolean
    showPlan?: boolean
    plannedStop?: number | null
    plannedTarget?: number | null
    plannedRr?: number | null
    setupTag?: string | null
    executionGrade?: ExecutionGrade | null
    emotionTag?: string | null
    showSetup?: boolean
    showGrade?: boolean
    showEmotion?: boolean
    showReferral?: boolean
    showThesis?: boolean
    customThesis?: string
    showReview?: boolean
    customReview?: string
    showFullText?: boolean
}

export function PnlCard(props: PnlCardProps) {
    const { spec } = props
    const singleData = spec && spec.variant === 'pnl-single' ? (spec.data as SingleTradeData) : null
    const theme = spec?.theme
    const branding = spec?.branding
    const privacy = spec?.privacy

    const tradeSymbol = props.trade?.trade?.symbol ?? singleData?.symbol ?? 'UNKNOWN'
    const tradeDirection = (props.trade?.trade?.direction ?? singleData?.direction ?? 'LONG').toUpperCase()
    const tradeLeverage = props.leverage ?? singleData?.leverage ?? props.trade?.trade?.leverage ?? 1
    const tradeRealizedPnl = props.trade?.trade?.realizedPnl ?? singleData?.realizedPnl ?? 0
    const tradeEntryPrice = props.trade?.trade?.entryPrice ?? singleData?.entryPrice ?? 0
    const tradeExitPrice = props.trade?.trade?.exitPrice ?? singleData?.exitPrice ?? 0
    const tradeEntryTime = props.trade?.trade?.entryTime ?? singleData?.entryTime ?? null
    const tradeExitTime = props.trade?.trade?.exitTime ?? singleData?.exitTime ?? null
    const tradeRMultiple = props.trade?.rMultiple !== undefined ? props.trade.rMultiple : (singleData?.rMultiple ?? null)

    const brandTitle = props.brandTitle ?? branding?.brandTitle ?? 'NITIREKSO'
    const brandSubtitle = props.brandSubtitle ?? branding?.brandSubtitle ?? 'Trading Journal'
    const traderHandle = props.traderHandle ?? branding?.traderHandle ?? '@trader'
    const selectedExchange = props.selectedExchange ?? (branding?.exchange as ExchangeName) ?? 'MEXC'
    const activeReferral = props.activeReferral ?? branding?.referralCode ?? ''
    const activeLogoUrl = props.activeLogoUrl ?? null
    const avatarUrl = props.avatarUrl ?? null

    const isProfit = tradeRealizedPnl >= 0
    const accent = props.accent ?? (isProfit ? (theme?.accentProfit || '#38bdf8') : (theme?.accentLoss || '#f43f5e'))
    const roiPercent = props.roiPercent ?? singleData?.roiPercent ?? 0
    const duration = props.duration ?? singleData?.duration ?? '—'

    const isCustomBgActive = props.isCustomBgActive ?? Boolean(theme?.isCustom || theme?.customMedia)
    const customBgUrl = props.customBgUrl ?? null
    const customBgMediaType = props.customBgMediaType ?? 'image'
    const bgDimming = props.bgDimming ?? theme?.dimming ?? 0
    const bgDimmingDirection = props.bgDimmingDirection ?? theme?.dimmingDirection ?? 'uniform'
    const bgPosX = props.bgPosX ?? theme?.mediaPosX ?? 50
    const bgPosY = props.bgPosY ?? theme?.mediaPosY ?? 50
    const videoRef = props.videoRef

    const showSide = props.showSide ?? singleData?.showSide ?? true
    const showPnl = props.showPnl ?? singleData?.showPnl ?? true
    const showRoi = props.showRoi ?? singleData?.showRoi ?? true
    const showTradeTimes = props.showTradeTimes ?? singleData?.showTradeTimes ?? true
    const showProfile = props.showProfile ?? branding?.showProfile ?? true
    const showWatermark = props.showWatermark ?? branding?.showWatermark ?? true
    const showDuration = props.showDuration ?? singleData?.showDuration ?? true
    const showPlan = props.showPlan ?? singleData?.showPlan ?? false
    const plannedStop = props.plannedStop !== undefined ? props.plannedStop : (singleData?.plannedStop ?? null)
    const plannedTarget = props.plannedTarget !== undefined ? props.plannedTarget : (singleData?.plannedTarget ?? null)
    const plannedRr = props.plannedRr !== undefined ? props.plannedRr : (singleData?.plannedRr ?? null)
    const setupTag = props.setupTag !== undefined ? props.setupTag : (singleData?.setupTag ?? null)
    const executionGrade = props.executionGrade !== undefined ? props.executionGrade : ((singleData?.executionGrade as ExecutionGrade) ?? null)
    const emotionTag = props.emotionTag !== undefined ? props.emotionTag : (singleData?.emotionTag ?? null)
    const showSetup = props.showSetup ?? singleData?.showSetup ?? true
    const showGrade = props.showGrade ?? singleData?.showGrade ?? true
    const showEmotion = props.showEmotion ?? singleData?.showEmotion ?? true
    const showReferral = props.showReferral ?? branding?.showReferral ?? true
    const showThesis = props.showThesis ?? singleData?.showThesis ?? true
    const customThesis = props.customThesis ?? singleData?.thesis ?? ''
    const showReview = props.showReview ?? singleData?.showReview ?? true
    const customReview = props.customReview ?? singleData?.review ?? ''
    const showFullText = props.showFullText ?? singleData?.showFullText ?? false

    const toMs = (val: unknown): number => {
        if (typeof val === 'number') return val
        if (val instanceof Date) return val.getTime()
        if (typeof val === 'string') {
            const parsed = Date.parse(val)
            if (!isNaN(parsed)) return parsed
        }
        return 0
    }

    const entryTimeMs = toMs(tradeEntryTime)
    const exitTimeMs = toMs(tradeExitTime)

    const bg: BgTemplate = props.bg ?? {
        id: theme?.id || 'dark',
        label: theme?.label || 'Dark',
        bg: theme?.bg || 'linear-gradient(135deg, #0d1117 0%, #0a0e1a 50%, #060912 100%)',
        border: theme?.border || 'rgba(255, 255, 255, 0.08)',
        accentProfit: theme?.accentProfit || '#38bdf8',
        accentLoss: theme?.accentLoss || '#f43f5e',
        textSub: theme?.textSub || 'rgba(255, 255, 255, 0.55)',
        isTransparent: Boolean(theme?.isTransparent),
        isCustom: theme?.isCustom,
    }

    const { hidePnl: hookHidePnl } = useHidePnl()
    const { t } = useI18n()
    const hidePnl = privacy?.hideNominal ?? hookHidePnl
    const isTransparentMode = !isCustomBgActive && bg.isTransparent
    const hasReferralDisplay = showReferral && !!activeReferral.trim()
    const isShort = tradeDirection === 'SHORT'
    const formattedThesis = useMemo(
        () => formatShareNoteText(customThesis, showFullText),
        [customThesis, showFullText]
    )
    const formattedReview = useMemo(
        () => formatShareNoteText(customReview, showFullText),
        [customReview, showFullText]
    )

    const playableBgUrl = useMemo(() => {
        return getPlayableMediaUrl(customBgUrl, customBgMediaType) || customBgUrl
    }, [customBgUrl, customBgMediaType])

    // Jaga pemutaran video DOM agar selalu berputar secara looping dan muted
    const localVideoRef = useRef<HTMLVideoElement | null>(null)
    useEffect(() => {
        const vid = localVideoRef.current
        if (!vid || customBgMediaType !== 'video') return
        vid.muted = true
        vid.defaultMuted = true
        vid.playsInline = true
        vid.loop = true

        const tryPlay = () => {
            if (vid.paused) {
                void vid.play().catch((err) => {
                    console.log('[PnlCard] Autoplay dicegah browser, menunggu interaksi pengguna:', err)
                })
            }
        }

        vid.addEventListener('canplay', tryPlay)
        vid.addEventListener('loadeddata', tryPlay)
        vid.addEventListener('loadedmetadata', tryPlay)
        tryPlay()

        return () => {
            vid.removeEventListener('canplay', tryPlay)
            vid.removeEventListener('loadeddata', tryPlay)
            vid.removeEventListener('loadedmetadata', tryPlay)
        }
    }, [playableBgUrl, customBgMediaType])

    return (
        <div
            className="relative overflow-hidden transition-all duration-200 select-none"
            style={{
                borderRadius: 20,
                padding: '24px 28px 20px',
                fontFamily: SHARE_FONT_SANS,
                background: isCustomBgActive
                    ? 'transparent'
                    : isTransparentMode
                        ? 'linear-gradient(135deg, rgba(15, 23, 42, 0.88) 0%, rgba(10, 15, 30, 0.92) 100%)'
                        : bg.bg,
                border: isTransparentMode ? `1.5px solid ${accent}66` : `1px solid ${bg.border}`,
                boxShadow: isTransparentMode ? `0 8px 32px rgba(0, 0, 0, 0.5), 0 0 24px ${accent}22` : '0 12px 36px rgba(0, 0, 0, 0.35)',
            }}
        >
            {/* Custom Image or Video Background */}
            {isCustomBgActive && customBgUrl && (
                <>
                    {customBgMediaType === 'video' ? (
                        <video
                            ref={(el) => {
                                localVideoRef.current = el
                                if (videoRef && 'current' in videoRef) {
                                    ;(videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el
                                }
                            }}
                            src={playableBgUrl || ''}
                            className="pointer-events-none absolute inset-0 w-full h-full object-cover"
                            muted
                            loop
                            autoPlay
                            playsInline
                            style={{
                                objectPosition: `${bgPosX}% ${bgPosY}%`,
                            }}
                        />
                    ) : (
                        <img
                            src={playableBgUrl || ''}
                            alt="Custom Background"
                            className="pointer-events-none absolute inset-0 w-full h-full object-cover"
                            style={{
                                objectPosition: `${bgPosX}% ${bgPosY}%`,
                            }}
                        />
                    )}
                    {/* Lapisan Dimming Fleksibel Menggunakan CSS Gradient Modern */}
                    <div
                        className="pointer-events-none absolute inset-0 transition-all duration-150"
                        style={getGradientDimmingStyle(bgDimming, bgDimmingDirection)}
                    />
                </>
            )}

            <div className="relative z-10 flex flex-col gap-4">
                {/* Header: Identitas Brand + Exchange & Referral (tanpa tumpukan capsule pill) */}
                <div
                    className="flex items-start justify-between gap-4 pb-3 border-b"
                    style={{ borderColor: 'rgba(255, 255, 255, 0.10)' }}
                >
                    <div>
                        <div className="text-base font-bold tracking-tight text-white">
                            {brandTitle}
                        </div>
                        <div className="text-xs font-normal mt-0.5" style={{ color: bg.textSub }}>
                            {brandSubtitle}
                        </div>
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                        {activeLogoUrl ? (
                            <img
                                src={activeLogoUrl}
                                alt={selectedExchange}
                                className="h-5 max-w-[100px] object-contain"
                            />
                        ) : (
                            <div className="text-xs font-semibold tracking-wide text-white/90">
                                {selectedExchange}
                            </div>
                        )}
                        {hasReferralDisplay && (
                            <div
                                className="text-[11px] font-normal"
                                style={{ fontFamily: SHARE_FONT_MONO, color: bg.textSub }}
                            >
                                {t('share.card.ref')}: {activeReferral}
                            </div>
                        )}
                    </div>
                </div>

                {/* Info Trade: Pair + Direction/Leverage + Metadata Inline */}
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-2xl font-bold text-white tracking-tight">
                            {tradeSymbol}
                        </span>
                        {showSide && (
                            <span
                                className="inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded"
                                style={{
                                    fontFamily: SHARE_FONT_MONO,
                                    backgroundColor: `${accent}20`,
                                    color: accent,
                                    border: `1px solid ${accent}40`,
                                }}
                            >
                                <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                                    {isShort
                                        ? <polygon points="4,7 7.5,1 0.5,1" />
                                        : <polygon points="4,1 7.5,7 0.5,7" />}
                                </svg>
                                <span>{tradeDirection} {tradeLeverage}X</span>
                            </span>
                        )}
                    </div>

                    {/* Journal Meta Row (tanpa emoji dan tanpa capsule pill) */}
                    {((showSetup && setupTag) || (showGrade && executionGrade) || (showEmotion && emotionTag)) && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-white/80">
                            {showSetup && setupTag && (
                                <span>
                                    <span style={{ color: bg.textSub }}>{t('share.card.setup')}: </span>
                                    <strong className="font-semibold text-white">{setupTag}</strong>
                                </span>
                            )}
                            {showSetup && setupTag && ((showGrade && executionGrade) || (showEmotion && emotionTag)) && (
                                <span className="text-white/25" aria-hidden="true">/</span>
                            )}
                            {showGrade && executionGrade && (
                                <span
                                    className="font-semibold"
                                    style={{
                                        color: getExecutionGradeColor(executionGrade),
                                    }}
                                >
                                    {t('share.card.grade')} {executionGrade}
                                </span>
                            )}
                            {showGrade && executionGrade && showEmotion && emotionTag && (
                                <span className="text-white/25" aria-hidden="true">/</span>
                            )}
                            {showEmotion && emotionTag && (
                                <span>
                                    <span style={{ color: bg.textSub }}>{t('share.card.state')}: </span>
                                    <span className="font-normal text-white/90">{formatEmotionLabel(emotionTag)}</span>
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {/* Hero Stat: ROI % (Monospace Tabular) */}
                {showRoi && (
                    <div className="my-0.5">
                        <div
                            className="text-5xl font-bold tracking-tight leading-none overflow-hidden text-ellipsis whitespace-nowrap tabular-nums"
                            style={{ color: accent, fontFamily: SHARE_FONT_MONO }}
                        >
                            {formatPercent(roiPercent)}
                        </div>
                    </div>
                )}

                {/* Nominal PnL (USDT) + R-Multiple Inline */}
                {showPnl && (
                    <div
                        className="-mt-1 flex items-baseline gap-2.5 tabular-nums"
                        style={{ fontFamily: SHARE_FONT_MONO }}
                    >
                        <span className="text-lg font-bold tracking-tight text-white/95">
                            {hidePnl ? '••••' : `${formatPnl(tradeRealizedPnl)} USDT`}
                        </span>
                        {tradeRMultiple !== null && tradeRMultiple !== undefined && (
                            <span
                                className="text-sm font-semibold"
                                style={{
                                    color: tradeRMultiple > 0
                                        ? bg.accentProfit
                                        : tradeRMultiple < 0
                                            ? bg.accentLoss
                                            : '#94a3b8'
                                }}
                            >
                                · {formatR(tradeRMultiple)}
                            </span>
                        )}
                    </div>
                )}

                {/* Data Grid: 4 Kolom (Monospace Tabular) */}
                <div
                    className="grid grid-cols-4 gap-2 py-2.5 border-t border-b"
                    style={{ borderColor: 'rgba(255, 255, 255, 0.10)' }}
                >
                    <div>
                        <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                            {t('share.card.entry')}
                        </div>
                        <div className="text-xs font-semibold text-white truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                            {formatPrice(tradeEntryPrice)}
                        </div>
                        {showTradeTimes && entryTimeMs > 0 && (
                            <div className="text-[10px] mt-0.5 leading-tight truncate" style={{ color: bg.textSub }}>
                                {formatDateTime(entryTimeMs)}
                            </div>
                        )}
                    </div>
                    <div>
                        <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                            {t('share.card.exit')}
                        </div>
                        <div className="text-xs font-semibold text-white truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                            {formatPrice(tradeExitPrice)}
                        </div>
                        {showTradeTimes && (
                            <div className="text-[10px] mt-0.5 leading-tight truncate" style={{ color: bg.textSub }}>
                                {exitTimeMs > 0 ? formatDateTime(exitTimeMs) : t('share.card.openPosition')}
                            </div>
                        )}
                    </div>
                    <div>
                        <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                            {t('share.card.duration')}
                        </div>
                        <div className="text-xs font-semibold text-white truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                            {showDuration ? duration : '-'}
                        </div>
                    </div>
                    <div>
                        <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                            R-Multiple
                        </div>
                        <div
                            className="text-xs font-semibold truncate tabular-nums"
                            style={{
                                fontFamily: SHARE_FONT_MONO,
                                color: tradeRMultiple !== null && tradeRMultiple !== undefined
                                    ? (tradeRMultiple > 0 ? bg.accentProfit : tradeRMultiple < 0 ? bg.accentLoss : '#ffffff')
                                    : '#ffffff',
                            }}
                        >
                            {tradeRMultiple !== null && tradeRMultiple !== undefined ? formatR(tradeRMultiple) : '-'}
                        </div>
                    </div>
                </div>

                {/* Planned Risk Strip (tanpa kotak border berat) */}
                {showPlan && (
                    <div className="grid grid-cols-3 gap-2 -mt-1">
                        <div>
                            <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                                Plan SL
                            </div>
                            <div className="text-xs font-semibold text-rose-400 truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                                {plannedStop !== null ? formatPrice(plannedStop) : '-'}
                            </div>
                        </div>
                        <div>
                            <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                                Plan TP
                            </div>
                            <div className="text-xs font-semibold text-emerald-400 truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                                {plannedTarget !== null ? formatPrice(plannedTarget) : '-'}
                            </div>
                        </div>
                        <div>
                            <div className="text-[11px] font-normal mb-0.5" style={{ color: bg.textSub }}>
                                Plan R:R
                            </div>
                            <div className="text-xs font-semibold text-sky-400 truncate tabular-nums" style={{ fontFamily: SHARE_FONT_MONO }}>
                                {plannedRr !== null ? `1 : ${plannedRr.toFixed(2)}` : '-'}
                            </div>
                        </div>
                    </div>
                )}

                {/* Trade Thesis Editorial Block (tanpa emoji, tanpa italic, garis aksen kiri) */}
                {showThesis && formattedThesis && (
                    <div
                        className="pl-3.5 border-l-2 space-y-1"
                        style={{ borderColor: accent }}
                    >
                        <div className="text-[11px] font-semibold tracking-wide" style={{ color: accent }}>
                            {t('share.card.thesis')}
                        </div>
                        <p
                            className={
                                !showFullText
                                    ? "text-xs text-white/85 leading-relaxed font-normal line-clamp-4"
                                    : "text-xs text-white/85 leading-relaxed font-normal whitespace-pre-wrap"
                            }
                        >
                            {formattedThesis}
                        </p>
                    </div>
                )}

                {/* Post-Trade Review Editorial Block */}
                {showReview && formattedReview && (
                    <div className="pl-3.5 border-l-2 border-sky-400/70 space-y-1">
                        <div className="text-[11px] font-semibold tracking-wide text-sky-300">
                            {t('share.card.review')}
                        </div>
                        <p
                            className={
                                !showFullText
                                    ? "text-xs text-white/80 leading-relaxed line-clamp-3"
                                    : "text-xs text-white/80 leading-relaxed whitespace-pre-wrap"
                            }
                        >
                            {formattedReview}
                        </p>
                    </div>
                )}

                {/* Footer: Trader Profile & Watermark */}
                {(showProfile || showWatermark) && (
                    <div
                        className="flex items-center justify-between pt-2 border-t mt-1"
                        style={{ borderColor: 'rgba(255, 255, 255, 0.08)' }}
                    >
                        {showProfile && (
                            <div className="flex items-center gap-2">
                                {avatarUrl ? (
                                    <img
                                        src={avatarUrl}
                                        alt="Avatar"
                                        className="w-7 h-7 rounded-full object-cover border"
                                        style={{ borderColor: accent }}
                                    />
                                ) : (
                                    <div
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white border"
                                        style={{ backgroundColor: `${accent}33`, borderColor: accent }}
                                    >
                                        {traderHandle.replace('@', '').slice(0, 2).toUpperCase() || 'TR'}
                                    </div>
                                )}
                                <div>
                                    <div className="text-xs font-bold text-white leading-tight">
                                        {traderHandle}
                                    </div>
                                    <div className="text-[10px]" style={{ color: bg.textSub }}>
                                        {formatDate(exitTimeMs || Date.now())}
                                    </div>
                                </div>
                            </div>
                        )}

                        {showWatermark && (
                            <div className="flex items-center gap-2.5 ml-auto">
                                <img
                                    src={nitireksoLogo}
                                    alt="nitirekso logo"
                                    className="w-8 h-8 rounded-lg object-contain shadow-xs bg-black/20 p-0.5 border border-white/10"
                                />
                                <div className="text-[11px] text-left leading-tight" style={{ color: bg.textSub }}>
                                    <div className="font-bold text-white/90">nitirekso</div>
                                    <div>Trading Journal</div>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
