import { describe, expect, it } from 'vitest'
import { parseNumericPrice, parseTradePlanLocal } from './index'

const SAMPLE_BEARISH_6_SECTION = `
# Trading Plan 6-Bagian

## Bagian 5: Rencana Eksekusi
| Parameter | Nilai |
| --- | --- |
| Bias | Bearish (Short) |
| Status Setup | PENDING (Conditional) [Mode Sweep / Pullback (Sekunder)] |
| Entry 1 (Aggressive) | \`44,957.1\` (mitigasi FVG M15) |
| Entry 2 (Conservative) | \`45,032.8\` (OTE 0.705) |
| Stop Loss | \`45,265.0\` (di atas swing high) |
| TP1 | \`44,120.0\` (internal low) |
| TP2 | \`43,665.0\` (DOL utama) |
| Alasan Entry | Reaksi pada bearish FVG dan IDM |
| Alasan SL | Invalidasi struktur M15 |
| Alasan TP1 | Likuiditas internal terdekat |
| Jarak Risiko (1R) | 307.9 pts
| R multiple TP1 | 2.7x

## Bagian 6: Ringkasan & Validasi
- **Total Skor:** 2/5
- **Confidence Level:** Low (2/5)
- **Trade Thesis:** Menunggu sweep likuiditas pra-True Open lalu konfirmasi CHoCH di M5. Saat ini masih Hard Filter 90m Q1 sehingga dilarang keras active sebelum penutupan Q1.
- **Invalidasi & Skenario Flip:** Close H1 di atas 45265.0 membatalkan bias bearish dan membuka skenario flip long.
`

describe('parseNumericPrice', () => {
    it('membersihkan backtick, koma ribuan, rasio, dan persen', () => {
        expect(parseNumericPrice('`44,957.1` (mitigasi FVG)')).toBe(44957.1)
        expect(parseNumericPrice('**45,265.0**')).toBe(45265)
        expect(parseNumericPrice('0.10x risk / 18.0% / 65000')).toBe(65000)
        expect(parseNumericPrice('hanya teks tanpa harga')).toBeNull()
    })
})

