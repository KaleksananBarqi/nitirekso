/**
 * Unit Test Kanvas Headless untuk CardCanvasEngine (Ticket 1 #23).
 *
 * Menguji antarmuka publik CardCanvasEngine (measureLayout, render, wrapCanvasText,
 * scaleTextToFit, applyCanvasDimming) menggunakan kanvas virtual deterministik
 * tanpa me-mount komponen UI React.
 */

import { describe, it, expect, vi } from 'vitest'
import {
    CardCanvasEngine,
    wrapCanvasText,
    scaleTextToFit,
    applyCanvasDimming
} from './card-canvas-engine'
import type {
    CardRenderSpec,
    CardThemeConfig,
    SingleTradeData,
    PortfolioSummaryData
} from './types'

// ---------------------------------------------------------------------------
// Mock Headless Canvas & 2D Context
// ---------------------------------------------------------------------------

export interface MockCanvasContextRecord {
    calls: Array<{ method: string; args: unknown[] }>
    textDrawn: string[]
    colorsUsed: Set<string>
    maxEffectiveY: number
}

export function createMockCanvas(width = 1080, height = 1080) {
    let currentScale = 1
    let currentTranslateY = 0
    let currentTranslateX = 0
    const transformStack: Array<{ scale: number; tx: number; ty: number }> = []

    const record: MockCanvasContextRecord = {
        calls: [],
        textDrawn: [],
        colorsUsed: new Set<string>(),
        maxEffectiveY: 0
    }

    const updateMaxY = (y: number, h = 0) => {
        const effectiveY = currentTranslateY + (y + h) * currentScale
        if (effectiveY > record.maxEffectiveY) {
            record.maxEffectiveY = effectiveY
        }
    }

    const state = {
        font: '10px sans-serif',
        fillStyle: '#000000' as unknown,
        strokeStyle: '#000000' as unknown,
        lineWidth: 1,
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'alphabetic' as CanvasTextBaseline,
        globalAlpha: 1.0
    }

    const ctx = {
        get font() { return state.font },
        set font(val: string) { state.font = val },
        get fillStyle() { return state.fillStyle },
        set fillStyle(val: unknown) {
            state.fillStyle = val
            if (typeof val === 'string') record.colorsUsed.add(val)
        },
        get strokeStyle() { return state.strokeStyle },
        set strokeStyle(val: unknown) {
            state.strokeStyle = val
            if (typeof val === 'string') record.colorsUsed.add(val)
        },
        get lineWidth() { return state.lineWidth },
        set lineWidth(val: number) { state.lineWidth = val },
        get textAlign() { return state.textAlign },
        set textAlign(val: CanvasTextAlign) { state.textAlign = val },
        get textBaseline() { return state.textBaseline },
        set textBaseline(val: CanvasTextBaseline) { state.textBaseline = val },
        get globalAlpha() { return state.globalAlpha },
        set globalAlpha(val: number) { state.globalAlpha = val },

        scale: vi.fn((sx: number, sy: number) => {
            record.calls.push({ method: 'scale', args: [sx, sy] })
            currentScale *= sy
        }),
        translate: vi.fn((tx: number, ty: number) => {
            record.calls.push({ method: 'translate', args: [tx, ty] })
            currentTranslateX += tx * currentScale
            currentTranslateY += ty * currentScale
        }),
        fillRect: vi.fn((x, y, w, h) => {
            record.calls.push({ method: 'fillRect', args: [x, y, w, h] })
            updateMaxY(y, h)
        }),
        strokeRect: vi.fn((x, y, w, h) => {
            record.calls.push({ method: 'strokeRect', args: [x, y, w, h] })
            updateMaxY(y, h)
        }),
        clearRect: vi.fn((x, y, w, h) => {
            record.calls.push({ method: 'clearRect', args: [x, y, w, h] })
        }),
        fillText: vi.fn((text: string, x: number, y: number) => {
            record.calls.push({ method: 'fillText', args: [text, x, y] })
            record.textDrawn.push(String(text))
            updateMaxY(y)
        }),
        strokeText: vi.fn((text: string, x: number, y: number) => {
            record.calls.push({ method: 'strokeText', args: [text, x, y] })
            updateMaxY(y)
        }),
        measureText: vi.fn((text: string) => {
            // Estimasi lebar: parse ukuran font atau fallback 12px per karakter
            const match = state.font.match(/(\d+)px/)
            const fontSize = match && match[1] ? parseInt(match[1], 10) : 20
            const charWidth = fontSize * 0.55
            return {
                width: text.length * charWidth,
                actualBoundingBoxAscent: fontSize * 0.8,
                actualBoundingBoxDescent: fontSize * 0.2
            } as TextMetrics
        }),
        beginPath: vi.fn(() => {
            record.calls.push({ method: 'beginPath', args: [] })
        }),
        closePath: vi.fn(() => {
            record.calls.push({ method: 'closePath', args: [] })
        }),
        moveTo: vi.fn((x, y) => {
            record.calls.push({ method: 'moveTo', args: [x, y] })
        }),
        lineTo: vi.fn((x, y) => {
            record.calls.push({ method: 'lineTo', args: [x, y] })
        }),
        arc: vi.fn((x, y, r, sa, ea) => {
            record.calls.push({ method: 'arc', args: [x, y, r, sa, ea] })
            updateMaxY(y, r)
        }),
        roundRect: vi.fn((x, y, w, h, r) => {
            record.calls.push({ method: 'roundRect', args: [x, y, w, h, r] })
            updateMaxY(y, h)
        }),
        fill: vi.fn(() => {
            record.calls.push({ method: 'fill', args: [] })
        }),
        stroke: vi.fn(() => {
            record.calls.push({ method: 'stroke', args: [] })
        }),
        save: vi.fn(() => {
            record.calls.push({ method: 'save', args: [] })
            transformStack.push({ scale: currentScale, tx: currentTranslateX, ty: currentTranslateY })
        }),
        restore: vi.fn(() => {
            record.calls.push({ method: 'restore', args: [] })
            const prev = transformStack.pop()
            if (prev) {
                currentScale = prev.scale
                currentTranslateX = prev.tx
                currentTranslateY = prev.ty
            }
        }),
        clip: vi.fn(() => {
            record.calls.push({ method: 'clip', args: [] })
        }),
        drawImage: vi.fn((...args: unknown[]) => {
            record.calls.push({ method: 'drawImage', args })
            const y = typeof args[2] === 'number' ? args[2] : 0
            const h = typeof args[4] === 'number' ? args[4] : 0
            updateMaxY(y, h)
        }),
        createLinearGradient: vi.fn((x0, y0, x1, y1) => {
            const grad = {
                addColorStop: vi.fn()
            }
            record.calls.push({ method: 'createLinearGradient', args: [x0, y0, x1, y1] })
            return grad as unknown as CanvasGradient
        }),
        createRadialGradient: vi.fn((x0, y0, r0, x1, y1, r1) => {
            const grad = {
                addColorStop: vi.fn()
            }
            record.calls.push({ method: 'createRadialGradient', args: [x0, y0, r0, x1, y1, r1] })
            return grad as unknown as CanvasGradient
        })
    }

    const canvas = {
        width,
        height,
        getContext: vi.fn((contextId: string) => {
            if (contextId === '2d') return ctx as unknown as CanvasRenderingContext2D
            return null
        })
    }

    return {
        canvas: canvas as unknown as HTMLCanvasElement,
        ctx: ctx as unknown as CanvasRenderingContext2D,
        record
    }
}

