/**
 * Mesin Perenderan Kanvas Kartu Visual Mandiri (Card Canvas Engine) Nitirekso.
 *
 * Mengonsolidasikan komputasi tata letak grafis 2D, pembungkusan teks dinamis,
 * penskalaan font adaptif, gradien pencahayaan, lencana eksekusi, logo bursa,
 * dan watermark merek ke dalam deep module murni tanpa ketergantungan pada React.
 */

import {
    formatDate,
    formatDateTime,
    formatDuration,
    formatPercent,
    formatPnl,
    formatPrice,
    formatR
} from '../format'
import { translate } from '../i18n'
import type { BgDimmingDirection } from '../shareSettings'
import { computeDimmingOpacities } from './dimming-style'
import { SHARE_FONT_MONO, SHARE_FONT_SANS } from './fonts'
import { formatEmotionLabel, formatShareNoteText, getExecutionGradeColor } from './text-format'
import type {
    CardLayoutResult,
    CardRenderSpec,
    PortfolioSummaryData,
    SingleTradeData
} from './types'

// ---------------------------------------------------------------------------
// Helper Pemecah Teks Kanvas (Dynamic Word-Wrap)
// ---------------------------------------------------------------------------

/**
 * Memecah teks panjang menjadi beberapa baris yang sesuai dengan lebar maksimum kanvas.
 * Tidak memotong kata di tengah huruf, menjaga spasi dan keterbacaan tipografi.
 */
export function wrapCanvasText(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number
): string[] {
    const trimmed = text.trim()
    if (!trimmed) return []

    const words = trimmed.split(/\s+/)
    const lines: string[] = []
    let currentLine = ''

    for (const word of words) {
        const testLine = currentLine ? `${currentLine} ${word}` : word
        const metrics = ctx.measureText(testLine)
        if (metrics.width > maxWidth && currentLine) {
            lines.push(currentLine)
            currentLine = word
        } else {
            currentLine = testLine
        }
    }
    if (currentLine) {
        lines.push(currentLine)
    }
    return lines
}

// ---------------------------------------------------------------------------
// Helper Penskalaan Font Otomatis (Auto Font Scaling)
// ---------------------------------------------------------------------------

/**
 * Menghitung ukuran font terbesar yang pas di dalam maxWidth tanpa terpotong.
 */
export function scaleTextToFit(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    initialFontSize: number,
    minFontSize = 24,
    fontSpec = `bold {size}px ${SHARE_FONT_MONO}`
): number {
    let size = initialFontSize
    while (size > minFontSize) {
        ctx.font = fontSpec.replace('{size}', `${size}`)
        const measured = ctx.measureText(text).width
        if (measured <= maxWidth) {
            return size
        }
        size -= 2
    }
    return minFontSize
}

// ---------------------------------------------------------------------------
// Helper Pencahayaan & Dimming Gradien Kanvas
// ---------------------------------------------------------------------------

/**
 * Menerapkan efek redup (dimming) dan gradien directional pada seluruh area kanvas.
 */