describe('parseTradePlanLocal', () => {
    it('mem-parsing Markdown 6-bagian Bearish dengan TP2 default dan menahan Hard Filter 90m Q1', () => {
        const checklist = [
            'Sesuai rencana risk %',
            'Tidak entry saat news besar / Hard Filter Q1',
            'Setup sesuai playbook',
            'Stop loss sudah ditentukan sebelum entry',
            'RR minimal 1:2',
        ]
        const parsed = parseTradePlanLocal(SAMPLE_BEARISH_6_SECTION, checklist)

        expect(parsed.engine).toBe('local')
        expect(parsed.symbol).toBeNull()
        expect(parsed.direction).toBe('short')
        expect(parsed.entries.map((e) => [e.id, e.price])).toEqual([
            ['E1', 44957.1],
            ['E2', 45032.8],
        ])
        expect(parsed.defaultEntryId).toBe('E1')
        expect(parsed.stopLoss).toBe(45265)
        expect(parsed.targets.map((t) => [t.id, t.price])).toEqual([
            ['TP1', 44120],
            ['TP2', 43665],
        ])
        expect(parsed.defaultTargetId).toBe('TP2')
        expect(parsed.setupTag).toBe('Mode Sweep / Pullback (Sekunder)')
        expect(parsed.statusSetup).toBe('PENDING (Conditional)')
        expect(parsed.confluenceScore).toBe('2/5')
        expect(parsed.confidenceLevel).toBe('Low (2/5)')
        expect(parsed.structuredThesis).toContain('Thesis:')
        expect(parsed.structuredThesis).toContain('Invalidasi & Flip:')
        expect(parsed.structuredThesis).not.toContain('\u2014')
        expect(parsed.suggestedTags).toContain('SMC')
        expect(parsed.suggestedTags).toContain('Sweep_Pullback')
        expect(parsed.suggestedTags).toContain('Pending')
        expect(parsed.suggestedTags).toContain('Confidence_Low')

        const byLabel = Object.fromEntries(
            parsed.checklistRecommendations.map((c) => [c.label, c])
        )
        expect(byLabel['Sesuai rencana risk %']?.checked).toBe(false)
        expect(byLabel['Tidak entry saat news besar / Hard Filter Q1']?.checked).toBe(false)
        expect(byLabel['Tidak entry saat news besar / Hard Filter Q1']?.reason.toLowerCase()).toContain(
            'hard filter'
        )
        expect(byLabel['Setup sesuai playbook']?.checked).toBe(true)
        expect(byLabel['Stop loss sudah ditentukan sebelum entry']?.checked).toBe(true)
        expect(byLabel['RR minimal 1:2']?.checked).toBe(true)
    })

    it('mem-parsing plan Bullish Long dengan 1 entry dan 1 TP (fallback TP1)', () => {
        const text = `
Pair: ETHUSDT
Bias: Bullish
Entry: 3200
SL: 3120
TP1: 3400
Setup: Breakout Retest
`
        const parsed = parseTradePlanLocal(text, ['RR minimal 1:2'])
        expect(parsed.symbol).toBe('ETHUSDT')
        expect(parsed.direction).toBe('long')
        expect(parsed.entries).toHaveLength(1)
        expect(parsed.defaultEntryId).toBe('E1')
        expect(parsed.stopLoss).toBe(3120)
        expect(parsed.targets).toHaveLength(1)
        expect(parsed.defaultTargetId).toBe('TP1')
        expect(parsed.setupTag).toBe('Breakout Retest')
        expect(parsed.checklistRecommendations[0]?.checked).toBe(true)
    })

    it('mem-parsing format key-value singkat satu baris dipisah pipe', () => {
        const text = 'BTCUSDT SHORT | Entry 65000 | SL 66200 | TP1 63000 | TP2 61500'
        const parsed = parseTradePlanLocal(text)

        expect(parsed.symbol).toBe('BTCUSDT')
        expect(parsed.direction).toBe('short')
        expect(parsed.entries[0]?.price).toBe(65000)
        expect(parsed.stopLoss).toBe(66200)
        expect(parsed.targets.map((t) => [t.id, t.price])).toEqual([
            ['TP1', 63000],
            ['TP2', 61500],
        ])
        expect(parsed.defaultTargetId).toBe('TP2')
    })

    it('memberi confidenceScore rendah dan saran Parse pakai AI untuk teks acak', () => {
        const parsed = parseTradePlanLocal('nanti kalau market bagus mungkin coba cari posisi aja')
        expect(parsed.confidenceScore).toBeLessThan(0.5)
        expect(parsed.warnings.some((w) => w.includes('Parse pakai AI'))).toBe(true)
    })

    it('mengevaluasi checklist konservatif untuk label id, en, dan jv', () => {
        const text = `
Pair: SOLUSDT
Side: Long
Entry: 150
Stop Loss: 145
TP1: 165
Setup: Continuation
Note: bebas news besar hari ini
`
        const parsed = parseTradePlanLocal(text, [
            'Tidak entry saat news besar',
            'Risk reward >= 1:2',
            'Stop loss wis ditentokake',
            'Aturan emosi tenang',
        ])
        const byLabel = Object.fromEntries(
            parsed.checklistRecommendations.map((c) => [c.label, c])
        )
        expect(byLabel['Tidak entry saat news besar']?.checked).toBe(true)
        expect(byLabel['Risk reward >= 1:2']?.checked).toBe(true)
        expect(byLabel['Stop loss wis ditentokake']?.checked).toBe(true)
        expect(byLabel['Aturan emosi tenang']?.checked).toBe(false)
    })

    it('menangani sel tabel terpotong dan harga dengan tanda kurung serta backtick', () => {
        const text = `
| Parameter | Nilai |
| --- | --- |
| Pair | \`AVAX/USDT\` |
| Bias | **Long** |
| Entry 1 | \`28.45\` (area demand H1
| SL | **27.90** (cut loss ketat) |
| TP1 | \`30.10\`
| TP2 | \`31.50\` (resistance H4
`
        const parsed = parseTradePlanLocal(text)
        expect(parsed.symbol).toBe('AVAXUSDT')
        expect(parsed.direction).toBe('long')
        expect(parsed.entries[0]?.price).toBe(28.45)
        expect(parsed.stopLoss).toBe(27.9)
        expect(parsed.targets.map((t) => t.price)).toEqual([30.1, 31.5])
        expect(parsed.defaultTargetId).toBe('TP2')
    })

    it('menangkap kemunculan kedua Hard Filter meskipun kemunculan pertama dinegasikan', () => {
        const text = `
Pair: BTCUSDT
Bias: Long
Entry: 65000
SL: 64000
TP1: 68000
Note: Di luar Hard Filter pagi. Namun sekarang masih Hard Filter 90m Q1.
`
        const parsed = parseTradePlanLocal(text, ['Tidak entry saat Hard Filter Q1'])
        expect(parsed.checklistRecommendations[0]?.checked).toBe(false)
        expect(parsed.checklistRecommendations[0]?.reason.toLowerCase()).toContain('90m q1')
    })

    it('menghindari salah tangkap baris Invalidasi / Stop Loss dan Trigger Stop Loss', () => {
        const text = `
| Parameter | Nilai |
| --- | --- |
| Pair | BTCUSDT |
| Bias | Short |
| Trigger Stop Loss | 5m close below 65000 |
| Invalidasi / Stop Loss | Close H1 di atas 66500 |
| Stop Loss | 66200 |
| Entry 1 | 65000 |
| TP1 | 62000 |
`
        const parsed = parseTradePlanLocal(text)
        expect(parsed.stopLoss).toBe(66200)
    })

    it('melokalisasi warning dan alasan checklist untuk locale jv dan en', () => {
        const jvParsed = parseTradePlanLocal('catetan acak', ['Aturan emosi'], 'jv')
        expect(jvParsed.warnings[0]).toContain('ora ditemokake')
        expect(jvParsed.checklistRecommendations[0]?.reason).toBe('Perlu dicek manual')

        const enParsed = parseTradePlanLocal('random note', ['Emotion rule'], 'en')
        expect(enParsed.warnings[0]).toContain('not found')
        expect(enParsed.checklistRecommendations[0]?.reason).toBe('Needs manual verification')
    })
})
