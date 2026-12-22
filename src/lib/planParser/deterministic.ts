import { normalizeTagName } from '@shared/domain'
import { evaluateChecklist } from './checklistEvaluator'
import type { ParsedTradePlan, ParserLocale, PriceCandidate } from './types'

const WARNING_COPY = {
    jv: {
        symbolMissing: 'Symbol ora ditemokake ing teks.',
        directionMissing: 'Bias / arah (Long/Short) ora ditemokake.',
        entryMissing: 'Harga Entry ora ditemokake.',
        stopLossMissing: 'Stop Loss ora ditemokake.',
        targetMissing: 'Target Take Profit (TP) ora ditemokake.',
        hardFilter: (snippet: string) => `Perhatian wektu: teks nyebut "${snippet}".`,
        statusSetup: (status: string) => `Status setup: ${status}.`,
        lowConfidence: 'Hasil parse lokal durung lengkap. Sampeyan bisa nyoba tombol "Parse nganggo AI".',
    },
    id: {
        symbolMissing: 'Symbol tidak ditemukan di teks.',
        directionMissing: 'Bias / arah (Long/Short) tidak ditemukan.',
        entryMissing: 'Harga Entry tidak ditemukan.',
        stopLossMissing: 'Stop Loss tidak ditemukan.',
        targetMissing: 'Target Take Profit (TP) tidak ditemukan.',
        hardFilter: (snippet: string) => `Perhatian waktu: teks menyebut "${snippet}".`,
        statusSetup: (status: string) => `Status setup: ${status}.`,
        lowConfidence: 'Hasil parse lokal kurang lengkap. Anda bisa mencoba tombol "Parse pakai AI".',
    },
    en: {
        symbolMissing: 'Symbol not found in text.',
        directionMissing: 'Bias / direction (Long/Short) not found.',
        entryMissing: 'Entry price not found.',
        stopLossMissing: 'Stop Loss not found.',
        targetMissing: 'Take Profit (TP) target not found.',
        hardFilter: (snippet: string) => `Time filter notice: text mentions "${snippet}".`,
        statusSetup: (status: string) => `Setup status: ${status}.`,
        lowConfidence: 'Local parse is incomplete. You can try the "Parse with AI" button.',
    },
} as const

/** Memilih ID entry default (prioritas `E1`, lalu kandidat pertama). */
export function pickDefaultEntryId(entries: PriceCandidate[]): string | null {
    return entries.find((e) => e.id.toUpperCase() === 'E1')?.id ?? entries[0]?.id ?? null
}

/** Memilih ID target default (prioritas `TP2`, fallback `TP1`, lalu target terakhir). */
export function pickDefaultTargetId(targets: PriceCandidate[]): string | null {
    return (
        targets.find((t) => t.id.toUpperCase() === 'TP2')?.id ??
        targets.find((t) => t.id.toUpperCase() === 'TP1')?.id ??
        targets[targets.length - 1]?.id ??
        null
    )
}

interface KeyValueEntry {
    key: string
    normalizedKey: string
    value: string
}

const KNOWN_QUOTES = '(?:USDT|USDC|USD|PERP)'