export function applyCanvasDimming(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    bgDimming: number,
    direction: BgDimmingDirection = 'uniform'
): void {
    const { baseOpacity, darkOpacity, lightOpacity } = computeDimmingOpacities(bgDimming)

    switch (direction) {
        case 'top-right': {
            const grad = ctx.createLinearGradient(0, H, W, 0)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(0.45, `rgba(0, 0, 0, ${baseOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'top-left': {
            const grad = ctx.createLinearGradient(W, H, 0, 0)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(0.45, `rgba(0, 0, 0, ${baseOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'bottom-right': {
            const grad = ctx.createLinearGradient(0, 0, W, H)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(0.45, `rgba(0, 0, 0, ${baseOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'bottom-left': {
            const grad = ctx.createLinearGradient(W, 0, 0, H)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(0.45, `rgba(0, 0, 0, ${baseOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'left': {
            const grad = ctx.createLinearGradient(W, 0, 0, 0)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'right': {
            const grad = ctx.createLinearGradient(0, 0, W, 0)
            grad.addColorStop(0, `rgba(0, 0, 0, ${darkOpacity})`)
            grad.addColorStop(1, `rgba(0, 0, 0, ${lightOpacity})`)
            ctx.fillStyle = grad
            break
        }
        case 'uniform':
        default: {
            ctx.fillStyle = `rgba(0, 0, 0, ${baseOpacity})`
            break
        }
    }
    ctx.fillRect(0, 0, W, H)
}

// ---------------------------------------------------------------------------
// Helper Konversi Timestamp Aman
// ---------------------------------------------------------------------------

function normalizeTimestamp(value: unknown): number {
    if (typeof value === 'number') return value
    if (value instanceof Date) return value.getTime()
    if (typeof value === 'string') {
        const parsed = Date.parse(value)
        if (!isNaN(parsed)) return parsed
    }
    return 0
}

// ---------------------------------------------------------------------------
// Mesin Utama Perenderan Kanvas Kartu (CardCanvasEngine)
// ---------------------------------------------------------------------------

export class CardCanvasEngine {
    /**
     * Menghitung tata letak geometris kartu dan batas dimensi secara deterministik.
     */
    measureLayout(spec: CardRenderSpec, customCtx?: CanvasRenderingContext2D): CardLayoutResult {
        const aspect = spec.aspect || 'original'
        const isSingle = spec.variant === 'pnl-single'
        const singleData = isSingle ? (spec.data as SingleTradeData) : null
        const portfolioData = !isSingle ? (spec.data as PortfolioSummaryData) : null

        let width = 1080
        let height = 1080

        switch (aspect) {
            case '16:9':
                width = 1280
                height = 720
                break
            case '1:1':
                width = 1080
                height = 1080
                break
            case '4:5':
                width = 1080
                height = 1350
                break
            case '9:16':
                width = 1080
                height = 1920
                break
            case 'original':
            default:
                width = isSingle ? 1080 : 1280
                height = isSingle ? 1080 : 720
                break
        }

        const mx = aspect === '16:9' ? 60 : 48
        const my = aspect === '16:9' ? 45 : 48
        const cardW = width - mx * 2
        const contentW = isSingle ? cardW - 104 : cardW - 60

        // Context virtual untuk pengukuran teks jika tidak disediakan
        const ctx = customCtx || this.getMeasurementContext()

        let thesisLines: string[] = []
        let thesisBoxH = 0
        let reviewLines: string[] = []
        let reviewBoxH = 0

        const isProfit = isSingle
            ? (singleData?.realizedPnl ?? 0) >= 0
            : (portfolioData?.netPnlTotal ?? 0) >= 0

        let roiFontSize = 96

        if (isSingle && singleData) {
            const measureEditorialNoteBlock = (opts: {
                rawText: string | null | undefined
                enabled: boolean
                fontSize: number
                lineHeight: number
                compactMaxLines: number
            }): { lines: string[]; boxH: number } => {
                const formatted = opts.rawText
                    ? formatShareNoteText(opts.rawText, Boolean(singleData.showFullText))
                    : ''
                if (!opts.enabled || !formatted) return { lines: [], boxH: 0 }

                ctx.font = `${opts.fontSize}px ${SHARE_FONT_SANS}`
                let lines = wrapCanvasText(ctx, formatted, contentW - 28)
                if (singleData.showFullText === false && lines.length > opts.compactMaxLines) {
                    lines = lines.slice(0, opts.compactMaxLines)
                    lines[opts.compactMaxLines - 1] = (lines[opts.compactMaxLines - 1] || '') + '…'
                }
                return { lines, boxH: 38 + lines.length * opts.lineHeight + 12 }
            }

            const thesisMeasured = measureEditorialNoteBlock({
                rawText: singleData.thesis,
                enabled: singleData.showThesis !== false,
                fontSize: 23,
                lineHeight: 34,
                compactMaxLines: 4
            })
            thesisLines = thesisMeasured.lines
            thesisBoxH = thesisMeasured.boxH

            const reviewMeasured = measureEditorialNoteBlock({
                rawText: singleData.review,
                enabled: singleData.showReview !== false,
                fontSize: 22,
                lineHeight: 32,
                compactMaxLines: 3
            })
            reviewLines = reviewMeasured.lines
            reviewBoxH = reviewMeasured.boxH

            // Perhitungan tinggi kartu dinamis (Auto Flow Y)
            const hasReferralDisplay = spec.branding?.showReferral !== false && !!spec.branding?.referralCode?.trim()
            const headerH = hasReferralDisplay ? 68 : 40
            const padTop = 52
            const padBottom = 48
            const symbolH = 48
            const roiH = singleData.showRoi !== false ? 92 : 0
            const pnlH = singleData.showPnl !== false ? 46 : 0
            const statsH = singleData.showTradeTimes ? 158 : 132
            const planBoxH = 120
            const footerH = (spec.branding?.showProfile !== false || spec.branding?.showWatermark !== false) ? 68 : 0

            const hasBadges = Boolean(
                (singleData.showSetup !== false && singleData.setupTag) ||
                (singleData.showGrade !== false && singleData.executionGrade) ||
                (singleData.showEmotion !== false && singleData.emotionTag)
            )
            const badgesH = hasBadges ? 40 : 0

            let innerH = padTop + headerH + 32 + symbolH + (hasBadges ? 16 + badgesH : 0) + 24
            if (singleData.showRoi !== false) innerH += roiH + 16
            if (singleData.showPnl !== false) innerH += pnlH + 28
            innerH += statsH
            if (singleData.showPlan) {
                innerH += 16 + planBoxH + 20
            } else {
                innerH += 28
            }
            if (thesisBoxH > 0) innerH += thesisBoxH + 20
            if (reviewBoxH > 0) innerH += reviewBoxH + 20
            if (footerH > 0) innerH += 24 + 1 + 24 + footerH
            innerH += padBottom

            if (aspect === 'original') {
                height = innerH + my * 2
            }

            // Hitung skala font ROI hero
            if (singleData.showRoi !== false) {
                const roiText = formatPercent(singleData.roiPercent ?? 0)
                roiFontSize = scaleTextToFit(ctx, roiText, contentW, 96, 40)
            }

            const cardH = aspect === 'original' ? innerH : Math.min(innerH, height - my * 2)
            const cardY = aspect === 'original' ? my : Math.max(my, (height - cardH) / 2)

            return {
                width,
                height,
                contentWidth: contentW,
                contentHeight: innerH,
                cardX: mx,
                cardY,
                cardWidth: cardW,
                cardHeight: cardH,
                thesisLines,
                thesisBoxH,
                reviewLines,
                reviewBoxH,
                roiFontSize,
                isProfit
            }
        }

        // Tata letak untuk variant 'portfolio-summary'
        const cardH = height - my * 2
        return {
            width,
            height,
            contentWidth: contentW,
            contentHeight: cardH,
            cardX: mx,
            cardY: my,
            cardWidth: cardW,
            cardHeight: cardH,
            thesisLines: [],
            thesisBoxH: 0,
            reviewLines: [],
            reviewBoxH: 0,
            roiFontSize: 44,
            isProfit
        }
    }

    /**
     * Helper statis untuk merender spesifikasi kartu langsung ke canvas.
     */
    static render(spec: CardRenderSpec, canvas: HTMLCanvasElement): CardLayoutResult {
        const engine = new CardCanvasEngine()
        return engine.render(spec, canvas)
    }

    /**
     * Merender spesifikasi kartu lengkap ke elemen HTMLCanvasElement.
     */
    render(spec: CardRenderSpec, canvas: HTMLCanvasElement): CardLayoutResult {
        const initialCtx = canvas.getContext('2d')
        const layout = this.measureLayout(spec, initialCtx || undefined)

        // Sesuaikan ukuran kanvas jika belum presisi
        if (canvas.width !== layout.width || canvas.height !== layout.height) {
            canvas.width = layout.width
            canvas.height = layout.height
        }

        const ctx = canvas.getContext('2d')
        if (!ctx) return layout

        const { width: W, height: H } = layout
        const { theme, privacy, branding } = spec
        const accent = layout.isProfit ? theme.accentProfit : theme.accentLoss
        const isTransparentMode = Boolean(theme.isTransparent)

        // 1. Gambar Lapisan Background Luar
        if (isTransparentMode) {
            ctx.clearRect(0, 0, W, H)
        } else {
            const bgGrad = ctx.createLinearGradient(0, 0, W, H)
            if (theme.isCustom && theme.bgStart && theme.bgEnd) {
                bgGrad.addColorStop(0, theme.bgStart)
                bgGrad.addColorStop(1, theme.bgEnd)
                ctx.fillStyle = bgGrad
            } else if (theme.id === 'cyberpunk') {
                const radGrad = ctx.createRadialGradient(W * 0.3, H * 0.2, 50, W * 0.5, H * 0.5, W)
                radGrad.addColorStop(0, '#1e0836')
                radGrad.addColorStop(0.6, '#0a0014')
                radGrad.addColorStop(1, '#000000')
                ctx.fillStyle = radGrad
            } else if (theme.id === 'emerald') {
                bgGrad.addColorStop(0, '#064e3b')
                bgGrad.addColorStop(0.6, '#022c22')
                bgGrad.addColorStop(1, '#020617')
                ctx.fillStyle = bgGrad
            } else if (theme.id === 'sunset') {
                bgGrad.addColorStop(0, '#2e1065')
                bgGrad.addColorStop(0.4, '#1e0a30')
                bgGrad.addColorStop(1, '#0f172a')
                ctx.fillStyle = bgGrad
            } else if (theme.id === 'obsidian') {
                bgGrad.addColorStop(0, '#18181b')
                bgGrad.addColorStop(0.6, '#09090b')
                bgGrad.addColorStop(1, '#000000')
                ctx.fillStyle = bgGrad
            } else {
                bgGrad.addColorStop(0, '#0d1117')
                bgGrad.addColorStop(0.5, '#0a0e1a')
                bgGrad.addColorStop(1, '#060912')
                ctx.fillStyle = bgGrad
            }
            ctx.fillRect(0, 0, W, H)
        }

        // 2. Custom Media (Gambar atau Video Canvas) jika disediakan
        if (theme.customMedia) {
            const media = theme.customMedia
            const mWidth = (media as HTMLImageElement).naturalWidth || (media as HTMLVideoElement).videoWidth || (media as HTMLCanvasElement).width || 1920
            const mHeight = (media as HTMLImageElement).naturalHeight || (media as HTMLVideoElement).videoHeight || (media as HTMLCanvasElement).height || 1080
            const mediaAspect = mWidth / mHeight
            const canvasAspect = W / H

            let dw = W, dh = H, dx = 0, dy = 0
            const posX = theme.mediaPosX ?? 50
            const posY = theme.mediaPosY ?? 50

            if (mediaAspect > canvasAspect) {
                dh = H
                dw = H * mediaAspect
                dx = (W - dw) * (posX / 100)
                dy = (H - dh) * (posY / 100)
            } else {
                dw = W
                dh = W / mediaAspect
                dx = (W - dw) * (posX / 100)
                dy = (H - dh) * (posY / 100)
            }

            try {
                ctx.drawImage(media, dx, dy, dw, dh)
            } catch (e) {
                console.warn('[CardCanvasEngine] Gagal menggambar custom media:', e)
            }

            if (theme.dimming && theme.dimming > 0) {
                applyCanvasDimming(ctx, W, H, theme.dimming, theme.dimmingDirection)
            }
        }

        // 3. Wadah Kartu (Container) bersih tanpa grid/glow dekoratif
        const cornerRadius = 32
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(layout.cardX, layout.cardY, layout.cardWidth, layout.cardHeight, cornerRadius)
        if (isTransparentMode) {
            ctx.fillStyle = 'rgba(11, 15, 25, 0.88)'
            ctx.strokeStyle = `${accent}66`
        } else {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
            ctx.strokeStyle = `${accent}44`
        }
        ctx.lineWidth = 1.5
        ctx.fill()
        ctx.stroke()
        ctx.restore()

        // 5. Perenderan Konten sesuai Varian
        if (spec.variant === 'portfolio-summary') {
            this.renderPortfolioSummary(ctx, layout, spec.data as PortfolioSummaryData, theme, privacy, branding, accent)
        } else {
            this.renderSingleTrade(ctx, layout, spec.data as SingleTradeData, theme, privacy, branding, accent)
        }

        return layout
    }

    /**
     * Merender kartu rincian trade individu (pnl-single).
     */
    private renderSingleTrade(
        ctx: CanvasRenderingContext2D,
        layout: CardLayoutResult,
        data: SingleTradeData,
        theme: CardRenderSpec['theme'],
        privacy: CardRenderSpec['privacy'],
        branding: CardRenderSpec['branding'],
        accent: string
    ): void {
        const { cardX, cardY, cardWidth, contentWidth, roiFontSize, thesisLines, thesisBoxH, reviewLines, reviewBoxH } = layout
        const cx = cardX + 52
        const contentW = contentWidth

        const totalContentH = layout.contentHeight
        const cardH = layout.cardHeight
        const padTop = 52
        const padBottom = 48
        const isAspect16x9 = layout.width === 1280 && layout.height === 720
        const isOverflow = isAspect16x9 || totalContentH > (cardH - padTop - padBottom)

        let scale = 1
        if (isOverflow && totalContentH > 0) {
            // Berikan batas atas target tinggi dengan margin pengaman vertikal
            const targetMaxH = cardH - 40
            if (totalContentH > targetMaxH) {
                scale = Math.min(1, targetMaxH / totalContentH)
            }
        }

        const canTransform = typeof ctx.translate === 'function' && typeof ctx.scale === 'function'
        const shouldScale = scale < 0.999 && canTransform
        if (shouldScale) {
            ctx.save()
            // Translasi dan penskalaan terpusat secara proporsional di dalam batas kartu
            const tx = (cardX + cardWidth / 2) * (1 - scale)
            const ty = cardY * (1 - scale) + (cardH - totalContentH * scale) / 2
            ctx.translate(tx, ty)
            ctx.scale(scale, scale)
        }

        const brandTitle = branding?.brandTitle?.trim() || 'NITIREKSO'
        const brandSubtitle = branding?.brandSubtitle?.trim() || 'Trading Journal'
        const traderHandle = branding?.traderHandle?.trim() || '@trader'
        const exchangeName = (branding?.exchange || 'MEXC').toUpperCase()
        const referralCode = branding?.referralCode?.trim() || ''
        const hasReferralDisplay = branding?.showReferral !== false && Boolean(referralCode)

        let curY = cardY + 52

        // A. Header: Branding & Exchange (Editorial Precision tanpa tumpukan capsule pill)
        ctx.save()
        ctx.font = `bold 30px ${SHARE_FONT_SANS}`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(brandTitle, cx, curY + 26)

        ctx.font = `400 18px ${SHARE_FONT_SANS}`
        ctx.fillStyle = theme.textSub
        ctx.fillText(brandSubtitle, cx, curY + 52)

        // Sisi Kanan Header: Logo Exchange / Label + Referral
        const rightEdgeX = cardX + cardWidth - 52
        const activeLogoImg = branding?.exchangeLogo
        let referralY = curY + 50

        if (activeLogoImg) {
            const maxLogoH = 32
            const imgW = (activeLogoImg as any).width || (activeLogoImg as any).naturalWidth
            const imgH = (activeLogoImg as any).height || (activeLogoImg as any).naturalHeight
            const logoAspect = (imgW && imgH) ? (imgW / imgH) : 2.5
            const logoW = Math.min(140, maxLogoH * logoAspect)
            const logoX = rightEdgeX - logoW
            ctx.drawImage(activeLogoImg, logoX, curY + 2, logoW, maxLogoH)
            referralY = curY + maxLogoH + 24
        } else {
            ctx.font = `600 20px ${SHARE_FONT_SANS}`
            const exW = ctx.measureText(exchangeName).width
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
            ctx.fillText(exchangeName, rightEdgeX - exW, curY + 24)
        }

        if (hasReferralDisplay) {
            const refText = `${translate('share.card.ref')}: ${referralCode}`
            ctx.font = `400 18px ${SHARE_FONT_MONO}`
            const refW = ctx.measureText(refText).width
            ctx.fillStyle = theme.textSub
            ctx.fillText(refText, rightEdgeX - refW, referralY)
        }

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(cx, curY + 68)
        ctx.lineTo(cx + contentW, curY + 68)
        ctx.stroke()
        ctx.restore()

        const headerH = hasReferralDisplay ? 68 : 40
        curY += headerH + 32

        // B. Symbol + Direction/Leverage Chip Presisi
        ctx.save()
        ctx.font = `bold 46px ${SHARE_FONT_SANS}`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(data.symbol, cx, curY + 36)

        if (data.showSide !== false) {
            const symW = ctx.measureText(data.symbol).width
            const dirStr = (data.direction || 'LONG').toUpperCase()
            const lev = data.leverage || 1
            const chipText = `${dirStr} ${lev}X`
            const chipX = cx + symW + 20
            const chipY = curY + 4

            ctx.font = `600 20px ${SHARE_FONT_MONO}`
            const textW = ctx.measureText(chipText).width
            const chipW = textW + 40
            const chipH = 34

            ctx.fillStyle = `${accent}20`
            ctx.strokeStyle = `${accent}44`
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.roundRect(chipX, chipY, chipW, chipH, 6)
            ctx.fill()
            ctx.stroke()

            ctx.fillStyle = accent
            ctx.beginPath()
            if (dirStr === 'SHORT') {
                ctx.moveTo(chipX + 18, chipY + 22)
                ctx.lineTo(chipX + 12, chipY + 12)
                ctx.lineTo(chipX + 24, chipY + 12)
            } else {
                ctx.moveTo(chipX + 18, chipY + 11)
                ctx.lineTo(chipX + 24, chipY + 21)
                ctx.lineTo(chipX + 12, chipY + 21)
            }
            ctx.closePath()
            ctx.fill()

            ctx.fillText(chipText, chipX + 30, chipY + 24)
        }
        ctx.restore()

        const symbolH = 48
        const hasBadges = Boolean(
            (data.showSetup !== false && data.setupTag) ||
            (data.showGrade !== false && data.executionGrade) ||
            (data.showEmotion !== false && data.emotionTag)
        )

        // B2. Journal Meta Row (tanpa emoji dan tanpa tumpukan capsule pill)
        if (hasBadges) {
            curY += symbolH + 16
            ctx.save()
            let metaX = cx
            const metaY = curY + 24
            const segments: Array<{ label?: string; value: string; color: string }> = []

            if (data.showSetup !== false && data.setupTag) {
                segments.push({ label: `${translate('share.card.setup')}: `, value: data.setupTag, color: '#ffffff' })
            }
            if (data.showGrade !== false && data.executionGrade) {
                segments.push({
                    value: `${translate('share.card.grade')} ${data.executionGrade}`,
                    color: getExecutionGradeColor(data.executionGrade),
                })
            }
            if (data.showEmotion !== false && data.emotionTag) {
                segments.push({
                    label: `${translate('share.card.state')}: `,
                    value: formatEmotionLabel(data.emotionTag),
                    color: '#e2e8f0',
                })
            }

            segments.forEach((seg, idx) => {
                if (seg.label) {
                    ctx.font = `400 20px ${SHARE_FONT_SANS}`
                    ctx.fillStyle = theme.textSub
                    ctx.fillText(seg.label, metaX, metaY)
                    metaX += ctx.measureText(seg.label).width
                }
                ctx.font = `600 20px ${SHARE_FONT_SANS}`
                ctx.fillStyle = seg.color
                ctx.fillText(seg.value, metaX, metaY)
                metaX += ctx.measureText(seg.value).width

                if (idx < segments.length - 1) {
                    const sep = '  /  '
                    ctx.font = `400 20px ${SHARE_FONT_SANS}`
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)'
                    ctx.fillText(sep, metaX, metaY)
                    metaX += ctx.measureText(sep).width
                }
            })
            ctx.restore()
            curY += 40 + 24
        } else {
            curY += symbolH + 24
        }

        // C. ROI Hero Text (Monospace Tabular)
        if (data.showRoi !== false) {
            ctx.save()
            ctx.font = `bold ${roiFontSize}px ${SHARE_FONT_MONO}`
            ctx.fillStyle = accent
            ctx.fillText(formatPercent(data.roiPercent ?? 0), cx, curY + Math.min(76, roiFontSize * 0.8))
            ctx.restore()
            curY += 92 + 16
        }

        // D. PnL Amount & R-Multiple
        if (data.showPnl !== false) {
            ctx.save()
            ctx.font = `600 36px ${SHARE_FONT_MONO}`
            ctx.fillStyle = '#ffffff'
            const hideNominal = Boolean(privacy?.hideNominal)
            const pnlStr = hideNominal ? '••••' : `${formatPnl(data.realizedPnl)} USDT`
            ctx.fillText(pnlStr, cx, curY + 32)

            if (data.rMultiple !== null && data.rMultiple !== undefined) {
                const pnlW = ctx.measureText(pnlStr).width
                ctx.fillStyle = data.rMultiple > 0 ? theme.accentProfit : data.rMultiple < 0 ? theme.accentLoss : '#94a3b8'
                ctx.font = `600 28px ${SHARE_FONT_MONO}`
                ctx.fillText(`  ·  ${formatR(data.rMultiple)}`, cx + pnlW, curY + 32)
            }
            ctx.restore()
            curY += 46 + 28
        }

        // E. Stats Row Grid (Entry, Exit, Duration, R-Multiple): garis pemisah hairline tanpa kotak berat
        const statsH = data.showTradeTimes ? 148 : 122
        ctx.save()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(cx, curY)
        ctx.lineTo(cx + contentW, curY)
        ctx.moveTo(cx, curY + statsH)
        ctx.lineTo(cx + contentW, curY + statsH)
        ctx.stroke()

        const statColW = contentW / 4
        const drawStatCol = (title: string, val: string, colIdx: number, valColor = '#ffffff', subText?: string) => {
            const colX = cx + statColW * colIdx + (colIdx === 0 ? 0 : 16)
            ctx.font = `400 19px ${SHARE_FONT_SANS}`
            ctx.fillStyle = theme.textSub
            ctx.fillText(title, colX, curY + 38)

            ctx.font = `600 25px ${SHARE_FONT_MONO}`
            ctx.fillStyle = valColor
            ctx.fillText(val, colX, curY + 78)

            if (subText) {
                ctx.font = `400 15px ${SHARE_FONT_SANS}`
                ctx.fillStyle = theme.textSub
                ctx.fillText(subText, colX, curY + 114)
            }
        }

        const actualRVal = data.rMultiple !== null && data.rMultiple !== undefined ? formatR(data.rMultiple) : '-'
        const actualRColor = data.rMultiple !== null && data.rMultiple !== undefined
            ? (data.rMultiple > 0 ? theme.accentProfit : data.rMultiple < 0 ? theme.accentLoss : '#ffffff')
            : '#ffffff'

        const entryMs = normalizeTimestamp(data.entryTime)
        const exitMs = normalizeTimestamp(data.exitTime)
        const entryTimeText = data.showTradeTimes && entryMs ? formatDateTime(entryMs) : undefined
        const exitTimeText = data.showTradeTimes ? (exitMs ? formatDateTime(exitMs) : translate('share.card.openPosition')) : undefined
        const durationStr = data.duration || ((entryMs && exitMs) ? formatDuration(entryMs, exitMs) : '-')

        drawStatCol(translate('share.card.entry'), formatPrice(data.entryPrice), 0, '#ffffff', entryTimeText)
        drawStatCol(translate('share.card.exit'), formatPrice(data.exitPrice), 1, '#ffffff', exitTimeText)
        drawStatCol(translate('share.card.duration'), data.showDuration !== false ? durationStr : '-', 2)
        drawStatCol('R-Multiple', actualRVal, 3, actualRColor)
        ctx.restore()

        curY += statsH + (data.showPlan ? 16 : 28)

        // E2. Plan Risk Strip (Plan SL, Plan TP, Plan R:R)
        if (data.showPlan) {
            const planBoxH = 104
            ctx.save()
            const planColW = contentW / 3
            const drawPlanCol = (title: string, val: string, colIdx: number, valColor: string) => {
                const colX = cx + planColW * colIdx + (colIdx === 0 ? 0 : 16)
                ctx.font = `400 19px ${SHARE_FONT_SANS}`
                ctx.fillStyle = theme.textSub
                ctx.fillText(title, colX, curY + 34)
                ctx.font = `600 25px ${SHARE_FONT_MONO}`
                ctx.fillStyle = valColor
                ctx.fillText(val, colX, curY + 72)
            }

            const slStr = data.plannedStop !== null && data.plannedStop !== undefined ? formatPrice(data.plannedStop) : '-'
            const tpStr = data.plannedTarget !== null && data.plannedTarget !== undefined ? formatPrice(data.plannedTarget) : '-'
            const rrStr = data.plannedRr !== null && data.plannedRr !== undefined ? `1 : ${data.plannedRr.toFixed(2)}` : '-'

            drawPlanCol('Plan SL', slStr, 0, '#fb7185')
            drawPlanCol('Plan TP', tpStr, 1, '#34d399')
            drawPlanCol('Plan R:R', rrStr, 2, '#38bdf8')
            ctx.restore()
            curY += planBoxH + 16
        }

        // F & G. Trade Thesis & Post-Trade Review (Editorial Left Accent Bar, tanpa emoji & tanpa italic)
        interface EditorialNoteBlockOptions {
            title: string
            lines: string[]
            boxH: number
            colors: { bar: string; title: string; body: string }
            typography: { bodyFontSize: number; lineHeight: number }
        }

        const drawEditorialNoteBlock = ({ title, lines, boxH, colors, typography }: EditorialNoteBlockOptions) => {
            if (boxH <= 0 || lines.length === 0) return
            ctx.save()
            ctx.fillStyle = colors.bar
            ctx.fillRect(cx, curY + 4, 4, boxH - 12)

            ctx.font = `600 20px ${SHARE_FONT_SANS}`
            ctx.fillStyle = colors.title
            ctx.fillText(title, cx + 22, curY + 24)

            ctx.font = `400 ${typography.bodyFontSize}px ${SHARE_FONT_SANS}`
            ctx.fillStyle = colors.body
            const bodyStartY = curY + 24 + typography.lineHeight
            lines.forEach((l, i) => {
                ctx.fillText(l, cx + 22, bodyStartY + i * typography.lineHeight)
            })
            ctx.restore()
            curY += boxH + 18
        }

        drawEditorialNoteBlock({
            title: translate('share.card.thesis'),
            lines: thesisLines,
            boxH: thesisBoxH,
            colors: { bar: accent, title: accent, body: 'rgba(255, 255, 255, 0.88)' },
            typography: { bodyFontSize: 23, lineHeight: 34 },
        })
        drawEditorialNoteBlock({
            title: translate('share.card.review'),
            lines: reviewLines,
            boxH: reviewBoxH,
            colors: { bar: '#38bdf8', title: '#7dd3fc', body: 'rgba(255, 255, 255, 0.82)' },
            typography: { bodyFontSize: 22, lineHeight: 32 },
        })

        // H. Footer: Avatar, Trader Handle & Watermark
        const showProfile = branding?.showProfile !== false
        const showWatermark = branding?.showWatermark !== false

        if (showProfile || showWatermark) {
            curY += 12
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(cx, curY)
            ctx.lineTo(cx + contentW, curY)
            ctx.stroke()
            curY += 24

            if (showProfile) {
                const avatarSize = 54
                const avatarX = cx
                const avatarY = curY + 4

                if (branding?.avatarImage) {
                    ctx.save()
                    ctx.beginPath()
                    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
                    ctx.closePath()
                    ctx.clip()
                    ctx.drawImage(branding.avatarImage, avatarX, avatarY, avatarSize, avatarSize)
                    ctx.restore()

                    ctx.save()
                    ctx.strokeStyle = accent
                    ctx.lineWidth = 2.5
                    ctx.beginPath()
                    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
                    ctx.stroke()
                    ctx.restore()
                } else {
                    ctx.save()
                    ctx.fillStyle = `${accent}33`
                    ctx.strokeStyle = accent
                    ctx.lineWidth = 2
                    ctx.beginPath()
                    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2)
                    ctx.fill()
                    ctx.stroke()

                    ctx.fillStyle = '#ffffff'
                    ctx.font = `bold 22px ${SHARE_FONT_MONO}`
                    const initText = traderHandle.replace('@', '').slice(0, 2).toUpperCase() || 'TR'
                    const initW = ctx.measureText(initText).width
                    ctx.fillText(initText, avatarX + (avatarSize - initW) / 2, avatarY + 35)
                    ctx.restore()
                }

                ctx.save()
                ctx.font = `bold 26px ${SHARE_FONT_SANS}`
                ctx.fillStyle = '#ffffff'
                ctx.fillText(traderHandle, avatarX + avatarSize + 18, avatarY + 26)

                ctx.font = `400 20px ${SHARE_FONT_SANS}`
                ctx.fillStyle = theme.textSub
                const exitMs = normalizeTimestamp(data.exitTime)
                ctx.fillText(exitMs ? formatDate(exitMs) : 'Aktif', avatarX + avatarSize + 18, avatarY + 52)
                ctx.restore()
            }

            if (showWatermark) {
                ctx.save()
                const wmLogoImg = branding?.watermarkLogo
                const logoSize = 42
                const gap = 12

                ctx.font = `bold 22px ${SHARE_FONT_SANS}`
                const wm1 = 'nitirekso'
                const w1W = ctx.measureText(wm1).width

                ctx.font = `400 18px ${SHARE_FONT_SANS}`
                const wm2 = 'Trading Journal'
                const w2W = ctx.measureText(wm2).width

                const textBlockW = Math.max(w1W, w2W)
                const hasLogo = Boolean(wmLogoImg)
                const totalW = hasLogo ? logoSize + gap + textBlockW : textBlockW
                const startX = cardX + cardWidth - 52 - totalW

                if (hasLogo && wmLogoImg) {
                    ctx.save()
                    ctx.beginPath()
                    ctx.roundRect(startX, curY + 12, logoSize, logoSize, 8)
                    ctx.clip()
                    ctx.drawImage(wmLogoImg, startX, curY + 12, logoSize, logoSize)
                    ctx.restore()
                }

                const textStartX = hasLogo ? startX + logoSize + gap : startX
                ctx.font = `bold 22px ${SHARE_FONT_SANS}`
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
                ctx.fillText(wm1, textStartX, curY + 28)

                ctx.font = `400 18px ${SHARE_FONT_SANS}`
                ctx.fillStyle = theme.textSub
                ctx.fillText(wm2, textStartX, curY + 50)
                ctx.restore()
            }
        }

        if (shouldScale) {
            ctx.restore()
        }
    }

    /**
     * Menggambar kurva ekuitas kumulatif pada kanvas dengan efek gradien area dan glow garis.
     */
    private drawEquityCurve(
        ctx: CanvasRenderingContext2D,
        points: { equity: number }[],
        x: number,
        y: number,
        w: number,
        h: number,
        color: string
    ): void {
        if (points.length < 2) return

        const minPnl = Math.min(...points.map((p) => p.equity))
        const maxPnl = Math.max(...points.map((p) => p.equity))
        const range = maxPnl - minPnl || 1

        const getCoord = (p: { equity: number }, idx: number) => {
            const px = x + (idx / (points.length - 1)) * w
            const py = y + h - ((p.equity - minPnl) / range) * (h - 24) - 12
            return { px, py }
        }

        // 1. Area Fill Gradient
        ctx.save()
        const areaGrad = ctx.createLinearGradient(0, y, 0, y + h)
        areaGrad.addColorStop(0, `${color}44`)
        areaGrad.addColorStop(1, `${color}00`)

        ctx.beginPath()
        const first = getCoord(points[0]!, 0)
        ctx.moveTo(first.px, first.py)

        for (let i = 1; i < points.length; i++) {
            const pt = getCoord(points[i]!, i)
            ctx.lineTo(pt.px, pt.py)
        }

        ctx.lineTo(x + w, y + h)
        ctx.lineTo(x, y + h)
        ctx.closePath()
        ctx.fillStyle = areaGrad
        ctx.fill()

        // 2. Stroke Line dengan Glow
        ctx.beginPath()
        ctx.moveTo(first.px, first.py)
        for (let i = 1; i < points.length; i++) {
            const pt = getCoord(points[i]!, i)
            ctx.lineTo(pt.px, pt.py)
        }
        ctx.strokeStyle = color
        ctx.lineWidth = 4
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.shadowColor = color
        ctx.shadowBlur = 12
        ctx.stroke()

        // 3. Dot di Titik Terakhir
        const last = getCoord(points[points.length - 1]!, points.length - 1)
        ctx.beginPath()
        ctx.arc(last.px, last.py, 6, 0, Math.PI * 2)
        ctx.fillStyle = '#ffffff'
        ctx.fill()
        ctx.lineWidth = 3
        ctx.strokeStyle = color
        ctx.stroke()
        ctx.restore()
    }

    /**
     * Merender kartu ringkasan analitik portofolio (portfolio-summary).
     */
    private renderPortfolioSummary(
        ctx: CanvasRenderingContext2D,
        layout: CardLayoutResult,
        data: PortfolioSummaryData,
        theme: CardRenderSpec['theme'],
        privacy: CardRenderSpec['privacy'],
        branding: CardRenderSpec['branding'],
        accent: string
    ): void {
        const { cardX, cardY, cardWidth, cardHeight } = layout
        const padX = cardX
        const padY = cardY

        const brandTitle = branding?.brandTitle?.trim() || 'NITIREKSO'
        const brandSubtitle = branding?.brandSubtitle?.trim() || 'PORTFOLIO ANALYTICS'
        const traderHandle = branding?.traderHandle?.trim() || '@trader'
        const periodLabel = data.periodLabel?.trim() || 'Semua Periode'
        const hideNominal = Boolean(privacy?.hideNominal)
        const isProfit = data.netPnlTotal >= 0

        // 1. Header Branding & Periode (Editorial Precision)
        ctx.save()
        const headerY = padY + 48
        ctx.font = `bold 30px ${SHARE_FONT_SANS}`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(brandTitle, padX + 36, headerY)

        const titleW = ctx.measureText(brandTitle).width
        ctx.font = `400 18px ${SHARE_FONT_SANS}`
        ctx.fillStyle = theme.textSub
        ctx.fillText(`·  ${brandSubtitle}`, padX + 36 + titleW + 14, headerY - 2)

        ctx.font = `400 18px ${SHARE_FONT_SANS}`
        const periodW = ctx.measureText(periodLabel).width
        const periodX = padX + cardWidth - 36 - periodW

        if (branding?.showReferral && branding?.referralCode?.trim()) {
            const refText = `${translate('share.card.ref')}: ${branding.referralCode.trim()}`
            ctx.font = `400 16px ${SHARE_FONT_MONO}`
            const refW = ctx.measureText(refText).width
            const refX = periodX - refW - 20
            ctx.fillStyle = theme.textSub
            ctx.fillText(refText, refX, headerY - 2)
        }

        ctx.font = `600 18px ${SHARE_FONT_SANS}`
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
        ctx.fillText(periodLabel, periodX, headerY - 2)
        ctx.restore()

        // 2. Hero PnL & Win Rate Box
        const heroX = padX + 36
        const heroY = headerY + 28
        const heroW = cardWidth - 72
        const heroH = 110

        ctx.save()
        ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(heroX, heroY, heroW, heroH, 16)
        ctx.fill()
        ctx.stroke()

        // Label Hero (Total Net PnL atau Non-USD Total R / Profit Factor saat hideNominal aktif)
        const hasTotalR = data.totalR !== undefined && data.totalR !== null
        const pfValueText = data.profitFactor !== undefined
            ? (Number.isFinite(data.profitFactor) ? data.profitFactor.toFixed(2) : '∞')
            : '-'
        const heroLabel = hideNominal
            ? (hasTotalR ? 'TOTAL R-MULTIPLE' : 'PROFIT FACTOR')
            : translate('share.card.totalNetRealizedPnl')
        const heroValue = hideNominal
            ? (hasTotalR ? `${data.totalR! >= 0 ? '+' : ''}${data.totalR!.toFixed(2)} R` : pfValueText)
            : `${isProfit ? '+' : ''}${formatPnl(data.netPnlTotal)} USDT`
        const heroPositive = hideNominal && hasTotalR ? data.totalR! >= 0 : isProfit

        ctx.font = `400 15px ${SHARE_FONT_SANS}`
        ctx.fillStyle = theme.textSub
        ctx.fillText(heroLabel, heroX + 24, heroY + 34)

        // Nilai Hero (Monospace Tabular)
        ctx.font = `bold 42px ${SHARE_FONT_MONO}`
        ctx.fillStyle = heroPositive ? theme.accentProfit : theme.accentLoss
        ctx.fillText(heroValue, heroX + 24, heroY + 86)

        // Win Rate Box di sisi kanan hero
        const winBoxW = 200
        const winBoxH = heroH - 24
        const winBoxX = heroX + heroW - winBoxW - 12
        const winBoxY = heroY + 12

        ctx.fillStyle = `${accent}20`
        ctx.strokeStyle = `${accent}50`
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(winBoxX, winBoxY, winBoxW, winBoxH, 12)
        ctx.fill()
        ctx.stroke()

        ctx.font = `400 14px ${SHARE_FONT_SANS}`
        ctx.fillStyle = '#cbd5e1'
        ctx.fillText('Win Rate', winBoxX + 20, winBoxY + 30)

        ctx.font = `bold 34px ${SHARE_FONT_MONO}`
        ctx.fillStyle = accent
        ctx.fillText(`${data.winRate.toFixed(1)}%`, winBoxX + 20, winBoxY + 70)
        ctx.restore()

        let curY = heroY + heroH + 16

        // 3. Kurva Ekuitas (Equity Curve Chart) jika tersedia
        if (data.showChart !== false && data.equityCurve && data.equityCurve.length >= 2) {
            const chartH = layout.height >= 1350 ? 280 : (layout.height >= 1080 ? 200 : 120)
            const chartW = heroW
            const chartX = heroX

            ctx.save()
            ctx.beginPath()
            ctx.roundRect(chartX, curY, chartW, chartH, 16)
            ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
            ctx.fill()
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
            ctx.lineWidth = 1
            ctx.stroke()

            ctx.font = `600 15px ${SHARE_FONT_SANS}`
            ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
            ctx.fillText('EQUITY GROWTH TRAJECTORY', chartX + 20, curY + 26)

            ctx.font = `400 14px ${SHARE_FONT_MONO}`
            ctx.fillStyle = 'rgba(255, 255, 255, 0.4)'
            ctx.fillText(`${data.equityCurve.length} points`, chartX + chartW - 90, curY + 26)

            this.drawEquityCurve(ctx, data.equityCurve, chartX + 16, curY + 34, chartW - 32, chartH - 48, accent)
            ctx.restore()

            curY += chartH + 16
        }

        // 4. Grid Metrik Portofolio
        const hasRichMetrics = Boolean(
            data.totalR !== undefined ||
            data.expectancyR !== undefined ||
            data.recoveryFactor !== undefined ||
            data.maxConsecutiveWins !== undefined ||
            data.avgWin !== undefined
        )

        if (hasRichMetrics) {
            const gridW = heroW
            const isVerticalLayout = layout.height >= 1350
            const gridCols = isVerticalLayout ? 2 : 4
            const gridGap = isVerticalLayout ? 14 : 12
            const gridItemW = (gridW - (gridCols - 1) * gridGap) / gridCols
            const gridItemH = isVerticalLayout ? 80 : (layout.height >= 1080 ? 72 : 60)

            const recoveryStr = data.recoveryFactor !== undefined && data.recoveryFactor !== null
                ? (!Number.isFinite(data.recoveryFactor) ? '∞' : data.recoveryFactor.toFixed(2))
                : '—'

            const streakStr = data.maxConsecutiveWins !== undefined
                ? `${data.maxConsecutiveWins}W / ${data.maxConsecutiveLosses ?? 0}L`
                : '—'

            const metricsData = [
                {
                    label: 'TOTAL TRADES',
                    value: `${data.totalTrades} (${data.winCount ?? 0}W/${data.lossCount ?? 0}L)`
                },
                {
                    label: 'PROFIT FACTOR',
                    value: data.profitFactor !== undefined
                        ? (Number.isFinite(data.profitFactor) ? data.profitFactor.toFixed(2) : '∞')
                        : '—'
                },
                {
                    label: 'TOTAL R',
                    value: data.totalR !== undefined && data.totalR !== null
                        ? `${data.totalR >= 0 ? '+' : ''}${data.totalR.toFixed(2)} R`
                        : '—'
                },
                {
                    label: 'EXPECTANCY (R)',
                    value: data.expectancyR !== undefined && data.expectancyR !== null
                        ? `${data.expectancyR >= 0 ? '+' : ''}${data.expectancyR.toFixed(2)} R`
                        : (hideNominal ? '-' : (data.expectancy !== undefined && data.expectancy !== null ? `${formatPnl(data.expectancy)} USDT` : '-'))
                },
                {
                    label: 'RECOVERY FACTOR',
                    value: recoveryStr
                },
                {
                    label: 'MAX STREAK',
                    value: streakStr
                },
                ...(hideNominal
                    ? [
                          {
                              label: 'MAX DRAWDOWN (%)',
                              value: data.maxDrawdownPercent !== undefined ? `${data.maxDrawdownPercent.toFixed(1)}%` : '-'
                          },
                          {
                              label: 'WIN / LOSS',
                              value: `${data.winCount ?? 0}W / ${data.lossCount ?? 0}L`
                          }
                      ]
                    : [
                          {
                              label: 'MAX DRAWDOWN',
                              value: data.maxDrawdown !== undefined
                                  ? `${formatPnl(data.maxDrawdown)} USDT`
                                  : (data.maxDrawdownPercent !== undefined ? `${data.maxDrawdownPercent.toFixed(1)}%` : '-')
                          },
                          {
                              label: 'AVG WIN / LOSS',
                              value: `${formatPnl(data.avgWin || 0)} / ${formatPnl(data.avgLoss || 0)}`
                          }
                      ])
            ]

            ctx.save()
            metricsData.forEach((item, idx) => {
                const row = Math.floor(idx / gridCols)
                const col = idx % gridCols
                const gx = heroX + col * (gridItemW + gridGap)
                const gy = curY + row * (gridItemH + gridGap)

                ctx.beginPath()
                ctx.roundRect(gx, gy, gridItemW, gridItemH, 12)
                ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
                ctx.fill()
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
                ctx.lineWidth = 1
                ctx.stroke()

                ctx.font = `400 13px ${SHARE_FONT_SANS}`
                ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
                ctx.fillText(item.label, gx + 14, gy + 22)

                ctx.font = `600 17px ${SHARE_FONT_MONO}`
                ctx.fillStyle = '#ffffff'
                ctx.fillText(item.value, gx + 14, gy + (gridItemH >= 70 ? 54 : 46))
            })
            ctx.restore()

            const numRows = Math.ceil(metricsData.length / gridCols)
            curY += numRows * (gridItemH + gridGap) + 12
        } else {
            const gridW = heroW
            const gridH = 100
            const colW = gridW / 4

            ctx.save()
            ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.roundRect(heroX, curY, gridW, gridH, 16)
            ctx.fill()
            ctx.stroke()

            const drawCol = (label: string, val: string, idx: number, color = '#ffffff') => {
                const cxCol = heroX + colW * idx + 20
                ctx.font = `400 16px ${SHARE_FONT_SANS}`
                ctx.fillStyle = theme.textSub
                ctx.fillText(label, cxCol, curY + 34)
                ctx.font = `bold 26px ${SHARE_FONT_MONO}`
                ctx.fillStyle = color
                ctx.fillText(val, cxCol, curY + 74)
            }

            const winLoss = `${data.winCount ?? 0}W / ${data.lossCount ?? 0}L`
            const pf = data.profitFactor !== undefined ? data.profitFactor.toFixed(2) : '—'
            const drawdownText = data.maxDrawdownPercent !== undefined ? `${data.maxDrawdownPercent.toFixed(1)}%` : '—'

            drawCol('TOTAL TRADES', `${data.totalTrades}`, 0)
            drawCol('WIN / LOSS', winLoss, 1, '#38bdf8')
            drawCol('PROFIT FACTOR', pf, 2, '#34d399')
            drawCol('MAX DRAWDOWN', drawdownText, 3, '#f87171')

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
            ctx.beginPath()
            ctx.moveTo(heroX + colW, curY + 16); ctx.lineTo(heroX + colW, curY + gridH - 16)
            ctx.moveTo(heroX + colW * 2, curY + 16); ctx.lineTo(heroX + colW * 2, curY + gridH - 16)
            ctx.moveTo(heroX + colW * 3, curY + 16); ctx.lineTo(heroX + colW * 3, curY + gridH - 16)
            ctx.stroke()
            ctx.restore()

            curY += gridH + 16
        }

        // 5. Catatan Trader (Trader Note) dengan garis aksen kiri (tanpa italic)
        if (data.traderNote?.trim()) {
            ctx.save()
            ctx.font = `400 16px ${SHARE_FONT_SANS}`
            const formattedNote = formatShareNoteText(data.traderNote, false)
            const noteLines = wrapCanvasText(ctx, formattedNote, heroW - 28)
            const noteH = noteLines.length * 24 + 8

            ctx.fillStyle = accent
            ctx.fillRect(heroX, curY + 2, 3, noteH - 4)

            ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
            noteLines.forEach((line, i) => {
                ctx.fillText(line, heroX + 16, curY + 18 + i * 24)
            })
            ctx.restore()
        }

        // 6. Footer: Trader Profile & Watermark
        const footerY = padY + cardHeight - 34
        ctx.save()
        if (branding?.showProfile !== false) {
            const avatarX = heroX
            const avatarY = footerY - 14

            if (branding?.avatarImage) {
                try {
                    ctx.save()
                    ctx.beginPath()
                    ctx.arc(avatarX + 18, avatarY + 18, 18, 0, Math.PI * 2)
                    ctx.clip()
                    ctx.drawImage(branding.avatarImage, avatarX, avatarY, 36, 36)
                    ctx.restore()
                    ctx.beginPath()
                    ctx.arc(avatarX + 18, avatarY + 18, 18, 0, Math.PI * 2)
                    ctx.strokeStyle = accent
                    ctx.lineWidth = 2
                    ctx.stroke()
                } catch {
                    // Fallback jika avatar error saat digambar
                }
            } else {
                ctx.beginPath()
                ctx.arc(avatarX + 18, avatarY + 18, 18, 0, Math.PI * 2)
                ctx.fillStyle = `${accent}33`
                ctx.fill()
                ctx.strokeStyle = accent
                ctx.lineWidth = 2
                ctx.stroke()

                ctx.font = `bold 15px ${SHARE_FONT_MONO}`
                ctx.fillStyle = '#ffffff'
                const initials = traderHandle.replace('@', '').slice(0, 2).toUpperCase() || 'TR'
                ctx.fillText(initials, avatarX + 8, avatarY + 24)
            }

            ctx.font = `bold 17px ${SHARE_FONT_SANS}`
            ctx.fillStyle = '#ffffff'
            ctx.fillText(traderHandle, avatarX + 46, avatarY + 16)

            ctx.font = `400 13px ${SHARE_FONT_SANS}`
            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
            ctx.fillText('Verified Trader • nitirekso.app', avatarX + 46, avatarY + 34)
        }

        if (branding?.showWatermark !== false) {
            ctx.font = `400 15px ${SHARE_FONT_SANS}`
            ctx.fillStyle = 'rgba(255, 255, 255, 0.4)'
            const wm = `${brandTitle} • ${formatDate(Date.now())}`
            const wmW = ctx.measureText(wm).width
            ctx.fillText(wm, heroX + heroW - wmW, footerY + 12)
        }
        ctx.restore()
    }

    /**
     * Context canvas virtual internal untuk pengukuran teks headless.
     */
    private getMeasurementContext(): CanvasRenderingContext2D {
        if (typeof document !== 'undefined' && document.createElement) {
            const canvas = document.createElement('canvas')
            const ctx = canvas.getContext('2d')
            if (ctx) return ctx
        }

        // Fallback untuk lingkungan headless murni (Node.js/Vitest worker)
        let currentFont = '20px sans-serif'
        return {
            get font() { return currentFont },
            set font(val: string) { currentFont = val },
            measureText: (text: string) => {
                const match = currentFont.match(/(\d+)px/)
                const fontSize = match && match[1] ? parseInt(match[1], 10) : 20
                const charWidth = fontSize * 0.55
                return {
                    width: text.length * charWidth,
                    actualBoundingBoxAscent: fontSize * 0.8,
                    actualBoundingBoxDescent: fontSize * 0.2
                } as TextMetrics
            }
        } as unknown as CanvasRenderingContext2D
    }
}
