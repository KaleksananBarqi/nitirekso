import type { TradeDetail } from '../../../shared/domain'
import { safeNetPnl } from './performance-report'

export type QtYearlyQuarter = 'Y_Q1' | 'Y_Q2' | 'Y_Q3' | 'Y_Q4'

export type QtMonthlyPhase =
    | 'M_PRE_Q1'
    | 'M_Q1'
    | 'M_Q2'
    | 'M_Q3'
    | 'M_Q4'
    | 'M_W5'

export type QtWeeklyPhase =
    | 'W_Q1'
    | 'W_Q2'
    | 'W_Q3'
    | 'W_Q4'
    | 'W_FRI'
    | 'W_WEEKEND'

export type QtDailyQuarter = 'D_Q1' | 'D_Q2' | 'D_Q3' | 'D_Q4'
export type Qt90mQuarter = 'M90_Q1' | 'M90_Q2' | 'M90_Q3' | 'M90_Q4'

export type QtMacroWindow =
    | 'MACRO_0945'
    | 'MACRO_1045'
    | 'MACRO_1145'
    | 'MACRO_NONE'

export type QtTrueOpenPhase = 'PRE_TRUE_OPEN' | 'POST_TRUE_OPEN'

export interface QtNyParts {
    year: number
    month: number
    day: number
    weekday: number
    hour: number
    minute: number
    nyDateKey: string
    nyTimeLabel: string
    nyDayKeyForSession: string
}

export interface QtMoment {
    ny: QtNyParts
    yearly: QtYearlyQuarter
    monthly: QtMonthlyPhase
    weekly: QtWeeklyPhase
    daily: QtDailyQuarter
    cycle90m: Qt90mQuarter
    macro: QtMacroWindow
    isBestNy90m: boolean
    trueOpenPhase: QtTrueOpenPhase
}

export type QtCycleKind = 'daily' | 'cycle90m' | 'weekly' | 'monthly' | 'yearly' | 'macro'

export interface QtBucketStats {
    id: string
    cycle: QtCycleKind
    order: number
    trades: TradeDetail[]
    totalTrades: number
    wins: number
    losses: number
    breakEven: number
    netPnl: number
    winRate: number | null
    avgR: number | null
    profitFactor: number
}

export interface QtMatrixCell {
    daily: QtDailyQuarter
    cycle90m: Qt90mQuarter
    isBestNy90m: boolean
    timeRangeNy: string
    stats: QtBucketStats
}

export type QtInsightKind =
    | 'biggest_leak'
    | 'strongest_zone'
    | 'true_open_discipline'
    | 'macro_effect'

export interface QtAutoInsight {
    kind: QtInsightKind
    tone: 'profit' | 'loss' | 'neutral'
    sufficientData: boolean
    minSampleSize: number
    primaryBucketId?: string
    primaryCycle?: QtCycleKind
    metrics: {
        trades: number
        wins: number
        losses: number
        winRate: number | null
        netPnl: number
        avgR: number | null
        comparisonWinRate?: number | null
        comparisonNetPnl?: number | null
        comparisonTrades?: number
    }
}

export interface QtAnalyticsReport {
    momentsByTradeId: Map<number, QtMoment>
    bucketsByCycle: Record<QtCycleKind, QtBucketStats[]>
    matrix4x4: QtMatrixCell[]
    insights: QtAutoInsight[]
    totalTrades: number
}

export const QT_MIN_SAMPLE_SIZE = 3

const WEEKDAY_MAP: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6
}

const NY_FORMATTER = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
})

function pad2(n: number): string {
    return String(n).padStart(2, '0')
}

function formatDateKey(year: number, month: number, day: number): string {
    return `${year}-${pad2(month)}-${pad2(day)}`
}

/**
 * Ekstraksi komponen waktu New York (America/New_York) yang otomatis peka EST/EDT.
 */
