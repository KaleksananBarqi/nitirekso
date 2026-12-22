import { computePlannedRR } from '@shared/domain'
import type { ChecklistRecommendation, ParserLocale } from './types'

export interface ChecklistEvalContext {
    rawText: string
    direction: 'long' | 'short' | null
    entryPrice: number | null
    stopLoss: number | null
    targetPrice: number | null
    setupTag: string | null
    structuredThesis: string
    locale?: ParserLocale
}

const HARD_FILTER_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
    { pattern: /hard\s*filter[^\n.,;)]{0,24}/gi, label: 'Hard Filter' },
    { pattern: /pra[-\s]*true\s*open|pre[-\s]*true\s*open/gi, label: 'pra-True Open' },
    { pattern: /dilarang\s+keras\s+active|jangan\s+entry|dilarang\s+entry/gi, label: 'larangan entry' },
    { pattern: /news\s+besar|high\s+impact\s+news|red\s+folder|berita\s+besar/gi, label: 'news besar' },
    { pattern: /no\s+trade\s+zone|skip\s+dulu/gi, label: 'kondisi skip' },
]

const SAFE_TIME_PATTERNS: ReadonlyArray<RegExp> = [
    /bebas\s+news|tidak\s+ada\s+news|tanpa\s+news|no\s+high\s+impact/i,
    /di\s+luar\s+hard\s*filter|lolos\s+hard\s*filter|hard\s*filter\s*(?:aman|clear|ok|pass)/i,
    /bukan\s+saat\s+news|aman\s+dari\s+berita|di\s+luar\s+q1/i,
]

const CHECKLIST_COPY = {
    jv: {
        manual: 'Perlu dicek manual',
        hardFilter: (snippet: string) => `Teks nyebut ${snippet}`,
        timeSafe: 'Teks nyatakake filter berita/wektu aman',
        timeUnknown: 'Ora ana konfirmasi jelas ing teks',
        slMissing: 'Stop Loss ora ditemokake ing teks',
        slInvalidDir: (sl: number, entry: number) =>
            `Arah Stop Loss (${sl}) ora valid marang entry (${entry})`,
        slValid: (sl: number, dir: string) => `Stop Loss ${sl} valid kanggo ${dir}`,
        slPresent: (sl: number) => `Stop Loss kecatet (${sl})`,
        rrIncomplete: 'Entry, SL, utawa TP durung lengkap kanggo ngitung RR',
        rrInvalid: 'Urutan harga Entry/SL/TP ora valid',
        rrPass: (rr: string, threshold: number) => `RR rencana 1:${rr} nyukupi >= 1:${threshold}`,
        rrFail: (rr: string, threshold: number) => `RR rencana 1:${rr} ing ngisor 1:${threshold}`,
        setupFound: (setup: string) => `Setup kecatet: ${setup}`,
        thesisFound: 'Tesis lan rencana setup ditulis ing teks',
        setupMissing: 'Setup utawa playbook durung jelas ing teks',
    },
    id: {
        manual: 'Perlu verifikasi manual',
        hardFilter: (snippet: string) => `Teks menyebut ${snippet}`,
        timeSafe: 'Teks menyatakan filter berita/waktu aman',
        timeUnknown: 'Tidak ada konfirmasi eksplisit di teks',
        slMissing: 'Stop Loss tidak ditemukan di teks',
        slInvalidDir: (sl: number, entry: number) =>
            `Arah Stop Loss (${sl}) tidak valid terhadap entry (${entry})`,
        slValid: (sl: number, dir: string) => `Stop Loss ${sl} valid untuk ${dir}`,
        slPresent: (sl: number) => `Stop Loss tercantum (${sl})`,
        rrIncomplete: 'Entry, SL, atau TP belum lengkap untuk hitung RR',
        rrInvalid: 'Orientasi harga Entry/SL/TP tidak valid',
        rrPass: (rr: string, threshold: number) => `RR rencana 1:${rr} memenuhi >= 1:${threshold}`,
        rrFail: (rr: string, threshold: number) => `RR rencana 1:${rr} di bawah 1:${threshold}`,
        setupFound: (setup: string) => `Setup tercatat: ${setup}`,
        thesisFound: 'Tesis dan rencana setup tertulis di teks',
        setupMissing: 'Setup atau playbook belum jelas di teks',
    },
    en: {
        manual: 'Needs manual verification',
        hardFilter: (snippet: string) => `Text mentions ${snippet}`,
        timeSafe: 'Text confirms news/time filter is clear',
        timeUnknown: 'No explicit confirmation in text',
        slMissing: 'Stop Loss not found in text',
        slInvalidDir: (sl: number, entry: number) =>
            `Stop Loss (${sl}) direction conflicts with entry (${entry})`,
        slValid: (sl: number, dir: string) => `Stop Loss ${sl} is valid for ${dir}`,
        slPresent: (sl: number) => `Stop Loss listed (${sl})`,
        rrIncomplete: 'Entry, SL, or TP incomplete to compute RR',
        rrInvalid: 'Invalid Entry/SL/TP price orientation',
        rrPass: (rr: string, threshold: number) => `Planned RR 1:${rr} meets >= 1:${threshold}`,
        rrFail: (rr: string, threshold: number) => `Planned RR 1:${rr} is below 1:${threshold}`,
        setupFound: (setup: string) => `Setup noted: ${setup}`,
        thesisFound: 'Thesis and setup plan are stated in text',
        setupMissing: 'Setup or playbook is unclear in text',
    },
} as const

