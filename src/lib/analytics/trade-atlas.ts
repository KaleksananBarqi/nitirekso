import type { TradeDetail } from '../../../shared/domain'
import { safeNetPnl } from './performance-report'
import {
    QT_90M_ORDER,
    QT_DAILY_ORDER,
    QT_WEEKLY_ORDER,
    resolveQtMoment,
    type QtAnalyticsReport,
    type QtMoment
} from './quarterly-theory'

export type AtlasLobeMode =
    | 'qtDaily'
    | 'qt90m'
    | 'qtWeekly'
    | 'setupTag'
    | 'emotion'
    | 'primaryTag'

export type AtlasEdgeMode =
    | 'sharedTags'
    | 'sameSetup'
    | 'sameEmotion'
    | 'sameSymbol'
    | 'streakChain'

export interface AtlasLobe {
    id: string
    labelKey?: string
    labelFallback: string
    center: { x: number; y: number; z: number }
    flatCenter: { x: number; y: number }
    tradeCount: number
    wins: number
    losses: number
    netPnl: number
    winRate: number | null
}

export interface AtlasNode {
    tradeId: number
    detail: TradeDetail
    qt: QtMoment
    lobeId: string
    netPnl: number
    outcome: 'profit' | 'loss' | 'flat'
    position3d: { x: number; y: number; z: number }
    position2d: { x: number; y: number }
    radius: number
    tagNames: string[]
}

export interface AtlasEdge {
    id: string
    sourceTradeId: number
    targetTradeId: number
    mode: AtlasEdgeMode
    weight: number
    reasonLabel: string
    isPrimaryVisible: boolean
}

export interface AtlasGraph {
    lobeMode: AtlasLobeMode
    edgeMode: AtlasEdgeMode
    lobes: AtlasLobe[]
    nodes: AtlasNode[]
    edges: AtlasEdge[]
    availableTags: { name: string; count: number }[]
    adjacencyByTradeId: Map<number, AtlasEdge[]>
}

export interface BuildAtlasOptions {
    lobeMode: AtlasLobeMode
    edgeMode: AtlasEdgeMode
    hidePnl: boolean
    qtReport?: QtAnalyticsReport
    maxDefaultDegree?: number
}

const MAX_ADJACENCY_PER_NODE = 12
const DEFAULT_MAX_DEGREE = 3
const PRIVACY_UNIFORM_RADIUS = 6

/**
 * PRNG deterministik mulberry32 agar posisi 3D/2D node tidak meloncat antar re-render.
 */