export function extractNyParts(epochMs: number): QtNyParts {
    const safeMs = Number.isFinite(epochMs) ? epochMs : 0
    const parts = NY_FORMATTER.formatToParts(new Date(safeMs))

    let year = 1970
    let month = 1
    let day = 1
    let weekday = 0
    let hour = 0
    let minute = 0

    for (const part of parts) {
        switch (part.type) {
            case 'year':
                year = Number(part.value)
                break
            case 'month':
                month = Number(part.value)
                break
            case 'day':
                day = Number(part.value)
                break
            case 'weekday':
                weekday = WEEKDAY_MAP[part.value] ?? 0
                break
            case 'hour': {
                const parsed = Number(part.value)
                hour = parsed === 24 ? 0 : parsed
                break
            }
            case 'minute':
                minute = Number(part.value)
                break
        }
    }

    const nyDateKey = formatDateKey(year, month, day)
    const nyTimeLabel = `${pad2(hour)}:${pad2(minute)} NY`

    let nyDayKeyForSession = nyDateKey
    if (hour >= 18) {
        const nextDay = new Date(Date.UTC(year, month - 1, day + 1))
        nyDayKeyForSession = formatDateKey(
            nextDay.getUTCFullYear(),
            nextDay.getUTCMonth() + 1,
            nextDay.getUTCDate()
        )
    }

    return {
        year,
        month,
        day,
        weekday,
        hour,
        minute,
        nyDateKey,
        nyTimeLabel,
        nyDayKeyForSession
    }
}

export function resolveYearlyQuarter(month: number): QtYearlyQuarter {
    if (month <= 3) return 'Y_Q1'
    if (month <= 6) return 'Y_Q2'
    if (month <= 9) return 'Y_Q3'
    return 'Y_Q4'
}

export function resolveMonthlyPhase(year: number, month: number, day: number): QtMonthlyPhase {
    const firstDayWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
    const firstMondayDay = firstDayWeekday === 1 ? 1 : ((8 - firstDayWeekday) % 7) + 1
    if (day < firstMondayDay) return 'M_PRE_Q1'
    const fullWeekIndex = Math.floor((day - firstMondayDay) / 7) + 1
    if (fullWeekIndex === 1) return 'M_Q1'
    if (fullWeekIndex === 2) return 'M_Q2'
    if (fullWeekIndex === 3) return 'M_Q3'
    if (fullWeekIndex === 4) return 'M_Q4'
    return 'M_W5'
}

export function resolveWeeklyPhase(weekday: number, hour: number): QtWeeklyPhase {
    const effectiveWeekday = hour >= 18 ? (weekday + 1) % 7 : weekday
    switch (effectiveWeekday) {
        case 1:
            return 'W_Q1'
        case 2:
            return 'W_Q2'
        case 3:
            return 'W_Q3'
        case 4:
            return 'W_Q4'
        case 5:
            return 'W_FRI'
        default:
            return 'W_WEEKEND'
    }
}

export function resolveDailyAnd90m(
    hour: number,
    minute: number
): { daily: QtDailyQuarter; cycle90m: Qt90mQuarter } {
    const totalMinutes = hour * 60 + minute
    let daily: QtDailyQuarter
    let sessionOffsetMinutes: number

    if (totalMinutes >= 1080) {
        daily = 'D_Q1'
        sessionOffsetMinutes = totalMinutes - 1080
    } else if (totalMinutes < 360) {
        daily = 'D_Q2'
        sessionOffsetMinutes = totalMinutes
    } else if (totalMinutes < 720) {
        daily = 'D_Q3'
        sessionOffsetMinutes = totalMinutes - 360
    } else {
        daily = 'D_Q4'
        sessionOffsetMinutes = totalMinutes - 720
    }

    const qIndex = Math.min(3, Math.max(0, Math.floor(sessionOffsetMinutes / 90)))
    const cycle90m: Qt90mQuarter =
        qIndex === 0 ? 'M90_Q1' : qIndex === 1 ? 'M90_Q2' : qIndex === 2 ? 'M90_Q3' : 'M90_Q4'

    return { daily, cycle90m }
}