function extractRrThreshold(label: string): number {
    // Contoh: "RR minimal 1:2", "R:R >= 1:2.5", "RRR >= 2"
    const ratioMatch = label.match(/1\s*:\s*(\d+(?:[.,]\d+)?)/)
    if (ratioMatch?.[1]) {
        const parsed = Number(ratioMatch[1].replace(',', '.'))
        if (Number.isFinite(parsed) && parsed > 0) return parsed
    }

    const numMatch = label.match(/(?:>=|>|min(?:imal)?)\s*(\d+(?:[.,]\d+)?)/i)
    if (numMatch?.[1]) {
        const parsed = Number(numMatch[1].replace(',', '.'))
        if (Number.isFinite(parsed) && parsed > 0) return parsed
    }

    return 1.5
}

function isRiskSizingLabel(lower: string): boolean {
    return /risk\s*%|risiko\s*%|ukuran\s+posisi|position\s+size|\blot\b|\bmodal\b|margin\s+aman|leverage|max\s+loss|kerugian\s+maks/.test(
        lower
    )
}

function isNewsOrTimeFilterLabel(lower: string): boolean {
    return /\bnews\b|berita|hard\s*filter|\bq1\b|true\s*open|fomc|\bcpi\b|\bnfp\b|jadwal\s+rilis|filter\s+waktu|kill\s*zone/.test(
        lower
    )
}

function isStopLossLabel(lower: string): boolean {
    return /stop\s*loss|\bsl\b|cut\s*loss|stoploss|batas\s+rugi/.test(lower)
}

function isRrLabel(lower: string): boolean {
    return /\brrr\b|\br\s*:\s*r\b|risk[\s/:]*reward|\bplanned\s*rr\b|\brr\b/.test(lower)
}

function isPlaybookOrSetupLabel(lower: string): boolean {
    return /playbook|setup|strategi|strategy|plan\s+trading|rencana\s+setup|aturan\s+entry/.test(
        lower
    )
}

/**
 * Mengevaluasi rekomendasi centang checklist secara konservatif agar
 * meminimalkan false positive dari parser lokal deterministik.
 */
