export type ParseEngine = 'local' | 'ai'
export type ParserLocale = 'jv' | 'id' | 'en'

export interface PriceCandidate {
    id: string
    label: string
    price: number
    note?: string
}

export interface ChecklistRecommendation {
    label: string
    checked: boolean
    reason: string
}

export interface ParsedTradePlan {
    engine: ParseEngine
    symbol: string | null
    direction: 'long' | 'short' | null
    entries: PriceCandidate[]
    defaultEntryId: string | null
    stopLoss: number | null
    stopLossNote: string | null
    targets: PriceCandidate[]
    defaultTargetId: string | null
    setupTag: string | null
    statusSetup: string | null
    confidenceLevel: string | null
    confluenceScore: string | null
    structuredThesis: string
    rawText: string
    suggestedTags: string[]
    checklistRecommendations: ChecklistRecommendation[]
    warnings: string[]
    confidenceScore: number
}