// ---------------------------------------------------------------------------
// Dataset Fixture untuk Pengujian Visual Deterministik
// ---------------------------------------------------------------------------

const defaultTheme: CardThemeConfig = {
    id: 'dark-navy',
    label: 'Dark Navy',
    accentProfit: '#38bdf8',
    accentLoss: '#f43f5e',
    textSub: 'rgba(255, 255, 255, 0.55)',
    border: 'rgba(255, 255, 255, 0.08)'
}

const winningTradeFixture: SingleTradeData = {
    symbol: 'BTCUSDT',
    direction: 'long',
    leverage: 20,
    entryPrice: 65420.5,
    exitPrice: 68100.0,
    entryTime: 1761600000000,
    exitTime: 1761614400000,
    realizedPnl: 1450.8,
    roiPercent: 81.92,
    rMultiple: 3.25,
    plannedStop: 64800,
    plannedTarget: 68100,
    plannedRr: 3.25,
    setupTag: 'Breakout Daily',
    executionGrade: 'A',
    emotionTag: 'calm',
    thesis: 'Konfirmasi breakout resistance kuat pada timeframe 4H dengan volume tinggi.',
    review: 'Eksekusi presisi sesuai rencana, take profit bertahap di target utama.',
    showRoi: true,
    showPnl: true,
    showSide: true,
    showTradeTimes: true,
    showDuration: true,
    showPlan: true,
    showSetup: true,
    showGrade: true,
    showEmotion: true,
    showThesis: true,
    showReview: true,
    showFullText: true
}