export function resolveMacroWindow(hour: number, minute: number): QtMacroWindow {
    const totalMinutes = hour * 60 + minute
    if (totalMinutes >= 585 && totalMinutes < 615) return 'MACRO_0945'
    if (totalMinutes >= 645 && totalMinutes < 675) return 'MACRO_1045'
    if (totalMinutes >= 705 && totalMinutes < 735) return 'MACRO_1145'
    return 'MACRO_NONE'
}

/**
 * Memetakan satu timestamp epoch ms UTC ke seluruh 6 lapisan siklus Quarterly Theory.
 */
export function resolveQtMoment(epochMs: number): QtMoment {
    const ny = extractNyParts(epochMs)
    const yearly = resolveYearlyQuarter(ny.month)
    const monthly = resolveMonthlyPhase(ny.year, ny.month, ny.day)
    const weekly = resolveWeeklyPhase(ny.weekday, ny.hour)
    const { daily, cycle90m } = resolveDailyAnd90m(ny.hour, ny.minute)
    const macro = resolveMacroWindow(ny.hour, ny.minute)
    const isBestNy90m = daily === 'D_Q3' && cycle90m === 'M90_Q3'
    const trueOpenPhase: QtTrueOpenPhase =
        daily === 'D_Q1' || cycle90m === 'M90_Q1' ? 'PRE_TRUE_OPEN' : 'POST_TRUE_OPEN'

    return {
        ny,
        yearly,
        monthly,
        weekly,
        daily,
        cycle90m,
        macro,
        isBestNy90m,
        trueOpenPhase
    }
}

export const QT_DAILY_ORDER: QtDailyQuarter[] = ['D_Q1', 'D_Q2', 'D_Q3', 'D_Q4']
export const QT_90M_ORDER: Qt90mQuarter[] = ['M90_Q1', 'M90_Q2', 'M90_Q3', 'M90_Q4']
export const QT_WEEKLY_ORDER: QtWeeklyPhase[] = [
    'W_Q1',
    'W_Q2',
    'W_Q3',
    'W_Q4',
    'W_FRI',
    'W_WEEKEND'
]
export const QT_MONTHLY_ORDER: QtMonthlyPhase[] = [
    'M_PRE_Q1',
    'M_Q1',
    'M_Q2',
    'M_Q3',
    'M_Q4',
    'M_W5'
]
export const QT_YEARLY_ORDER: QtYearlyQuarter[] = ['Y_Q1', 'Y_Q2', 'Y_Q3', 'Y_Q4']
export const QT_MACRO_ORDER: QtMacroWindow[] = [
    'MACRO_0945',
    'MACRO_1045',
    'MACRO_1145',
    'MACRO_NONE'
]

const DAILY_START_MINUTES: Record<QtDailyQuarter, number> = {
    D_Q1: 18 * 60,
    D_Q2: 0,
    D_Q3: 6 * 60,
    D_Q4: 12 * 60
}

function formatMinuteRange(startMin: number, endMin: number): string {
    const s = ((startMin % 1440) + 1440) % 1440
    const e = ((endMin % 1440) + 1440) % 1440
    const sh = Math.floor(s / 60)
    const sm = s % 60
    const eh = Math.floor(e / 60)
    const em = e % 60
    return `${pad2(sh)}:${pad2(sm)}-${pad2(eh)}:${pad2(em)} NY`
}

export function getMatrixTimeRangeNy(daily: QtDailyQuarter, cycle90m: Qt90mQuarter): string {
    const base = DAILY_START_MINUTES[daily]
    const idx = QT_90M_ORDER.indexOf(cycle90m)
    const start = base + idx * 90
    return formatMinuteRange(start, start + 90)
}