/** Membersihkan sintaks markdown dekoratif (bold, italic, backtick) dan spasi ganda. */
function cleanMarkdown(input: string): string {
    return input
        .replace(/\*\*/g, '')
        .replace(/`/g, '')
        .replace(/~~/g, '')
        .replace(/\u2014/g, ', ')
        .replace(/\s+/g, ' ')
        .trim()
}

/** Menghapus karakter penanda key agar pencocokan nama kolom lebih tahan variasi. */
function normalizeKey(raw: string): string {
    return cleanMarkdown(raw)
        .replace(/^#+\s*/, '')
        .replace(/^[-*]\s*/, '')
        .replace(/^\d+[.)]\s*/, '')
        .replace(/[:*]+$/g, '')
        .trim()
        .toLowerCase()
}

/**
 * Mengubah potongan teks nilai harga menjadi angka float valid.
 * Mengabaikan angka rasio (0.10x), persen (18%), R-multiple (2.5R), dan timeframe (15m/4H/90m).
 */
export function parseNumericPrice(raw: string): number | null {
    const cleaned = cleanMarkdown(raw)
        // Hapus isi rasio/timeframe/persen agar tidak salah diambil sebagai harga
        .replace(/\b\d+(?:[.,]\d+)?\s*(?:%|x\b|r\b|pts?\b|pips?\b|m\b|h\b|d\b|min\b|menit\b|jam\b)/gi, ' ')
        .replace(/\b1\s*:\s*\d+(?:[.,]\d+)?\b/g, ' ')
        .replace(/\b(?:e|tp|entry|target|q)\s*\d+\b/gi, ' ')

    // Ambil token angka utama, dukung pemisah ribuan koma (mis. 44,957.1) dan desimal titik/koma
    const match = cleaned.match(/\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\d+,\d+)/)
    if (!match?.[1]) return null

    let numStr = match[1]
    if (numStr.includes(',') && numStr.includes('.')) {
        // Format 44,957.1 -> hapus koma ribuan
        numStr = numStr.replace(/,/g, '')
    } else if (numStr.includes(',')) {
        // Format 44,957 (3 digit akhir) dianggap ribuan; 44,5 (1-2 digit akhir) dianggap desimal
        const parts = numStr.split(',')
        if (parts.length === 2 && parts[1] && parts[1].length <= 2) {
            numStr = `${parts[0]}.${parts[1]}`
        } else {
            numStr = numStr.replace(/,/g, '')
        }
    }

    const parsed = Number(numStr)
    if (!Number.isFinite(parsed) || parsed <= 0) return null
    return parsed
}

/** Mengambil catatan singkat di dalam kurung apabila ada di sel nilai harga. */
function extractShortNote(raw: string): string | undefined {
    const cleaned = cleanMarkdown(raw)
    const match = cleaned.match(/\(([^)]{2,80})\)/)
    const note = match?.[1]?.trim()
    return note && note.length > 0 ? note : undefined
}

/** Mengekstrak seluruh pasangan parameter/nilai dari tabel Markdown dan baris key-value. */
function extractEntriesFromText(rawText: string): KeyValueEntry[] {
    const entries: KeyValueEntry[] = []
    const lines = rawText.split(/\r?\n/)

    for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue

        // 1. Baris tabel Markdown (tahan juga terhadap kolom kanan yang terpotong)
        if (line.startsWith('|')) {
            // Abaikan baris separator |---|---|
            if (/^\|[\s:|-]+\|?\s*$/.test(line)) continue
            const parts = line
                .replace(/^\|/, '')
                .replace(/\|$/, '')
                .split('|')
                .map((p) => p.trim())

            if (parts.length >= 2) {
                const key = cleanMarkdown(parts[0] ?? '')
                const value = cleanMarkdown(parts.slice(1).join(' | '))
                if (!key || !value) continue
                const norm = normalizeKey(key)
                if (norm === 'parameter' || norm === 'field' || norm === 'item') continue
                entries.push({ key, normalizedKey: norm, value })
            }
            continue
        }

        // 2. Baris singkat dipisah pipe, mis. "BTCUSDT SHORT | Entry 65000 | SL 66200 | TP1 63000"
        if (line.includes('|') && !line.startsWith('|')) {
            const segments = line.split('|').map((s) => cleanMarkdown(s))
            for (const seg of segments) {
                if (!seg) continue
                const kvMatch = seg.match(/^([^:]{1,40}):\s*(.+)$/)
                if (kvMatch?.[1] && kvMatch[2]) {
                    const key = kvMatch[1].trim()
                    entries.push({
                        key,
                        normalizedKey: normalizeKey(key),
                        value: kvMatch[2].trim(),
                    })
                    continue
                }
                const spaceMatch = seg.match(
                    /^(entry\s*\d*|e\d+|sl|stop\s*loss|tp\s*\d*|take\s*profit\s*\d*|target\s*\d*|bias|arah|direction|side)\s+(.+)$/i
                )
                if (spaceMatch?.[1] && spaceMatch[2]) {
                    const key = spaceMatch[1].trim()
                    entries.push({
                        key,
                        normalizedKey: normalizeKey(key),
                        value: spaceMatch[2].trim(),
                    })
                }
            }
            continue
        }

        // 3. Baris key-value biasa "Key: Value" (termasuk bullet markdown "- **SL:** 65000")
        const cleanLine = line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, '')
        const colonMatch = cleanLine.match(/^\*{0,2}([^:*\n]{1,50}?)\*{0,2}\s*:\s*\*{0,2}(.+)$/)
        if (colonMatch?.[1] && colonMatch[2]) {
            const key = cleanMarkdown(colonMatch[1])
            const value = cleanMarkdown(colonMatch[2])
            if (key && value && !/^https?$/i.test(key)) {
                entries.push({
                    key,
                    normalizedKey: normalizeKey(key),
                    value,
                })
            }
        }
    }

    return entries
}

function detectDirectionFromValue(value: string): 'long' | 'short' | null {
    const lower = value.toLowerCase()
    if (/\b(bearish|short|sell|jual)\b/.test(lower)) return 'short'
    if (/\b(bullish|long|buy|beli)\b/.test(lower)) return 'long'
    return null
}

function normalizeSymbolCandidate(raw: string): string | null {
    const cleaned = cleanMarkdown(raw)
        .toUpperCase()
        .replace(/[^A-Z0-9/_-]/g, '')
        .replace(/[/_-]/g, '')
    if (cleaned.length < 4 || cleaned.length > 20) return null
    return cleaned
}

function extractSymbol(rawText: string, entries: KeyValueEntry[]): string | null {
    for (const e of entries) {
        if (/^(pair|symbol|asset|ticker|koin|coin|instrumen)$/.test(e.normalizedKey)) {
            const pairMatch = e.value
                .toUpperCase()
                .match(new RegExp(`\\b([A-Z0-9]{2,12})(?:[/_-])?(${KNOWN_QUOTES})\\b`))
            if (pairMatch?.[1] && pairMatch[2]) {
                return `${pairMatch[1]}${pairMatch[2]}`
            }
            const firstToken = e.value.split(/\s+/)[0] ?? ''
            const normalized = normalizeSymbolCandidate(firstToken)
            if (normalized) return normalized
        }
    }

    const globalPairMatch = cleanMarkdown(rawText)
        .toUpperCase()
        .match(new RegExp(`\\b([A-Z0-9]{2,12})(?:[/_-])?(${KNOWN_QUOTES})\\b`))
    if (globalPairMatch?.[1] && globalPairMatch[2]) {
        return `${globalPairMatch[1]}${globalPairMatch[2]}`
    }

    return null
}

function extractDirection(rawText: string, entries: KeyValueEntry[]): 'long' | 'short' | null {
    for (const e of entries) {
        if (/\b(bias|arah|direction|side|posisi)\b/.test(e.normalizedKey)) {
            const dir = detectDirectionFromValue(e.value)
            if (dir) return dir
        }
    }

    // Fallback pola inline seperti "BTCUSDT SHORT" atau "ETHUSDT LONG"
    const inlineMatch = cleanMarkdown(rawText).match(
        new RegExp(`\\b[A-Z0-9]{2,12}(?:[/_-])?${KNOWN_QUOTES}\\s+(LONG|SHORT|BULLISH|BEARISH)\\b`, 'i')
    )
    if (inlineMatch?.[1]) {
        return detectDirectionFromValue(inlineMatch[1])
    }

    return null
}

function upsertCandidate(list: PriceCandidate[], candidate: PriceCandidate): void {
    const existingIdx = list.findIndex((item) => item.id === candidate.id)
    if (existingIdx === -1) {
        list.push(candidate)
    } else if (list[existingIdx] && !list[existingIdx]!.note && candidate.note) {
        list[existingIdx] = { ...list[existingIdx]!, note: candidate.note }
    }
}

function isReasonOrMetricKey(normalizedKey: string): boolean {
    return /\b(alasan|reason|invalidasi|invalidation|trigger|konfirmasi|jarak|distance|r\s*multiple|r-multiple|rr\b|rasio|waktu|time|risk\s*%|sizing|size|margin|leverage|fee)\b/.test(
        normalizedKey
    )
}

function extractPriceCandidates(
    entries: KeyValueEntry[],
    config: {
        idPrefix: string
        numberedPattern: RegExp
        singlePattern: RegExp
        defaultSingleLabel: string
        useRawKeyForNumbered: boolean
    }
): PriceCandidate[] {
    const candidates: PriceCandidate[] = []

    for (const e of entries) {
        const key = e.normalizedKey
        if (isReasonOrMetricKey(key)) continue

        const numberedMatch = key.match(config.numberedPattern)
        if (numberedMatch?.[1]) {
            const price = parseNumericPrice(e.value)
            if (price !== null) {
                const idx = numberedMatch[1]
                upsertCandidate(candidates, {
                    id: `${config.idPrefix}${idx}`,
                    label:
                        config.useRawKeyForNumbered && e.key.length > 2
                            ? e.key
                            : `${config.idPrefix}${idx}`,
                    price,
                    note: extractShortNote(e.value),
                })
            }
            continue
        }

        if (config.singlePattern.test(key)) {
            const price = parseNumericPrice(e.value)
            if (price !== null) {
                upsertCandidate(candidates, {
                    id: `${config.idPrefix}1`,
                    label: config.defaultSingleLabel,
                    price,
                    note: extractShortNote(e.value),
                })
            }
        }
    }

    candidates.sort((a, b) => a.id.localeCompare(b.id))
    return candidates
}

function extractEntries(entries: KeyValueEntry[]): PriceCandidate[] {
    return extractPriceCandidates(entries, {
        idPrefix: 'E',
        numberedPattern: /^(?:entry|e)\s*(\d)\b/,
        singlePattern: /^(entry|entry\s*price|entry\s*zone|harga\s*entry)$/,
        defaultSingleLabel: 'Entry 1',
        useRawKeyForNumbered: true,
    })
}

function extractStopLoss(entries: KeyValueEntry[]): { price: number | null; note: string | null } {
    for (const e of entries) {
        const key = e.normalizedKey
        if (isReasonOrMetricKey(key)) continue
        if (/^(?:stop\s*loss|stoploss|\bsl\b)(?:\s*\([^)]*\))?$/.test(key)) {
            const price = parseNumericPrice(e.value)
            if (price !== null) {
                return {
                    price,
                    note: extractShortNote(e.value) ?? null,
                }
            }
        }
    }
    return { price: null, note: null }
}

function extractTargets(entries: KeyValueEntry[]): PriceCandidate[] {
    return extractPriceCandidates(entries, {
        idPrefix: 'TP',
        numberedPattern: /^(?:tp|take\s*profit|target)\s*(\d)\b/,
        singlePattern: /^(?:tp|take\s*profit|target)(?:\s*price)?$/,
        defaultSingleLabel: 'TP1',
        useRawKeyForNumbered: false,
    })
}

function extractFieldByPattern(entries: KeyValueEntry[], pattern: RegExp): string | null {
    for (const e of entries) {
        if (pattern.test(e.normalizedKey)) {
            return e.value
        }
    }
    return null
}

function extractSetupAndStatus(entries: KeyValueEntry[]): {
    setupTag: string | null
    statusSetup: string | null
} {
    const statusRaw = extractFieldByPattern(entries, /^status(?:\s+setup)?$/)
    let statusSetup: string | null = null
    let setupTag: string | null = null

    if (statusRaw) {
        const bracketMatch = statusRaw.match(/\[([^\]]+)\]/)
        if (bracketMatch?.[1]) {
            setupTag = cleanMarkdown(bracketMatch[1])
            statusSetup = cleanMarkdown(statusRaw.replace(bracketMatch[0], ''))
        } else {
            statusSetup = cleanMarkdown(statusRaw)
        }
    }

    if (!setupTag) {
        const explicitSetup = extractFieldByPattern(
            entries,
            /^(setup|strategi|strategy|mode\s*eksekusi|playbook|tipe\s*setup)$/
        )
        if (explicitSetup) {
            setupTag = cleanMarkdown(explicitSetup)
        }
    }

    return {
        setupTag: setupTag || null,
        statusSetup: statusSetup || null,
    }
}

function extractConfidenceAndScore(entries: KeyValueEntry[]): {
    confluenceScore: string | null
    confidenceLevel: string | null
} {
    const scoreRaw = extractFieldByPattern(entries, /total\s*skor|skor\s*konfluensi|^skor$|^score$/)
    const confRaw = extractFieldByPattern(entries, /confidence\s*level|^confidence$|^keyakinan$/)

    let confluenceScore: string | null = scoreRaw ? cleanMarkdown(scoreRaw) : null
    if (!confluenceScore && confRaw) {
        const scoreInConf = confRaw.match(/\b(\d+\s*\/\s*\d+)\b/)
        if (scoreInConf?.[1]) {
            confluenceScore = scoreInConf[1].replace(/\s+/g, '')
        }
    }

    return {
        confluenceScore,
        confidenceLevel: confRaw ? cleanMarkdown(confRaw) : null,
    }
}

function buildSuggestedTags(
    rawText: string,
    setupTag: string | null,
    statusSetup: string | null,
    confidenceLevel: string | null
): string[] {
    const candidates: string[] = []
    const lowerText = rawText.toLowerCase()

    if (/\b(fvg|idm|inducement|dol|ote|htf|ltf|bos|choch|order\s*block|liquidity|sweep|smc)\b/i.test(rawText)) {
        candidates.push('SMC')
    }

    const setupSource = `${setupTag ?? ''} ${lowerText}`
    if (/sweep|pullback/.test(setupSource.toLowerCase())) {
        candidates.push('Sweep_Pullback')
    } else if (/continuation/.test(setupSource.toLowerCase())) {
        candidates.push('Continuation')
    } else if (/breakout/.test(setupSource.toLowerCase())) {
        candidates.push('Breakout')
    } else if (/reversal/.test(setupSource.toLowerCase())) {
        candidates.push('Reversal')
    }

    if (statusSetup) {
        if (/pending/i.test(statusSetup)) {
            candidates.push('Pending')
        } else if (/active|aktif|market/i.test(statusSetup)) {
            candidates.push('Active')
        } else if (/limit/i.test(statusSetup)) {
            candidates.push('Limit')
        }
    }

    if (confidenceLevel) {
        if (/high|tinggi/i.test(confidenceLevel)) {
            candidates.push('Confidence_High')
        } else if (/medium|sedang/i.test(confidenceLevel)) {
            candidates.push('Confidence_Medium')
        } else if (/low|rendah/i.test(confidenceLevel)) {
            candidates.push('Confidence_Low')
        }
    }

    const seen = new Set<string>()
    const result: string[] = []
    for (const raw of candidates) {
        const clean = normalizeTagName(raw)
        if (!clean) continue
        const key = clean.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        result.push(clean)
    }
    return result
}

function buildStructuredThesis(params: {
    tradeThesis: string | null
    entries: PriceCandidate[]
    stopLoss: number | null
    targets: PriceCandidate[]
    alasanEntry: string | null
    alasanSl: string | null
    alasanTp: string | null
    statusSetup: string | null
    confluenceScore: string | null
    confidenceLevel: string | null
    invalidation: string | null
}): string {
    const lines: string[] = []

    if (params.tradeThesis) {
        lines.push(`Thesis: ${params.tradeThesis}`)
    }

    const levelParts: string[] = []
    if (params.entries.length > 0) {
        levelParts.push(params.entries.map((e) => `${e.id} ${e.price}`).join(' / '))
    }
    if (params.stopLoss !== null) {
        levelParts.push(`SL ${params.stopLoss}`)
    }
    if (params.targets.length > 0) {
        levelParts.push(params.targets.map((t) => `${t.id} ${t.price}`).join(' / '))
    }
    if (levelParts.length > 0) {
        lines.push(`Rencana Level: ${levelParts.join(' | ')}`)
    }

    const reasonParts: string[] = []
    if (params.alasanEntry) reasonParts.push(`Entry: ${params.alasanEntry}`)
    if (params.alasanSl) reasonParts.push(`SL: ${params.alasanSl}`)
    if (params.alasanTp) reasonParts.push(`TP: ${params.alasanTp}`)
    if (reasonParts.length > 0) {
        lines.push(`Alasan: ${reasonParts.join('; ')}`)
    }

    const statusParts: string[] = []
    if (params.statusSetup) statusParts.push(params.statusSetup)
    if (params.confluenceScore) statusParts.push(`Skor ${params.confluenceScore}`)
    if (params.confidenceLevel) statusParts.push(`Confidence ${params.confidenceLevel}`)
    if (statusParts.length > 0) {
        lines.push(`Status & Confidence: ${statusParts.join(' | ')}`)
    }

    if (params.invalidation) {
        lines.push(`Invalidasi & Flip: ${params.invalidation}`)
    }

    return lines.join('\n')
}

/**
 * Parser lokal deterministik untuk format Trading Plan Markdown 6-bagian
 * maupun catatan key-value singkat. Berjalan 100% offline tanpa jaringan.
 */
export function parseTradePlanLocal(
    rawText: string,
    activeChecklistLabels: string[] = [],
    locale: ParserLocale = 'id'
): ParsedTradePlan {
    const trimmed = rawText.trim()
    const warnCopy = WARNING_COPY[locale]
    if (!trimmed) {
        return {
            engine: 'local',
            symbol: null,
            direction: null,
            entries: [],
            defaultEntryId: null,
            stopLoss: null,
            stopLossNote: null,
            targets: [],
            defaultTargetId: null,
            setupTag: null,
            statusSetup: null,
            confidenceLevel: null,
            confluenceScore: null,
            structuredThesis: '',
            rawText,
            suggestedTags: [],
            checklistRecommendations: evaluateChecklist(activeChecklistLabels, {
                rawText: '',
                direction: null,
                entryPrice: null,
                stopLoss: null,
                targetPrice: null,
                setupTag: null,
                structuredThesis: '',
                locale,
            }),
            warnings: [],
            confidenceScore: 0,
        }
    }

    const kvEntries = extractEntriesFromText(trimmed)
    const symbol = extractSymbol(trimmed, kvEntries)
    const direction = extractDirection(trimmed, kvEntries)
    const entries = extractEntries(kvEntries)
    const stopLossInfo = extractStopLoss(kvEntries)
    const targets = extractTargets(kvEntries)
    const { setupTag, statusSetup } = extractSetupAndStatus(kvEntries)
    const { confluenceScore, confidenceLevel } = extractConfidenceAndScore(kvEntries)

    const tradeThesis = extractFieldByPattern(kvEntries, /trade\s*thesis|^thesis$|^tesis$/)
    const invalidation = extractFieldByPattern(kvEntries, /invalidasi|invalidation|flip/)
    const alasanEntry = extractFieldByPattern(kvEntries, /alasan\s*entry|entry\s*reason/)
    const alasanSl = extractFieldByPattern(kvEntries, /alasan\s*sl|alasan\s*stop\s*loss|sl\s*reason/)
    const alasanTp = extractFieldByPattern(kvEntries, /alasan\s*tp|alasan\s*target|tp\s*reason/)

    const defaultEntryId = pickDefaultEntryId(entries)
    const defaultTargetId = pickDefaultTargetId(targets)

    const defaultEntryPrice = entries.find((e) => e.id === defaultEntryId)?.price ?? null
    const defaultTargetPrice = targets.find((t) => t.id === defaultTargetId)?.price ?? null

    const structuredThesis = buildStructuredThesis({
        tradeThesis,
        entries,
        stopLoss: stopLossInfo.price,
        targets,
        alasanEntry,
        alasanSl,
        alasanTp,
        statusSetup,
        confluenceScore,
        confidenceLevel,
        invalidation,
    })

    const suggestedTags = buildSuggestedTags(trimmed, setupTag, statusSetup, confidenceLevel)

    const warnings: string[] = []
    if (!symbol) warnings.push(warnCopy.symbolMissing)
    if (!direction) warnings.push(warnCopy.directionMissing)
    if (entries.length === 0) warnings.push(warnCopy.entryMissing)
    if (stopLossInfo.price === null) warnings.push(warnCopy.stopLossMissing)
    if (targets.length === 0) warnings.push(warnCopy.targetMissing)

    const hardFilterMatch = trimmed.match(/hard\s*filter[^\n.,;)]{0,24}/i)
    if (hardFilterMatch?.[0]) {
        warnings.push(warnCopy.hardFilter(cleanMarkdown(hardFilterMatch[0])))
    } else if (statusSetup && /pending/i.test(statusSetup)) {
        warnings.push(warnCopy.statusSetup(statusSetup))
    }

    // Hitung skor kelengkapan parsing lokal (0..1)
    let score = 0
    if (symbol) score += 0.15
    if (direction) score += 0.15
    if (entries.length > 0) score += 0.2
    if (stopLossInfo.price !== null) score += 0.2
    if (targets.length > 0) score += 0.15
    if (setupTag || tradeThesis) score += 0.15
    const confidenceScore = Number(Math.min(1, score).toFixed(2))

    if (confidenceScore < 0.5) {
        warnings.push(warnCopy.lowConfidence)
    }

    const checklistRecommendations = evaluateChecklist(activeChecklistLabels, {
        rawText: trimmed,
        direction,
        entryPrice: defaultEntryPrice,
        stopLoss: stopLossInfo.price,
        targetPrice: defaultTargetPrice,
        setupTag,
        structuredThesis,
        locale,
    })

    return {
        engine: 'local',
        symbol,
        direction,
        entries,
        defaultEntryId,
        stopLoss: stopLossInfo.price,
        stopLossNote: stopLossInfo.note,
        targets,
        defaultTargetId,
        setupTag,
        statusSetup,
        confidenceLevel,
        confluenceScore,
        structuredThesis,
        rawText,
        suggestedTags,
        checklistRecommendations,
        warnings,
        confidenceScore,
    }
}
