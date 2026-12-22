import { normalizeTagName, type TradeDirection } from '@shared/domain'
import type { AiParsedTradePlan } from '@shared/ipc-contract'
import { pickDefaultEntryId, pickDefaultTargetId } from './deterministic'
import type { ParsedTradePlan } from './types'

function sanitizeEmDash(text: string): string {
    return text
        .replace(/ \u2014 /g, ', ')
        .replace(/ \u2014/g, ', ')
        .replace(/\u2014 /g, ', ')
        .replace(/\u2014/g, ', ')
}

/**
 * Memetakan hasil JSON tervalidasi dari command Rust `parse_trade_plan_with_ai`
 * ke kontrak `ParsedTradePlan` agar layar preview lokal & AI seragam.
 */
export function mapAiResultToParsed(
    ai: AiParsedTradePlan,
    rawText: string
): ParsedTradePlan {
    const entries = ai.entries
        .filter((e) => Number.isFinite(e.price) && e.price > 0)
        .map((e) => ({
            id: e.id,
            label: sanitizeEmDash(e.label),
            price: e.price,
            note: e.note ? sanitizeEmDash(e.note) : undefined,
        }))
    const targets = ai.targets
        .filter((t) => Number.isFinite(t.price) && t.price > 0)
        .map((t) => ({
            id: t.id,
            label: sanitizeEmDash(t.label),
            price: t.price,
            note: t.note ? sanitizeEmDash(t.note) : undefined,
        }))
    const direction: TradeDirection | null =
        ai.direction === 'long' || ai.direction === 'short' ? ai.direction : null

    const suggestedTags = Array.from(
        new Set(ai.suggestedTags.map((tag) => normalizeTagName(tag)).filter(Boolean))
    )

    return {
        engine: 'ai',
        symbol: ai.symbol ?? null,
        direction,
        entries,
        defaultEntryId: pickDefaultEntryId(entries),
        stopLoss: ai.stopLoss ?? null,
        stopLossNote: ai.stopLossNote ? sanitizeEmDash(ai.stopLossNote) : null,
        targets,
        defaultTargetId: pickDefaultTargetId(targets),
        setupTag: ai.setupTag ? sanitizeEmDash(ai.setupTag) : null,
        statusSetup: ai.statusSetup ? sanitizeEmDash(ai.statusSetup) : null,
        confidenceLevel: ai.confidenceLevel ? sanitizeEmDash(ai.confidenceLevel) : null,
        confluenceScore: null,
        structuredThesis: ai.structuredThesis ? sanitizeEmDash(ai.structuredThesis) : '',
        rawText,
        suggestedTags,
        checklistRecommendations: ai.checklistEvaluations.map((c) => ({
            label: c.label,
            checked: c.checked,
            reason: sanitizeEmDash(c.reason),
        })),
        warnings: ai.warnings.map((w) => sanitizeEmDash(w)),
        confidenceScore: 1,
    }
}