function computeBucketStats(
    id: string,
    cycle: QtCycleKind,
    order: number,
    trades: TradeDetail[]
): QtBucketStats {
    let wins = 0
    let losses = 0
    let breakEven = 0
    let netPnl = 0
    let grossProfit = 0
    let grossLoss = 0
    let rSum = 0
    let rCount = 0

    for (const detail of trades) {
        const pnl = safeNetPnl(detail)
        netPnl += pnl
        if (pnl > 0) {
            wins += 1
            grossProfit += pnl
        } else if (pnl < 0) {
            losses += 1
            grossLoss += Math.abs(pnl)
        } else {
            breakEven += 1
        }
        if (detail.rMultiple !== null && Number.isFinite(detail.rMultiple)) {
            rSum += detail.rMultiple
            rCount += 1
        }
    }

    const directional = wins + losses
    const winRate = directional > 0 ? wins / directional : null
    const avgR = rCount > 0 ? rSum / rCount : null
    const profitFactor =
        grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Number.POSITIVE_INFINITY : 0

    return {
        id,
        cycle,
        order,
        trades,
        totalTrades: trades.length,
        wins,
        losses,
        breakEven,
        netPnl,
        winRate,
        avgR,
        profitFactor
    }
}

function buildAutoInsights(
    trades: TradeDetail[],
    momentsByTradeId: Map<number, QtMoment>,
    bucketsByCycle: Record<QtCycleKind, QtBucketStats[]>,
    matrix4x4: QtMatrixCell[]
): QtAutoInsight[] {
    const candidateBuckets: QtBucketStats[] = [
        ...bucketsByCycle.daily,
        ...matrix4x4.map((cell) => cell.stats)
    ]

    // 1. Zona Bocor Terbesar
    const leakCandidates = candidateBuckets
        .filter((b) => b.totalTrades >= QT_MIN_SAMPLE_SIZE && b.netPnl < 0)
        .sort((a, b) => {
            if (a.netPnl !== b.netPnl) return a.netPnl - b.netPnl
            return (a.winRate ?? 1) - (b.winRate ?? 1)
        })

    const worstBucket = leakCandidates[0]
    const biggestLeak: QtAutoInsight = worstBucket
        ? {
              kind: 'biggest_leak',
              tone: 'loss',
              sufficientData: true,
              minSampleSize: QT_MIN_SAMPLE_SIZE,
              primaryBucketId: worstBucket.id,
              primaryCycle: worstBucket.cycle,
              metrics: {
                  trades: worstBucket.totalTrades,
                  wins: worstBucket.wins,
                  losses: worstBucket.losses,
                  winRate: worstBucket.winRate,
                  netPnl: worstBucket.netPnl,
                  avgR: worstBucket.avgR
              }
          }
        : {
              kind: 'biggest_leak',
              tone: 'neutral',
              sufficientData: false,
              minSampleSize: QT_MIN_SAMPLE_SIZE,
              metrics: {
                  trades: trades.length,
                  wins: 0,
                  losses: 0,
                  winRate: null,
                  netPnl: 0,
                  avgR: null
              }
          }

    // 2. Zona Terkuat
    const strongCandidates = candidateBuckets
        .filter((b) => b.totalTrades >= QT_MIN_SAMPLE_SIZE && b.netPnl > 0)
        .sort((a, b) => {
            if (b.netPnl !== a.netPnl) return b.netPnl - a.netPnl
            return (b.winRate ?? 0) - (a.winRate ?? 0)
        })

    const bestBucket = strongCandidates[0]
    const strongestZone: QtAutoInsight = bestBucket
        ? {
              kind: 'strongest_zone',
              tone: 'profit',
              sufficientData: true,
              minSampleSize: QT_MIN_SAMPLE_SIZE,
              primaryBucketId: bestBucket.id,
              primaryCycle: bestBucket.cycle,
              metrics: {
                  trades: bestBucket.totalTrades,
                  wins: bestBucket.wins,
                  losses: bestBucket.losses,
                  winRate: bestBucket.winRate,
                  netPnl: bestBucket.netPnl,
                  avgR: bestBucket.avgR
              }
          }
        : {
              kind: 'strongest_zone',
              tone: 'neutral',
              sufficientData: false,
              minSampleSize: QT_MIN_SAMPLE_SIZE,
              metrics: {
                  trades: trades.length,
                  wins: 0,
                  losses: 0,
                  winRate: null,
                  netPnl: 0,
                  avgR: null
              }
          }

    // 3. Disiplin True Open (PRE_TRUE_OPEN vs POST_TRUE_OPEN)
    const preTrades: TradeDetail[] = []
    const postTrades: TradeDetail[] = []
    const inMacroTrades: TradeDetail[] = []
    const outMacroTrades: TradeDetail[] = []

    for (const detail of trades) {
        const m = momentsByTradeId.get(detail.trade.id)
        if (!m) continue
        if (m.trueOpenPhase === 'PRE_TRUE_OPEN') preTrades.push(detail)
        else postTrades.push(detail)

        if (m.macro !== 'MACRO_NONE') inMacroTrades.push(detail)
        else outMacroTrades.push(detail)
    }

    const preStats = computeBucketStats('PRE_TRUE_OPEN', 'daily', 0, preTrades)
    const postStats = computeBucketStats('POST_TRUE_OPEN', 'daily', 1, postTrades)
    const trueOpenSufficient =
        preStats.totalTrades >= QT_MIN_SAMPLE_SIZE && postStats.totalTrades >= QT_MIN_SAMPLE_SIZE

    const trueOpenDiscipline: QtAutoInsight = {
        kind: 'true_open_discipline',
        tone: !trueOpenSufficient
            ? 'neutral'
            : postStats.netPnl >= preStats.netPnl
              ? 'profit'
              : 'loss',
        sufficientData: trueOpenSufficient,
        minSampleSize: QT_MIN_SAMPLE_SIZE,
        metrics: {
            trades: preStats.totalTrades,
            wins: preStats.wins,
            losses: preStats.losses,
            winRate: preStats.winRate,
            netPnl: preStats.netPnl,
            avgR: preStats.avgR,
            comparisonWinRate: postStats.winRate,
            comparisonNetPnl: postStats.netPnl,
            comparisonTrades: postStats.totalTrades
        }
    }

    // 4. Efek Macro Window
    const inMacroStats = computeBucketStats('MACRO_ACTIVE', 'macro', 0, inMacroTrades)
    const outMacroStats = computeBucketStats('MACRO_NONE', 'macro', 1, outMacroTrades)
    const macroSufficient = inMacroStats.totalTrades >= QT_MIN_SAMPLE_SIZE

    const macroEffect: QtAutoInsight = {
        kind: 'macro_effect',
        tone: !macroSufficient
            ? 'neutral'
            : inMacroStats.netPnl >= 0
              ? 'profit'
              : 'loss',
        sufficientData: macroSufficient,
        minSampleSize: QT_MIN_SAMPLE_SIZE,
        metrics: {
            trades: inMacroStats.totalTrades,
            wins: inMacroStats.wins,
            losses: inMacroStats.losses,
            winRate: inMacroStats.winRate,
            netPnl: inMacroStats.netPnl,
            avgR: inMacroStats.avgR,
            comparisonWinRate: outMacroStats.winRate,
            comparisonNetPnl: outMacroStats.netPnl,
            comparisonTrades: outMacroStats.totalTrades
        }
    }

    return [biggestLeak, strongestZone, trueOpenDiscipline, macroEffect]
}