const losingTradeFixture: SingleTradeData = {
    symbol: 'ETHUSDT',
    direction: 'short',
    leverage: 10,
    entryPrice: 3450.0,
    exitPrice: 3550.0,
    entryTime: 1761600000000,
    exitTime: 1761607200000,
    realizedPnl: -420.5,
    roiPercent: -28.98,
    rMultiple: -1.0,
    setupTag: 'Mean Reversion',
    executionGrade: 'C',
    emotionTag: 'fomo',
    thesis: 'Mencoba shorting di pucuk tanpa konfirmasi bearish engulfing.',
    review: 'Stop loss tersentuh karena tergesa-gesa entry. Disiplin cut loss dipatuhi.',
    showRoi: true,
    showPnl: true,
    showSide: true,
    showTradeTimes: true
}

const breakevenTradeFixture: SingleTradeData = {
    symbol: 'SOLUSDT',
    direction: 'long',
    leverage: 15,
    entryPrice: 180.0,
    exitPrice: 180.0,
    entryTime: 1761600000000,
    exitTime: 1761603600000,
    realizedPnl: 0,
    roiPercent: 0,
    rMultiple: 0,
    showRoi: true,
    showPnl: true
}

const portfolioSummaryFixture: PortfolioSummaryData = {
    periodLabel: 'Oktober 2026',
    netPnlTotal: 4850.25,
    winRate: 68.5,
    totalTrades: 42,
    winCount: 29,
    lossCount: 13,
    profitFactor: 2.45,
    maxDrawdownPercent: 6.2,
    traderNote: 'Bulan yang sangat konsisten dengan fokus pada setup breakout beresiko rendah.'
}

// ---------------------------------------------------------------------------
// Test Suite: Pembantu Kanvas Murni
// ---------------------------------------------------------------------------

describe('Canvas Helpers', () => {
    describe('wrapCanvasText', () => {
        it('mengembalikan array berisi 1 baris jika teks muat dalam lebar', () => {
            const { ctx } = createMockCanvas()
            ctx.font = '20px sans-serif'
            const result = wrapCanvasText(ctx, 'Teks singkat', 500)
            expect(result).toEqual(['Teks singkat'])
        })

        it('memecah teks panjang menjadi beberapa baris sesuai batas lebar', () => {
            const { ctx } = createMockCanvas()
            ctx.font = '24px sans-serif'
            const longText = 'Ini adalah sebuah teks tesis trading yang sangat panjang dan harus dibungkus dengan rapi tanpa memotong kata secara sembarangan.'
            const result = wrapCanvasText(ctx, longText, 250)
            expect(result.length).toBeGreaterThan(1)
            // Semua baris yang dihasilkan tidak boleh kosong
            result.forEach(line => expect(line.trim().length).toBeGreaterThan(0))
        })

        it('menangani string kosong dan whitespace', () => {
            const { ctx } = createMockCanvas()
            expect(wrapCanvasText(ctx, '', 300)).toEqual([])
            expect(wrapCanvasText(ctx, '   ', 300)).toEqual([])
        })
    })

    describe('scaleTextToFit', () => {
        it('mempertahankan ukuran awal jika teks sudah pas di bawah lebar maksimum', () => {
            const { ctx } = createMockCanvas()
            const size = scaleTextToFit(ctx, '+81.92%', 500, 96, 32)
            expect(size).toBe(96)
        })

        it('mengecilkan ukuran font jika teks melebihi lebar maksimum', () => {
            const { ctx } = createMockCanvas()
            // Teks sangat panjang dengan lebar batas sempit
            const size = scaleTextToFit(ctx, '+999,999,999.00% SUPER LONG ROI', 120, 96, 24)
            expect(size).toBeLessThan(96)
            expect(size).toBeGreaterThanOrEqual(24)
        })
    })

    describe('applyCanvasDimming', () => {
        it('menerapkan gradien pencahayaan sesuai arah dan persentase dimming', () => {
            const { ctx, record } = createMockCanvas(1080, 1920)
            applyCanvasDimming(ctx, 1080, 1920, 50, 'top-right')

            expect(ctx.createLinearGradient).toHaveBeenCalledWith(0, 1920, 1080, 0)
            expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1920)
            expect(record.calls.some(c => c.method === 'createLinearGradient')).toBe(true)
        })

        it('menerapkan dimming seragam (uniform) secara default', () => {
            const { ctx } = createMockCanvas(1080, 1080)
            applyCanvasDimming(ctx, 1080, 1080, 40)
            expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1080)
        })
    })
})