function mulberry32(seed: number): () => number {
    let a = seed >>> 0
    return () => {
        a |= 0
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function resolveLobeId(detail: TradeDetail, qt: QtMoment, lobeMode: AtlasLobeMode): string {
    switch (lobeMode) {
        case 'qtDaily':
            return qt.daily
        case 'qt90m':
            return qt.cycle90m
        case 'qtWeekly':
            return qt.weekly
        case 'setupTag':
            return detail.journal?.setupTag?.trim() || '__none__'
        case 'emotion':
            return detail.journal?.emotionTag?.trim() || '__none__'
        case 'primaryTag':
            return detail.tags[0]?.name?.trim() || '__none__'
    }
}

function resolveLobeLabelMeta(
    id: string,
    lobeMode: AtlasLobeMode
): { labelKey?: string; labelFallback: string } {
    if (lobeMode === 'qtDaily' || lobeMode === 'qt90m' || lobeMode === 'qtWeekly') {
        return { labelKey: `qt.bucket.${id}`, labelFallback: id }
    }
    if (id === '__none__') {
        return { labelKey: 'atlas.lobe.untagged', labelFallback: 'Tanpa Label' }
    }
    return { labelFallback: id }
}

function sortLobeIds(ids: string[], lobeMode: AtlasLobeMode, countById: Map<string, number>): string[] {
    if (lobeMode === 'qtDaily') {
        return QT_DAILY_ORDER.filter((id) => ids.includes(id))
    }
    if (lobeMode === 'qt90m') {
        return QT_90M_ORDER.filter((id) => ids.includes(id))
    }
    if (lobeMode === 'qtWeekly') {
        return QT_WEEKLY_ORDER.filter((id) => ids.includes(id))
    }
    return [...ids].sort((a, b) => {
        if (a === '__none__') return 1
        if (b === '__none__') return -1
        const diff = (countById.get(b) ?? 0) - (countById.get(a) ?? 0)
        return diff !== 0 ? diff : a.localeCompare(b)
    })
}

/**
 * Menempatkan pusat N lobe pada bola 3D (Fibonacci Sphere) dan lingkaran 2D simetris.
 */
function computeLobeCenters(count: number): {
    center: { x: number; y: number; z: number }
    flatCenter: { x: number; y: number }
}[] {
    if (count <= 0) return []
    if (count === 1) {
        return [{ center: { x: 0, y: 0, z: 0 }, flatCenter: { x: 0, y: 0 } }]
    }

    const result: {
        center: { x: number; y: number; z: number }
        flatCenter: { x: number; y: number }
    }[] = []
    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    const radius3d = 1.0
    const radius2d = 1.0

    for (let i = 0; i < count; i += 1) {
        const y = 1 - (i / (count - 1)) * 2
        const r = Math.sqrt(Math.max(0, 1 - y * y))
        const theta = goldenAngle * i
        const x = Math.cos(theta) * r * radius3d
        const z = Math.sin(theta) * r * radius3d

        const angle2d = (i / count) * Math.PI * 2 - Math.PI / 2
        result.push({
            center: { x, y: y * radius3d, z },
            flatCenter: {
                x: Math.cos(angle2d) * radius2d,
                y: Math.sin(angle2d) * radius2d
            }
        })
    }

    return result
}

function computeNodeRadius(netPnl: number, hidePnl: boolean): number {
    if (hidePnl) return PRIVACY_UNIFORM_RADIUS
    return 4.5 + Math.min(6.5, Math.log10(1 + Math.abs(netPnl)) * 2.1)
}

function formatStreakGap(diffMs: number): string {
    const totalMinutes = Math.max(0, Math.round(diffMs / 60000))
    if (totalMinutes < 60) return `${totalMinutes}m`
    const hours = Math.floor(totalMinutes / 60)
    const mins = totalMinutes % 60
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
}

interface CandidateEdge {
    a: number
    b: number
    weight: number
    timeDiff: number
    reasonLabel: string
}

function buildEdges(
    nodes: AtlasNode[],
    edgeMode: AtlasEdgeMode,
    maxDefaultDegree: number
): { edges: AtlasEdge[]; adjacencyByTradeId: Map<number, AtlasEdge[]> } {
    const adjacencyByTradeId = new Map<number, AtlasEdge[]>()
    for (const node of nodes) {
        adjacencyByTradeId.set(node.tradeId, [])
    }

    if (nodes.length < 2) {
        return { edges: [], adjacencyByTradeId }
    }

    const candidatesByNode = new Map<number, CandidateEdge[]>()
    for (const node of nodes) {
        candidatesByNode.set(node.tradeId, [])
    }

    const pushCandidate = (fromId: number, toId: number, weight: number, timeDiff: number, reasonLabel: string) => {
        const list = candidatesByNode.get(fromId)
        if (list) list.push({ a: fromId, b: toId, weight, timeDiff, reasonLabel })
    }

    if (edgeMode === 'streakChain') {
        const sorted = [...nodes].sort((a, b) => {
            if (a.detail.trade.entryTime !== b.detail.trade.entryTime) {
                return a.detail.trade.entryTime - b.detail.trade.entryTime
            }
            return a.tradeId - b.tradeId
        })

        const FOUR_HOURS_MS = 4 * 60 * 60 * 1000
        const edges: AtlasEdge[] = []

        for (let i = 0; i < sorted.length - 1; i += 1) {
            const curr = sorted[i]
            const next = sorted[i + 1]
            if (!curr || !next) continue

            const diffMs = Math.max(0, next.detail.trade.entryTime - curr.detail.trade.entryTime)
            const sameSessionDay = curr.qt.ny.nyDayKeyForSession === next.qt.ny.nyDayKeyForSession
            if (sameSessionDay || diffMs <= FOUR_HOURS_MS) {
                const isRevengeRisk = curr.outcome === 'loss' && next.outcome === 'loss'
                const edge: AtlasEdge = {
                    id: `streak-${curr.tradeId}-${next.tradeId}`,
                    sourceTradeId: curr.tradeId,
                    targetTradeId: next.tradeId,
                    mode: 'streakChain',
                    weight: isRevengeRisk ? 3 : 1,
                    reasonLabel: isRevengeRisk
                        ? `Streak ${formatStreakGap(diffMs)} · Revenge Risk`
                        : `Streak ${formatStreakGap(diffMs)}`,
                    isPrimaryVisible: true
                }
                edges.push(edge)
                adjacencyByTradeId.get(curr.tradeId)?.push(edge)
                adjacencyByTradeId.get(next.tradeId)?.push(edge)
            }
        }

        return { edges, adjacencyByTradeId }
    }

    if (edgeMode === 'sharedTags') {
        const tagToNodes = new Map<string, AtlasNode[]>()
        for (const node of nodes) {
            for (const tag of node.tagNames) {
                const list = tagToNodes.get(tag)
                if (list) list.push(node)
                else tagToNodes.set(tag, [node])
            }
        }

        const pairShared = new Map<string, { a: AtlasNode; b: AtlasNode; tags: string[] }>()
        for (const [tag, group] of tagToNodes) {
            if (group.length < 2) continue
            // Batasi pemindaian per tag pada 40 tetangga terdekat secara waktu untuk efisiensi O(N)
            const sortedGroup = [...group].sort(
                (x, y) => x.detail.trade.entryTime - y.detail.trade.entryTime
            )
            for (let i = 0; i < sortedGroup.length; i += 1) {
                const a = sortedGroup[i]
                if (!a) continue
                const limit = Math.min(sortedGroup.length, i + 1 + MAX_ADJACENCY_PER_NODE)
                for (let j = i + 1; j < limit; j += 1) {
                    const b = sortedGroup[j]
                    if (!b) continue
                    const minId = Math.min(a.tradeId, b.tradeId)
                    const maxId = Math.max(a.tradeId, b.tradeId)
                    const key = `${minId}-${maxId}`
                    const existing = pairShared.get(key)
                    if (existing) {
                        if (!existing.tags.includes(tag)) existing.tags.push(tag)
                    } else {
                        pairShared.set(key, { a, b, tags: [tag] })
                    }
                }
            }
        }

        for (const { a, b, tags } of pairShared.values()) {
            const weight = Math.min(3, tags.length)
            const timeDiff = Math.abs(a.detail.trade.entryTime - b.detail.trade.entryTime)
            const reasonLabel = `#${tags[0]}${tags.length > 1 ? ` +${tags.length - 1}` : ''}`
            pushCandidate(a.tradeId, b.tradeId, weight, timeDiff, reasonLabel)
            pushCandidate(b.tradeId, a.tradeId, weight, timeDiff, reasonLabel)
        }
    } else {
        const groups = new Map<string, AtlasNode[]>()
        for (const node of nodes) {
            let key: string | null = null
            if (edgeMode === 'sameSetup') key = node.detail.journal?.setupTag?.trim() || null
            else if (edgeMode === 'sameEmotion') key = node.detail.journal?.emotionTag?.trim() || null
            else if (edgeMode === 'sameSymbol') key = node.detail.trade.symbol?.trim() || null
            if (!key) continue
            const list = groups.get(key)
            if (list) list.push(node)
            else groups.set(key, [node])
        }

        for (const [groupKey, group] of groups) {
            if (group.length < 2) continue
            const sortedGroup = [...group].sort(
                (x, y) => x.detail.trade.entryTime - y.detail.trade.entryTime
            )
            for (let i = 0; i < sortedGroup.length; i += 1) {
                const a = sortedGroup[i]
                if (!a) continue
                const start = Math.max(0, i - Math.ceil(MAX_ADJACENCY_PER_NODE / 2))
                const end = Math.min(sortedGroup.length - 1, i + Math.ceil(MAX_ADJACENCY_PER_NODE / 2))
                for (let j = start; j <= end; j += 1) {
                    if (i === j) continue
                    const b = sortedGroup[j]
                    if (!b) continue
                    const timeDiff = Math.abs(a.detail.trade.entryTime - b.detail.trade.entryTime)
                    pushCandidate(a.tradeId, b.tradeId, 1, timeDiff, groupKey)
                }
            }
        }
    }

    const edgeMap = new Map<string, AtlasEdge>()
    const primaryPairSet = new Set<string>()

    for (const [nodeId, list] of candidatesByNode) {
        list.sort((x, y) => {
            if (y.weight !== x.weight) return y.weight - x.weight
            if (x.timeDiff !== y.timeDiff) return x.timeDiff - y.timeDiff
            return x.b - y.b
        })

        const topList = list.slice(0, MAX_ADJACENCY_PER_NODE)
        topList.forEach((cand, idx) => {
            const minId = Math.min(nodeId, cand.b)
            const maxId = Math.max(nodeId, cand.b)
            const pairKey = `${minId}-${maxId}`
            if (idx < maxDefaultDegree) {
                primaryPairSet.add(pairKey)
            }
            if (!edgeMap.has(pairKey)) {
                edgeMap.set(pairKey, {
                    id: `${edgeMode}-${pairKey}`,
                    sourceTradeId: minId,
                    targetTradeId: maxId,
                    mode: edgeMode,
                    weight: cand.weight,
                    reasonLabel: cand.reasonLabel,
                    isPrimaryVisible: false
                })
            }
        })
    }

    const edges: AtlasEdge[] = []
    for (const [pairKey, edge] of edgeMap) {
        edge.isPrimaryVisible = primaryPairSet.has(pairKey)
        edges.push(edge)
        adjacencyByTradeId.get(edge.sourceTradeId)?.push(edge)
        adjacencyByTradeId.get(edge.targetTradeId)?.push(edge)
    }

    return { edges, adjacencyByTradeId }
}

/**
 * Membangun graf 3D/2D Trade Atlas secara deterministik (1 trade = 1 node tunggal).
 */
export function buildTradeAtlasGraph(
    trades: TradeDetail[],
    options: BuildAtlasOptions
): AtlasGraph {
    const {
        lobeMode,
        edgeMode,
        hidePnl,
        qtReport,
        maxDefaultDegree = DEFAULT_MAX_DEGREE
    } = options

    const moments = new Map<number, QtMoment>()
    const lobeBuckets = new Map<string, TradeDetail[]>()
    const tagCounts = new Map<string, number>()

    for (const detail of trades) {
        const qt = qtReport?.momentsByTradeId.get(detail.trade.id) ?? resolveQtMoment(detail.trade.entryTime)
        moments.set(detail.trade.id, qt)

        const lobeId = resolveLobeId(detail, qt, lobeMode)
        const list = lobeBuckets.get(lobeId)
        if (list) list.push(detail)
        else lobeBuckets.set(lobeId, [detail])

        for (const tag of detail.tags) {
            const norm = tag.name.trim().toLowerCase()
            if (!norm) continue
            tagCounts.set(norm, (tagCounts.get(norm) ?? 0) + 1)
        }
    }

    const countById = new Map<string, number>()
    for (const [id, list] of lobeBuckets) {
        countById.set(id, list.length)
    }

    const sortedLobeIds = sortLobeIds([...lobeBuckets.keys()], lobeMode, countById)
    const centers = computeLobeCenters(sortedLobeIds.length)

    const lobes: AtlasLobe[] = []
    const nodes: AtlasNode[] = []

    sortedLobeIds.forEach((lobeId, lobeIdx) => {
        const group = lobeBuckets.get(lobeId) ?? []
        const centerMeta = centers[lobeIdx] ?? {
            center: { x: 0, y: 0, z: 0 },
            flatCenter: { x: 0, y: 0 }
        }
        const labelMeta = resolveLobeLabelMeta(lobeId, lobeMode)

        let wins = 0
        let losses = 0
        let netPnl = 0

        const sortedGroup = [...group].sort((a, b) => a.trade.id - b.trade.id)

        sortedGroup.forEach((detail, localIdx) => {
            const pnl = safeNetPnl(detail)
            netPnl += pnl
            let outcome: 'profit' | 'loss' | 'flat' = 'flat'
            if (pnl > 0) {
                wins += 1
                outcome = 'profit'
            } else if (pnl < 0) {
                losses += 1
                outcome = 'loss'
            }

            const qt = moments.get(detail.trade.id) ?? resolveQtMoment(detail.trade.entryTime)
            const rand = mulberry32(Math.imul(detail.trade.id, 2654435761))

            // Sebaran sferis lokal deterministik di sekitar pusat lobe (3D)
            const u = rand() * 2 - 1
            const theta = rand() * Math.PI * 2
            const localR = 0.28 + rand() * 0.14
            const sqrtFactor = Math.sqrt(Math.max(0, 1 - u * u))
            const position3d = {
                x: centerMeta.center.x + localR * sqrtFactor * Math.cos(theta),
                y: centerMeta.center.y + localR * u,
                z: centerMeta.center.z + localR * sqrtFactor * Math.sin(theta)
            }

            // Spiral phyllotaxis lokal deterministik di sekitar pusat lobe (2D)
            const phylloAngle = localIdx * 2.399963229728653
            const phylloR = Math.min(0.42, 0.09 * Math.sqrt(localIdx + 1))
            const position2d = {
                x: centerMeta.flatCenter.x + Math.cos(phylloAngle) * phylloR,
                y: centerMeta.flatCenter.y + Math.sin(phylloAngle) * phylloR
            }

            const tagNames = Array.from(
                new Set(
                    detail.tags
                        .map((t) => t.name.trim().toLowerCase())
                        .filter((name) => name.length > 0)
                )
            )

            nodes.push({
                tradeId: detail.trade.id,
                detail,
                qt,
                lobeId,
                netPnl: pnl,
                outcome,
                position3d,
                position2d,
                radius: computeNodeRadius(pnl, hidePnl),
                tagNames
            })
        })

        const directional = wins + losses
        lobes.push({
            id: lobeId,
            labelKey: labelMeta.labelKey,
            labelFallback: labelMeta.labelFallback,
            center: centerMeta.center,
            flatCenter: centerMeta.flatCenter,
            tradeCount: group.length,
            wins,
            losses,
            netPnl,
            winRate: directional > 0 ? wins / directional : null
        })
    })

    const { edges, adjacencyByTradeId } = buildEdges(nodes, edgeMode, maxDefaultDegree)

    const availableTags = [...tagCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name)))

    return {
        lobeMode,
        edgeMode,
        lobes,
        nodes,
        edges,
        availableTags,
        adjacencyByTradeId
    }
}