/**
 * Membangun laporan lengkap QT Cycle Analytics dari daftar trade terfilter.
 */
export function buildQtAnalyticsReport(trades: TradeDetail[]): QtAnalyticsReport {
    const momentsByTradeId = new Map<number, QtMoment>()

    const dailyGroups = new Map<QtDailyQuarter, TradeDetail[]>(QT_DAILY_ORDER.map((k) => [k, []]))
    const m90Groups = new Map<Qt90mQuarter, TradeDetail[]>(QT_90M_ORDER.map((k) => [k, []]))
    const weeklyGroups = new Map<QtWeeklyPhase, TradeDetail[]>(
        QT_WEEKLY_ORDER.map((k) => [k, []])
    )
    const monthlyGroups = new Map<QtMonthlyPhase, TradeDetail[]>(
        QT_MONTHLY_ORDER.map((k) => [k, []])
    )
    const yearlyGroups = new Map<QtYearlyQuarter, TradeDetail[]>(
        QT_YEARLY_ORDER.map((k) => [k, []])
    )
    const macroGroups = new Map<QtMacroWindow, TradeDetail[]>(QT_MACRO_ORDER.map((k) => [k, []]))
    const matrixGroups = new Map<string, TradeDetail[]>()

    for (const d of QT_DAILY_ORDER) {
        for (const m of QT_90M_ORDER) {
            matrixGroups.set(`${d}__${m}`, [])
        }
    }

    for (const detail of trades) {
        const moment = resolveQtMoment(detail.trade.entryTime)
        momentsByTradeId.set(detail.trade.id, moment)

        dailyGroups.get(moment.daily)?.push(detail)
        m90Groups.get(moment.cycle90m)?.push(detail)
        weeklyGroups.get(moment.weekly)?.push(detail)
        monthlyGroups.get(moment.monthly)?.push(detail)
        yearlyGroups.get(moment.yearly)?.push(detail)
        macroGroups.get(moment.macro)?.push(detail)
        matrixGroups.get(`${moment.daily}__${moment.cycle90m}`)?.push(detail)
    }

    const bucketsByCycle: Record<QtCycleKind, QtBucketStats[]> = {
        daily: QT_DAILY_ORDER.map((id, order) =>
            computeBucketStats(id, 'daily', order, dailyGroups.get(id) ?? [])
        ),
        cycle90m: QT_90M_ORDER.map((id, order) =>
            computeBucketStats(id, 'cycle90m', order, m90Groups.get(id) ?? [])
        ),
        weekly: QT_WEEKLY_ORDER.map((id, order) =>
            computeBucketStats(id, 'weekly', order, weeklyGroups.get(id) ?? [])
        ),
        monthly: QT_MONTHLY_ORDER.map((id, order) =>
            computeBucketStats(id, 'monthly', order, monthlyGroups.get(id) ?? [])
        ),
        yearly: QT_YEARLY_ORDER.map((id, order) =>
            computeBucketStats(id, 'yearly', order, yearlyGroups.get(id) ?? [])
        ),
        macro: QT_MACRO_ORDER.map((id, order) =>
            computeBucketStats(id, 'macro', order, macroGroups.get(id) ?? [])
        )
    }

    const matrix4x4: QtMatrixCell[] = []
    let matrixOrder = 0
    for (const daily of QT_DAILY_ORDER) {
        for (const cycle90m of QT_90M_ORDER) {
            const cellId = `${daily}__${cycle90m}`
            const cellTrades = matrixGroups.get(cellId) ?? []
            matrix4x4.push({
                daily,
                cycle90m,
                isBestNy90m: daily === 'D_Q3' && cycle90m === 'M90_Q3',
                timeRangeNy: getMatrixTimeRangeNy(daily, cycle90m),
                stats: computeBucketStats(cellId, 'cycle90m', matrixOrder, cellTrades)
            })
            matrixOrder += 1
        }
    }

    const insights = buildAutoInsights(trades, momentsByTradeId, bucketsByCycle, matrix4x4)

    return {
        momentsByTradeId,
        bucketsByCycle,
        matrix4x4,
        insights,
        totalTrades: trades.length
    }
}