// ---------------------------------------------------------------------------
// Test Suite: CardCanvasEngine Layout & Render
// ---------------------------------------------------------------------------

describe('CardCanvasEngine', () => {
    describe('measureLayout', () => {
        it('menghitung dimensi tata letak secara dinamis untuk kartu PnL single', () => {
            const engine = new CardCanvasEngine()
            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: winningTradeFixture,
                theme: defaultTheme,
                aspect: 'original'
            }

            const layout = engine.measureLayout(spec)
            expect(layout.width).toBe(1080)
            expect(layout.height).toBeGreaterThan(600)
            expect(layout.contentWidth).toBe(880)
            expect(layout.thesisLines.length).toBeGreaterThan(0)
            expect(layout.reviewLines.length).toBeGreaterThan(0)
            expect(layout.isProfit).toBe(true)
        })

        it('menyesuaikan dimensi untuk rasio aspek tetap (1:1, 4:5, 16:9, 9:16)', () => {
            const engine = new CardCanvasEngine()
            const baseSpec: CardRenderSpec = {
                variant: 'pnl-single',
                data: winningTradeFixture,
                theme: defaultTheme
            }

            const layout1x1 = engine.measureLayout({ ...baseSpec, aspect: '1:1' })
            expect(layout1x1.width).toBe(1080)
            expect(layout1x1.height).toBe(1080)

            const layout4x5 = engine.measureLayout({ ...baseSpec, aspect: '4:5' })
            expect(layout4x5.width).toBe(1080)
            expect(layout4x5.height).toBe(1350)

            const layout16x9 = engine.measureLayout({ ...baseSpec, aspect: '16:9' })
            expect(layout16x9.width).toBe(1280)
            expect(layout16x9.height).toBe(720)

            const layout9x16 = engine.measureLayout({ ...baseSpec, aspect: '9:16' })
            expect(layout9x16.width).toBe(1080)
            expect(layout9x16.height).toBe(1920)
        })
    })

    describe('render - Skenario Trade', () => {
        it('merender trade menang (win) dengan aksen profit dan metrik ROI positif', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 1200)

            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: winningTradeFixture,
                theme: defaultTheme,
                branding: {
                    brandTitle: 'NITIREKSO',
                    brandSubtitle: 'PRO JOURNAL',
                    traderHandle: '@pro_trader',
                    exchange: 'binance',
                    referralCode: 'VIP888',
                    showWatermark: true,
                    showProfile: true,
                    showReferral: true
                }
            }

            const result = engine.render(spec, canvas)
            expect(result.isProfit).toBe(true)

            // Memverifikasi teks simbol, ROI, arah, dan branding digambar
            expect(record.textDrawn).toContain('BTCUSDT')
            expect(record.textDrawn.some(t => t.includes('LONG'))).toBe(true)
            expect(record.textDrawn).toContain('NITIREKSO')
            expect(record.textDrawn).toContain('BINANCE')
            expect(record.textDrawn).toContain('Ref: VIP888')
            expect(record.textDrawn).toContain('@pro_trader')
            expect(record.textDrawn.some(t => t.includes('81.92%'))).toBe(true)

            // Memverifikasi lencana meta jurnal
            expect(record.textDrawn.some(t => t.includes('Breakout Daily'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('Grade A'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('Calm'))).toBe(true)
        })

        it('merender trade kalah (loss) dengan aksen loss dan metrik ROI negatif', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 1000)

            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: losingTradeFixture,
                theme: defaultTheme,
                branding: {
                    brandTitle: 'NITIREKSO',
                    brandSubtitle: 'JOURNAL',
                    traderHandle: '@risk_manager',
                    exchange: 'mexc'
                }
            }

            const result = engine.render(spec, canvas)
            expect(result.isProfit).toBe(false)

            expect(record.textDrawn).toContain('ETHUSDT')
            expect(record.textDrawn.some(t => t.includes('SHORT'))).toBe(true)
            expect(record.textDrawn).toContain('MEXC')
            expect(record.textDrawn.some(t => t.includes('-28.98%'))).toBe(true)
        })

        it('merender trade impas (breakeven) dengan determinisme visual', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 900)

            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: breakevenTradeFixture,
                theme: defaultTheme
            }

            const result = engine.render(spec, canvas)
            expect(result.isProfit).toBe(true) // >= 0 dianggap non-negatif
            expect(record.textDrawn).toContain('SOLUSDT')
            expect(record.textDrawn.some(t => t.includes('0.00%'))).toBe(true)
        })

        it('mematuhi mode privasi (privacy.hideNominal = true) dengan menyamarkan nominal uang', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 1000)

            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: winningTradeFixture,
                theme: defaultTheme,
                privacy: { hideNominal: true }
            }

            engine.render(spec, canvas)
            // Nominal asli 1,450.80 tidak boleh muncul di teks kanvas
            expect(record.textDrawn.some(t => t.includes('1,450.80'))).toBe(false)
            // Masking berupa '••••' harus muncul
            expect(record.textDrawn.some(t => t.includes('••••'))).toBe(true)
        })

        it('memotong teks ulasan/tesis dengan elipsis jika showFullText bernilai false', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 1200)

            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: {
                    ...winningTradeFixture,
                    showFullText: false,
                    thesis: 'Baris satu tesis panjang sekali yang menjelaskan analisa teknikal secara mendalam. Baris dua tesis lanjutan mengenai level support dan resistance kunci di pasar. Baris tiga penjelasan lebih rinci mengenai konfirmasi price action dan volume trading. Baris empat faktor katalis pasar makro ekonomi dan rilis data inflasi terkini. Baris lima yang seharusnya terpotong karena batas tampilan ringkas. Baris enam kesimpulan akhir trading plan.'
                },
                theme: defaultTheme
            }

            engine.render(spec, canvas)
            // Harus ada teks dengan elipsis (…) di akhir baris ringkasan
            expect(record.textDrawn.some(t => t.includes('…'))).toBe(true)
        })
    })

    describe('render - Skenario Ringkasan Portofolio (portfolio-summary)', () => {
        it('merender kartu ringkasan analitik portofolio dengan win rate dan total trades', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1280, 720)

            const spec: CardRenderSpec = {
                variant: 'portfolio-summary',
                data: portfolioSummaryFixture,
                theme: defaultTheme,
                aspect: '16:9',
                branding: {
                    brandTitle: 'NITIREKSO',
                    brandSubtitle: 'PORTFOLIO ANALYTICS',
                    traderHandle: '@top_performer',
                    showWatermark: true
                }
            }

            const result = engine.render(spec, canvas)
            expect(result.isProfit).toBe(true)

            expect(record.textDrawn).toContain('NITIREKSO')
            expect(record.textDrawn.some(t => t.includes('PORTFOLIO ANALYTICS'))).toBe(true)
            expect(record.textDrawn).toContain('Oktober 2026')
            expect(record.textDrawn.some(t => t.includes('68.5%') || t.includes('Win Rate'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('42') || t.includes('TOTAL TRADES'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('2.45') || t.includes('PROFIT FACTOR'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('setup breakout'))).toBe(true)
        })

        it('menghilangkan seluruh nominal USD dan label USDT pada ringkasan portofolio jika mode privasi aktif', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1280, 720)

            const spec: CardRenderSpec = {
                variant: 'portfolio-summary',
                data: portfolioSummaryFixture,
                theme: defaultTheme,
                privacy: { hideNominal: true }
            }

            engine.render(spec, canvas)
            expect(record.textDrawn.some(t => t.includes('4,850.25'))).toBe(false)
            expect(record.textDrawn.some(t => t.includes('USDT'))).toBe(false)
            expect(record.textDrawn.some(t => t.includes('••••'))).toBe(false)
            expect(record.textDrawn.some(t => t.includes('PROFIT FACTOR') || t.includes('TOTAL R-MULTIPLE'))).toBe(true)
        })

        it('merender kartu analitik kumulatif dengan kurva ekuitas, 8 metrik bento grid, dan kode referral', () => {
            const engine = new CardCanvasEngine()
            const { canvas, record } = createMockCanvas(1080, 1350)

            const richPortfolioData: PortfolioSummaryData = {
                periodLabel: 'Q3 2026',
                netPnlTotal: 12500,
                winRate: 72.4,
                totalTrades: 120,
                winCount: 87,
                lossCount: 33,
                profitFactor: 2.85,
                maxDrawdown: 1200,
                maxDrawdownPercent: 6.4,
                totalR: 42.5,
                expectancyR: 0.35,
                recoveryFactor: 4.2,
                maxConsecutiveWins: 9,
                maxConsecutiveLosses: 2,
                avgWin: 210,
                avgLoss: -110,
                equityCurve: [
                    { equity: 0 },
                    { equity: 2500 },
                    { equity: 6000 },
                    { equity: 12500 }
                ],
                showChart: true,
                traderNote: 'Disiplin eksekusi trading plan.'
            }

            const spec: CardRenderSpec = {
                variant: 'portfolio-summary',
                data: richPortfolioData,
                theme: defaultTheme,
                aspect: '4:5',
                branding: {
                    brandTitle: 'NITIREKSO',
                    brandSubtitle: 'ANALYTICS',
                    traderHandle: '@super_trader',
                    referralCode: 'REFQUANT',
                    showReferral: true,
                    showProfile: true,
                    showWatermark: true,
                }
            }

            const layout = engine.render(spec, canvas)
            expect(layout.width).toBe(1080)
            expect(layout.height).toBe(1350)
            expect(layout.isProfit).toBe(true)

            expect(record.textDrawn).toContain('NITIREKSO')
            expect(record.textDrawn.some(t => t.includes('ANALYTICS'))).toBe(true)
            expect(record.textDrawn).toContain('Q3 2026')
            expect(record.textDrawn.some(t => t.includes('Ref: REFQUANT'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('EQUITY GROWTH TRAJECTORY'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('4 points'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('TOTAL R'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('+42.50 R'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('EXPECTANCY (R)'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('RECOVERY FACTOR'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('MAX STREAK'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('9W / 2L'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('Disiplin eksekusi trading plan.'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('@super_trader'))).toBe(true)
        })
    })

    describe('render - Penskalaan Vertikal Rasio 16:9 (Aspect Scaling)', () => {
        it('merender trade lengkap dalam rasio 16:9 dengan penskalaan dinamis tanpa melewati batas tinggi 720px', () => {
            const engine = new CardCanvasEngine()
            const { canvas, ctx, record } = createMockCanvas(1280, 720)

            const fullTradeSpec: CardRenderSpec = {
                variant: 'pnl-single',
                aspect: '16:9',
                data: {
                    ...winningTradeFixture,
                    showSide: true,
                    showTradeTimes: true,
                    showPlan: true,
                    showSetup: true,
                    showGrade: true,
                    showEmotion: true,
                    showThesis: true,
                    showReview: true,
                    showFullText: true,
                },
                theme: defaultTheme,
                branding: {
                    brandTitle: 'NITIREKSO',
                    brandSubtitle: 'PRO JOURNAL',
                    traderHandle: '@trader_champion',
                    exchange: 'binance',
                    referralCode: 'TOP169',
                    showWatermark: true,
                    showProfile: true,
                    showReferral: true
                }
            }

            const layout = engine.render(fullTradeSpec, canvas)
            expect(layout.width).toBe(1280)
            expect(layout.height).toBe(720)

            // Memverifikasi bahwa ctx.scale dipanggil untuk menyesuaikan tata letak vertikal
            expect(ctx.scale).toHaveBeenCalled()
            const scaleCalls = (ctx.scale as any).mock.calls
            const [scaleX, scaleY] = scaleCalls[0]
            expect(scaleX).toBeLessThan(1)
            expect(scaleX).toBeGreaterThan(0.4)
            expect(scaleY).toBe(scaleX)

            // Memverifikasi seluruh teks penting terender
            expect(record.textDrawn).toContain('BTCUSDT')
            expect(record.textDrawn).toContain('NITIREKSO')
            expect(record.textDrawn).toContain('Ref: TOP169')
            expect(record.textDrawn).toContain('Entry')
            expect(record.textDrawn).toContain('Plan SL')
            expect(record.textDrawn.some(t => t.includes('Trade Thesis'))).toBe(true)
            expect(record.textDrawn.some(t => t.includes('Post-Trade Review'))).toBe(true)

            // Memverifikasi bahwa tidak ada elemen yang digambar melebihi batas kanvas (720px)
            expect(record.maxEffectiveY).toBeGreaterThan(0)
            expect(record.maxEffectiveY).toBeLessThanOrEqual(720)
        })
    })

    describe('render - Standardized Signature', () => {
        it('mendukung panggilan statis CardCanvasEngine.render(spec, canvas)', () => {
            const { canvas, record } = createMockCanvas(1080, 1080)
            const spec: CardRenderSpec = {
                variant: 'pnl-single',
                data: winningTradeFixture,
                theme: defaultTheme
            }

            const result = CardCanvasEngine.render(spec, canvas)
            expect(result.width).toBe(1080)
            expect(result.isProfit).toBe(true)
            expect(record.textDrawn).toContain('BTCUSDT')
        })
    })
})