export function evaluateChecklist(
    labels: string[],
    ctx: ChecklistEvalContext
): ChecklistRecommendation[] {
    const copy = CHECKLIST_COPY[ctx.locale ?? 'id']

    return labels.map((label) => {
        const lower = label.toLowerCase()

        // 1. Evaluasi label ukuran risiko / psikologi secara manual agar tidak salah centang
        if (isRiskSizingLabel(lower)) {
            return {
                label,
                checked: false,
                reason: copy.manual,
            }
        }

        // 2. Evaluasi seluruh kemunculan filter berita / waktu / Hard Filter Q1
        if (isNewsOrTimeFilterLabel(lower)) {
            const hasSafeConfirmation = SAFE_TIME_PATTERNS.some((safePattern) =>
                safePattern.test(ctx.rawText)
            )
            for (const item of HARD_FILTER_PATTERNS) {
                const regex = new RegExp(item.pattern.source, item.pattern.flags)
                for (const match of ctx.rawText.matchAll(regex)) {
                    const text = match[0]
                    if (!text) continue
                    const matchIdx = match.index ?? 0
                    const prefix = ctx.rawText
                        .slice(Math.max(0, matchIdx - 18), matchIdx)
                        .toLowerCase()
                    const isNegated =
                        /(?:bebas|tidak\s+ada|tanpa|no|bukan\s+saat|di\s+luar|lolos|aman\s+dari)\s*$/.test(
                            prefix
                        )
                    if (isNegated) continue
                    const snippet = text.replace(/\s+/g, ' ').trim()
                    return {
                        label,
                        checked: false,
                        reason: copy.hardFilter(snippet),
                    }
                }
            }
            if (hasSafeConfirmation) {
                return {
                    label,
                    checked: true,
                    reason: copy.timeSafe,
                }
            }
            return {
                label,
                checked: false,
                reason: copy.timeUnknown,
            }
        }

        // 3. Evaluasi keberadaan dan validitas arah Stop Loss
        if (isStopLossLabel(lower)) {
            if (ctx.stopLoss === null) {
                return {
                    label,
                    checked: false,
                    reason: copy.slMissing,
                }
            }
            if (ctx.direction && ctx.entryPrice !== null) {
                const validDirection =
                    ctx.direction === 'long'
                        ? ctx.stopLoss < ctx.entryPrice
                        : ctx.stopLoss > ctx.entryPrice
                if (!validDirection) {
                    return {
                        label,
                        checked: false,
                        reason: copy.slInvalidDir(ctx.stopLoss, ctx.entryPrice),
                    }
                }
                return {
                    label,
                    checked: true,
                    reason: copy.slValid(ctx.stopLoss, ctx.direction.toUpperCase()),
                }
            }
            return {
                label,
                checked: true,
                reason: copy.slPresent(ctx.stopLoss),
            }
        }

        // 4. Evaluasi rasio Risk:Reward
        if (isRrLabel(lower)) {
            const threshold = extractRrThreshold(label)
            if (
                !ctx.direction ||
                ctx.entryPrice === null ||
                ctx.stopLoss === null ||
                ctx.targetPrice === null
            ) {
                return {
                    label,
                    checked: false,
                    reason: copy.rrIncomplete,
                }
            }
            const rr = computePlannedRR(
                ctx.direction,
                ctx.entryPrice,
                ctx.stopLoss,
                ctx.targetPrice
            )
            if (rr === null) {
                return {
                    label,
                    checked: false,
                    reason: copy.rrInvalid,
                }
            }
            if (rr >= threshold) {
                return {
                    label,
                    checked: true,
                    reason: copy.rrPass(rr.toFixed(2), threshold),
                }
            }
            return {
                label,
                checked: false,
                reason: copy.rrFail(rr.toFixed(2), threshold),
            }
        }

        // 5. Evaluasi setup / playbook / strategi
        if (isPlaybookOrSetupLabel(lower)) {
            if (ctx.setupTag && ctx.setupTag.trim() !== '') {
                return {
                    label,
                    checked: true,
                    reason: copy.setupFound(ctx.setupTag),
                }
            }
            if (ctx.structuredThesis.trim() !== '') {
                return {
                    label,
                    checked: true,
                    reason: copy.thesisFound,
                }
            }
            return {
                label,
                checked: false,
                reason: copy.setupMissing,
            }
        }

        return {
            label,
            checked: false,
            reason: copy.manual,
        }
    })
}
