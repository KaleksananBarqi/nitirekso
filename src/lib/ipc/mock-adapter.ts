/**
 * Adapter Fake In-Memory Mock untuk IPC Nitirekso.
 *
 * Mengimplementasikan kontrak IpcClient tanpa ketergantungan pada binary Tauri native,
 * sangat berguna untuk unit test, e2e test berbasis web browser biasa,
 * dan preview antarmuka tanpa backend desktop.
 */

import type {
    AccountBalance,
    AiConfigPayload,
    AiConfigStatus,
    AiConnectionTestResult,
    AiParsedTradePlan,
    AnalyzeJournalOptions,
    AppHealth,
    AppUpdateInfo,
    BackupRestoreResult,
    BackupRunResult,
    BackupStatusPayload,
    BtcKlinePoint,
    ChecklistItem,
    CloudflareDeployResult,
    CreateReviewDocumentPayload,
    CredentialSavePayload,
    CredentialStatusPayload,
    DeviceSyncConnectPayload,
    DeviceSyncRunResult,
    DeviceSyncStatusPayload,
    ExportJournalOptions,
    InstallEnvironment,
    InstallKind,
    JournalAnalysisResult,
    LinuxDownloadVerificationResult,
    LinuxInstallResult,
    LogEntry,
    MediaAssetInfo,
    MediaExportFolderInfo,
    MediaSaveMode,
    MediaUploadPayload,
    McpAuditEntry,
    McpStatus,
    ParseTradePlanRequest,
    ReleaseMetadataResult,
    ReviewDocument,
    ReviewDocumentExportFormat,
    ReviewDocumentExportOptions,
    ReviewPeriodType,
    ScreenshotUploadPayload,
    SettingsPayload,
    SyncableExchange,
    SyncProgressPayload,
    SyncRunResult,
    SyncStatePayload,
    TradeDetail,
    TradeFilterPayload,
    TradeMeta,
    TradeSavePayload,
    UpdateDownloadProgress,
    UpdateMcpConfigPayload,
    UpdateReviewDocumentPayload,
} from '@shared/ipc-contract'
import {
    DEFAULT_CHECKLIST_TEMPLATE,
    type PlannedRisk,
    type Trade,
    type TradeJournal,
    type TradeTag,
} from '@shared/domain'
import { parseTradePlanLocal } from '../planParser'
import {
    createAppError,
    err,
    ok,
    type AiClient,
    type AppResult,
    type BackupClient,
    type DeviceSyncClient,
    type IpcClient,
    type McpClient,
    type MediaClient,
    type ReviewsClient,
    type SettingsClient,
    type SyncClient,
    type SystemClient,
    type TradesClient,
} from './types'

export interface InMemoryMockState {
    trades?: TradeDetail[]
    settings?: SettingsPayload
    credentialStatuses?: CredentialStatusPayload[]
    syncStates?: SyncStatePayload[]
    balances?: AccountBalance[]
    aiConfig?: AiConfigStatus
    backupStatus?: BackupStatusPayload
    logs?: LogEntry[]
}

const DEFAULT_MOCK_RELAY_URL = ''

function createMockMcpToken(): string {
    let hex = ''
    for (let i = 0; i < 64; i++) {
        hex += Math.floor(Math.random() * 16).toString(16)
    }
    return hex
}

function createDefaultMockMcpStatus(): McpStatus {
    const relayId = 'mock-relay-0000-4000-8000-000000000001'
    return {
        supported: true,
        localEnabled: false,
        localRunning: false,
        port: 47850,
        localEndpoint: 'http://127.0.0.1:47850/mcp',
        remoteEnabled: false,
        relayState: 'disconnected',
        relayUrl: DEFAULT_MOCK_RELAY_URL,
        customRelayUrl: null,
        effectiveRelayUrl: DEFAULT_MOCK_RELAY_URL,
        relayId,
        remoteEndpoint: '',
        maskUsd: true,
        allowWrite: false,
        authToken: createMockMcpToken(),
        lastError: null,
    }
}

export class InMemoryMockAdapter implements IpcClient {
    private tradesState: TradeDetail[] = []
    private settingsState: SettingsPayload = {}
    private credentialStatusesState: Map<SyncableExchange, CredentialStatusPayload> = new Map()
    private syncStatesState: Map<SyncableExchange, SyncStatePayload> = new Map()
    private balancesState: AccountBalance[] = []
    private aiConfigState: AiConfigStatus = {
        configured: false,
        model: null,
        baseUrl: null,
        keyHint: null,
    }
    private backupStatusState: BackupStatusPayload = {
        connected: false,
        lastBackupAt: null,
        localFolder: null,
    }
    private deviceSyncStatusState: DeviceSyncStatusPayload = {
        connected: false,
        vaultPath: null,
        deviceId: 'mock-device-id',
        hasPassphrase: false,
        lastSyncAt: null,
        lastRemoteSyncAt: null,
        pendingOpsCount: 0,
        lastError: null,
    }
    private mediaAssetsState: Map<string, { info: MediaAssetInfo; dataUrl: string }> = new Map()
    private deviceSyncListeners: Set<() => void> = new Set()
    private mcpStatusState: McpStatus = createDefaultMockMcpStatus()
    private mcpAuditLogsState: McpAuditEntry[] = []
    private mcpDataChangedListeners: Set<() => void> = new Set()
    private mcpStatusChangedListeners: Set<(status: McpStatus) => void> = new Set()
    private logsState: LogEntry[] = []
    private screenshotsState: Map<string, Uint8Array> = new Map()
    private savedVideosState: Map<string, Uint8Array> = new Map()
    private mediaExportFolderState: MediaExportFolderInfo = {
        path: null,
        displayName: null,
        isSaf: false,
    }
    private syncProgressListeners: Set<(progress: SyncProgressPayload) => void> = new Set()
    private nextTradeId = 1
    private reviewsState: ReviewDocument[] = []
    private nextReviewId = 1

    constructor(initialState?: InMemoryMockState) {
        if (initialState?.trades) {
            this.tradesState = [...initialState.trades]
            const maxId = this.tradesState.reduce((max, t) => Math.max(max, t.trade.id), 0)
            this.nextTradeId = maxId + 1
        }
        if (initialState?.settings) {
            this.settingsState = { ...initialState.settings }
        }
        if (initialState?.credentialStatuses) {
            for (const status of initialState.credentialStatuses) {
                this.credentialStatusesState.set(status.exchange, { ...status })
            }
        }
        if (initialState?.syncStates) {
            for (const state of initialState.syncStates) {
                this.syncStatesState.set(state.exchange, { ...state })
            }
        }
        if (initialState?.balances) {
            this.balancesState = [...initialState.balances]
        }
        if (initialState?.aiConfig) {
            this.aiConfigState = { ...initialState.aiConfig }
        }
        if (initialState?.backupStatus) {
            this.backupStatusState = { ...initialState.backupStatus }
        }
        if (initialState?.logs) {
            this.logsState = [...initialState.logs]
        }
    }

    // -----------------------------------------------------------------------
    // Helper untuk Pengujian
    // -----------------------------------------------------------------------

    /** Reset seluruh data mock ke kondisi awal kosong. */
    public reset(): void {
        this.tradesState = []
        this.settingsState = {}
        this.credentialStatusesState.clear()
        this.syncStatesState.clear()
        this.balancesState = []
        this.aiConfigState = {
            configured: false,
            model: null,
            baseUrl: null,
            keyHint: null,
        }
        this.backupStatusState = {
            connected: false,
            lastBackupAt: null,
            localFolder: null,
        }
        this.deviceSyncStatusState = {
            connected: false,
            vaultPath: null,
            deviceId: 'mock-device-id',
            hasPassphrase: false,
            lastSyncAt: null,
            lastRemoteSyncAt: null,
            pendingOpsCount: 0,
            lastError: null,
        }
        this.mediaAssetsState.clear()
        this.deviceSyncListeners.clear()
        this.mcpStatusState = createDefaultMockMcpStatus()
        this.mcpAuditLogsState = []
        this.mcpDataChangedListeners.clear()
        this.mcpStatusChangedListeners.clear()
        this.logsState = []
        this.screenshotsState.clear()
        this.savedVideosState.clear()
        this.mediaExportFolderState = {
            path: null,
            displayName: null,
            isSaf: false,
        }
        this.syncProgressListeners.clear()
        this.nextTradeId = 1
    }

    /** Mengambil berkas video tersimpan di memori mock (untuk kebutuhan asersi tes). */
    public getSavedVideo(fileName: string): Uint8Array | undefined {
        return this.savedVideosState.get(fileName)
    }

    /** Membaca template checklist dari settings mock dengan fallback ke default. */
    private resolveChecklistTemplate(): string[] {
        const stored = this.settingsState.checklistTemplate
        if (Array.isArray(stored)) {
            return stored
                .filter((item): item is string => typeof item === 'string')
                .map((item) => item.trim())
                .filter((item) => item.length > 0)
        }
        return [...DEFAULT_CHECKLIST_TEMPLATE]
    }

    /** Emulasi penyiaran event progres sinkronisasi ke semua pendengar. */
    public emitSyncProgress(progress: SyncProgressPayload): void {
        for (const listener of this.syncProgressListeners) {
            try {
                listener(progress)
            } catch (e) {
                console.error('[InMemoryMockAdapter] Kesalahan listener progres sinkronisasi:', e)
            }
        }
    }

    /** Emulasi penyiaran event perubahan data dari MCP write tool. */
    public emitMcpDataChanged(): void {
        for (const listener of this.mcpDataChangedListeners) {
            try {
                listener()
            } catch (e) {
                console.error('[InMemoryMockAdapter] Kesalahan listener mcp:data-changed:', e)
            }
        }
    }

    /** Helper pengujian untuk menyisipkan entri audit MCP ke ring buffer mock. */
    public pushMcpAuditLog(entry: McpAuditEntry): void {
        this.mcpAuditLogsState.unshift(entry)
        if (this.mcpAuditLogsState.length > 50) {
            this.mcpAuditLogsState = this.mcpAuditLogsState.slice(0, 50)
        }
    }

    private emitMcpStatusChanged(): void {
        const snapshot = { ...this.mcpStatusState }
        for (const listener of this.mcpStatusChangedListeners) {
            try {
                listener(snapshot)
            } catch (e) {
                console.error('[InMemoryMockAdapter] Kesalahan listener mcp:status-changed:', e)
            }
        }
    }

    // -----------------------------------------------------------------------
    // Domain Trades
    // -----------------------------------------------------------------------

    public readonly trades: TradesClient = {
        list: async (filter?: TradeFilterPayload): Promise<AppResult<TradeDetail[]>> => {
            let result = [...this.tradesState]

            if (filter?.exchange) {
                result = result.filter((t) => t.trade.exchange === filter.exchange)
            }
            if (filter?.symbol) {
                result = result.filter((t) =>
                    t.trade.symbol.toLowerCase().includes(filter.symbol!.toLowerCase())
                )
            }
            if (filter?.from !== undefined) {
                result = result.filter((t) => t.trade.exitTime >= filter.from!)
            }
            if (filter?.to !== undefined) {
                result = result.filter((t) => t.trade.exitTime <= filter.to!)
            }
            if (filter?.setupTag) {
                result = result.filter((t) => t.journal?.setupTag === filter.setupTag)
            }

            // Urutkan default: entryTime descending
            result.sort((a, b) => b.trade.entryTime - a.trade.entryTime)

            const offset = filter?.offset ?? 0
            const limit = filter?.limit ?? result.length
            return ok(result.slice(offset, offset + limit))
        },

        get: async (id: number): Promise<AppResult<TradeDetail | null>> => {
            const found = this.tradesState.find((t) => t.trade.id === id)
            return ok(found ? { ...found } : null)
        },

        create: async (payload: TradeSavePayload): Promise<AppResult<number>> => {
            const newId = this.nextTradeId++
            const now = Date.now()

            const tradeObj: Trade = {
                id: newId,
                exchange: payload.trade.exchange,
                externalId: payload.trade.externalId ?? null,
                symbol: payload.trade.symbol,
                direction: payload.trade.direction,
                entryPrice: payload.trade.entryPrice,
                exitPrice: payload.trade.exitPrice,
                entryTime: payload.trade.entryTime,
                exitTime: payload.trade.exitTime,
                size: payload.trade.size,
                leverage: payload.trade.leverage,
                marginMode: payload.trade.marginMode ?? null,
                realizedPnl: payload.trade.realizedPnl,
                pnlSource: 'manual',
                feeOpen: payload.trade.feeOpen,
                feeClose: payload.trade.feeClose,
                feeOpenMaker: null,
                feeCloseMaker: null,
                fundingFee: payload.trade.fundingFee,
                createdAt: now,
                updatedAt: now,
            }

            const journalObj: TradeJournal | null = payload.journal
                ? {
                      tradeId: newId,
                      setupTag: payload.journal.setupTag ?? null,
                      preTradeThesis: payload.journal.preTradeThesis ?? null,
                      postTradeReview: payload.journal.postTradeReview ?? null,
                      emotionTag: payload.journal.emotionTag ?? null,
                      executionGrade: payload.journal.executionGrade ?? null,
                      screenshotPath: payload.journal.screenshotPath ?? null,
                      updatedAt: now,
                  }
                : null

            const plannedRiskObj: PlannedRisk | null = payload.plannedRisk
                ? {
                      tradeId: newId,
                      plannedStop: payload.plannedRisk.plannedStop ?? null,
                      plannedTarget: payload.plannedRisk.plannedTarget ?? null,
                      riskAmount: payload.plannedRisk.riskAmount ?? null,
                      plannedRr: payload.plannedRisk.plannedRr ?? null,
                  }
                : null

            const tagsObj: TradeTag[] = (payload.journal?.tags ?? []).map((name, i) => ({
                id: i + 1,
                name,
            }))

            const rawChecklist = payload.journal?.checklist
            const checklistObj: ChecklistItem[] = rawChecklist
                ? rawChecklist.map((c, i) => ({
                      id: i + 1,
                      tradeId: newId,
                      label: c.label,
                      checked: c.checked,
                      sortOrder: i,
                  }))
                : !payload.journal
                  ? this.resolveChecklistTemplate().map((label, i) => ({
                        id: i + 1,
                        tradeId: newId,
                        label,
                        checked: false,
                        sortOrder: i,
                    }))
                  : []

            const newTrade: TradeDetail = {
                trade: tradeObj,
                journal: journalObj,
                plannedRisk: plannedRiskObj,
                checklist: checklistObj,
                tags: tagsObj,
                rMultiple: plannedRiskObj?.plannedRr ?? null,
            }

            this.tradesState.push(newTrade)
            return ok(newId)
        },

        update: async (id: number, payload: TradeSavePayload): Promise<AppResult<void>> => {
            const idx = this.tradesState.findIndex((t) => t.trade.id === id)
            if (idx === -1) {
                return err(
                    createAppError('TRADE_NOT_FOUND', `Transaksi dengan ID ${id} tidak ditemukan`)
                )
            }

            const existing = this.tradesState[idx]!
            const now = Date.now()

            const updatedTrade: Trade = {
                ...existing.trade,
                exchange: payload.trade.exchange,
                externalId: payload.trade.externalId ?? existing.trade.externalId,
                symbol: payload.trade.symbol,
                direction: payload.trade.direction,
                entryPrice: payload.trade.entryPrice,
                exitPrice: payload.trade.exitPrice,
                entryTime: payload.trade.entryTime,
                exitTime: payload.trade.exitTime,
                size: payload.trade.size,
                leverage: payload.trade.leverage,
                marginMode: payload.trade.marginMode ?? existing.trade.marginMode,
                realizedPnl: payload.trade.realizedPnl,
                feeOpen: payload.trade.feeOpen,
                feeClose: payload.trade.feeClose,
                fundingFee: payload.trade.fundingFee,
                updatedAt: now,
            }

            const updatedJournal: TradeJournal | null = payload.journal
                ? {
                      tradeId: id,
                      setupTag: payload.journal.setupTag ?? existing.journal?.setupTag ?? null,
                      preTradeThesis:
                          payload.journal.preTradeThesis ??
                          existing.journal?.preTradeThesis ??
                          null,
                      postTradeReview:
                          payload.journal.postTradeReview ??
                          existing.journal?.postTradeReview ??
                          null,
                      emotionTag:
                          payload.journal.emotionTag ??
                          existing.journal?.emotionTag ??
                          null,
                      executionGrade:
                          payload.journal.executionGrade ??
                          existing.journal?.executionGrade ??
                          null,
                      screenshotPath:
                          payload.journal.screenshotPath ??
                          existing.journal?.screenshotPath ??
                          null,
                      updatedAt: now,
                  }
                : existing.journal

            const updatedPlannedRisk: PlannedRisk | null = payload.plannedRisk
                ? {
                      tradeId: id,
                      plannedStop:
                          payload.plannedRisk.plannedStop ??
                          existing.plannedRisk?.plannedStop ??
                          null,
                      plannedTarget:
                          payload.plannedRisk.plannedTarget ??
                          existing.plannedRisk?.plannedTarget ??
                          null,
                      riskAmount:
                          payload.plannedRisk.riskAmount ??
                          existing.plannedRisk?.riskAmount ??
                          null,
                      plannedRr:
                          payload.plannedRisk.plannedRr ??
                          existing.plannedRisk?.plannedRr ??
                          null,
                  }
                : existing.plannedRisk

            const updatedTags: TradeTag[] = payload.journal?.tags
                ? payload.journal.tags.map((name, i) => ({ id: i + 1, name }))
                : existing.tags

            const updatedChecklist: ChecklistItem[] = payload.journal?.checklist
                ? payload.journal.checklist.map((c, i) => ({
                      id: i + 1,
                      tradeId: id,
                      label: c.label,
                      checked: c.checked,
                      sortOrder: i,
                  }))
                : existing.checklist

            this.tradesState[idx] = {
                trade: updatedTrade,
                journal: updatedJournal,
                plannedRisk: updatedPlannedRisk,
                checklist: updatedChecklist,
                tags: updatedTags,
                rMultiple: updatedPlannedRisk?.plannedRr ?? existing.rMultiple,
            }

            return ok(undefined)
        },

        copyJournal: async (
            sourceTradeId: number,
            targetTradeIds: number[]
        ): Promise<AppResult<number>> => {
            const source = this.tradesState.find((t) => t.trade.id === sourceTradeId)
            if (!source) {
                return err(
                    createAppError(
                        'TRADE_NOT_FOUND',
                        `Transaksi sumber dengan ID ${sourceTradeId} tidak ditemukan`
                    )
                )
            }

            const now = Date.now()
            let copied = 0
            const uniqueTargets = Array.from(
                new Set(targetTradeIds.filter((id) => id !== sourceTradeId))
            )

            for (const targetId of uniqueTargets) {
                const idx = this.tradesState.findIndex((t) => t.trade.id === targetId)
                if (idx === -1) continue
                const target = this.tradesState[idx]
                if (!target) continue
                this.tradesState[idx] = {
                    ...target,
                    trade: {
                        ...target.trade,
                        updatedAt: now,
                    },
                    journal: source.journal
                        ? {
                              ...source.journal,
                              tradeId: targetId,
                              updatedAt: now,
                          }
                        : null,
                    plannedRisk: source.plannedRisk
                        ? {
                              ...source.plannedRisk,
                              tradeId: targetId,
                          }
                        : null,
                    checklist: source.checklist.map((c, i) => ({
                        ...c,
                        id: targetId * 1000 + i + 1,
                        tradeId: targetId,
                    })),
                    tags: source.tags.map((tag) => ({ ...tag })),
                    rMultiple: source.plannedRisk ? (source.plannedRisk.plannedRr ?? null) : null,
                }
                copied++
            }

            return ok(copied)
        },

        delete: async (id: number): Promise<AppResult<void>> => {
            const idx = this.tradesState.findIndex((t) => t.trade.id === id)
            if (idx === -1) {
                return err(
                    createAppError('TRADE_NOT_FOUND', `Transaksi dengan ID ${id} tidak ditemukan`)
                )
            }
            this.tradesState.splice(idx, 1)
            return ok(undefined)
        },

        getMeta: async (): Promise<AppResult<TradeMeta>> => {
            const symbols = new Set<string>()
            const setupTags = new Set<string>()
            const emotionTags = new Set<string>()
            const tags = new Set<string>()

            for (const t of this.tradesState) {
                if (t.trade.symbol) symbols.add(t.trade.symbol)
                if (t.journal?.setupTag) setupTags.add(t.journal.setupTag)
                if (t.journal?.emotionTag) emotionTags.add(t.journal.emotionTag)
                for (const tag of t.tags) {
                    tags.add(tag.name)
                }
            }

            return ok({
                symbols: Array.from(symbols),
                setupTags: Array.from(setupTags),
                emotionTags: Array.from(emotionTags),
                tags: Array.from(tags),
                checklistTemplate: this.resolveChecklistTemplate(),
                totalTrades: this.tradesState.length,
            })
        },

        exportJournal: async (
            format: 'csv' | 'json' | 'pdf',
            filter?: TradeFilterPayload,
            options?: ExportJournalOptions
        ): Promise<AppResult<string>> => {
            const listRes = await this.trades.list(filter)
            if (!listRes.ok) return listRes

            if (format === 'json') {
                return ok(JSON.stringify(listRes.data, null, 2))
            }
            if (format === 'csv') {
                if (options?.hideUsd) {
                    const header = 'id,symbol,direction,entryPrice,exitPrice,outcome\n'
                    const rows = listRes.data
                        .map((t) => {
                            const outcome =
                                t.trade.realizedPnl > 0 ? 'Profit' : t.trade.realizedPnl < 0 ? 'Loss' : 'BreakEven'
                            return `${t.trade.id},${t.trade.symbol},${t.trade.direction},${t.trade.entryPrice},${t.trade.exitPrice},${outcome}`
                        })
                        .join('\n')
                    return ok(header + rows)
                }
                const header = 'id,symbol,direction,entryPrice,exitPrice,realizedPnl\n'
                const rows = listRes.data
                    .map(
                        (t) =>
                            `${t.trade.id},${t.trade.symbol},${t.trade.direction},${t.trade.entryPrice},${t.trade.exitPrice},${t.trade.realizedPnl}`
                    )
                    .join('\n')
                return ok(header + rows)
            }
            return ok('/mock/path/journal-export.pdf')
        },
    }

    // -----------------------------------------------------------------------
    // Domain Reviews
    // -----------------------------------------------------------------------

    public readonly reviews: ReviewsClient = {
        list: async (periodType?: ReviewPeriodType | 'all'): Promise<AppResult<ReviewDocument[]>> => {
            const list =
                periodType && periodType !== 'all'
                    ? this.reviewsState.filter((d) => d.periodType === periodType)
                    : [...this.reviewsState]
            list.sort((a, b) => b.updatedAt - a.updatedAt)
            return ok(list)
        },

        get: async (id: number): Promise<AppResult<ReviewDocument | null>> => {
            return ok(this.reviewsState.find((d) => d.id === id) ?? null)
        },

        create: async (payload: CreateReviewDocumentPayload): Promise<AppResult<ReviewDocument>> => {
            const now = Date.now()
            const doc: ReviewDocument = {
                id: this.nextReviewId++,
                uuid: `mock-review-${now}-${this.nextReviewId}`,
                periodType: payload.periodType,
                periodStart: payload.periodStart ?? null,
                periodEnd: payload.periodEnd ?? null,
                title: payload.title.trim() || 'Evaluasi Tanpa Judul',
                contentMd: payload.contentMd,
                tags: payload.tags ?? [],
                createdAt: now,
                updatedAt: now,
            }
            this.reviewsState.unshift(doc)
            return ok(doc)
        },

        update: async (
            id: number,
            payload: UpdateReviewDocumentPayload
        ): Promise<AppResult<ReviewDocument>> => {
            const idx = this.reviewsState.findIndex((d) => d.id === id)
            if (idx === -1) {
                return err(createAppError('REVIEW_NOT_FOUND', `Dokumen evaluasi #${id} tidak ditemukan`))
            }
            const cur = this.reviewsState[idx]!
            const updated: ReviewDocument = {
                ...cur,
                periodType: payload.periodType ?? cur.periodType,
                periodStart: payload.periodStart !== undefined ? payload.periodStart : cur.periodStart,
                periodEnd: payload.periodEnd !== undefined ? payload.periodEnd : cur.periodEnd,
                title: payload.title !== undefined ? payload.title.trim() || 'Evaluasi Tanpa Judul' : cur.title,
                contentMd: payload.contentMd ?? cur.contentMd,
                tags: payload.tags ?? cur.tags,
                updatedAt: Date.now(),
            }
            this.reviewsState[idx] = updated
            return ok(updated)
        },

        delete: async (id: number): Promise<AppResult<void>> => {
            const idx = this.reviewsState.findIndex((d) => d.id === id)
            if (idx === -1) {
                return err(createAppError('REVIEW_NOT_FOUND', `Dokumen evaluasi #${id} tidak ditemukan`))
            }
            this.reviewsState.splice(idx, 1)
            return ok(undefined)
        },

        exportDocument: async (
            id: number,
            format: ReviewDocumentExportFormat,
            _options?: ReviewDocumentExportOptions
        ): Promise<AppResult<string>> => {
            return ok(`/mock/path/review-${id}.${format === 'pdf' ? 'html' : format}`)
        },
    }

    // -----------------------------------------------------------------------
    // Domain Settings
    // -----------------------------------------------------------------------

    public readonly settings: SettingsClient = {
        getAll: async (): Promise<AppResult<SettingsPayload>> => {
            return ok({ ...this.settingsState })
        },

        set: async (payload: SettingsPayload): Promise<AppResult<void>> => {
            this.settingsState = {
                ...this.settingsState,
                ...payload,
            }
            return ok(undefined)
        },
    }

    // -----------------------------------------------------------------------
    // Domain Sync
    // -----------------------------------------------------------------------

    public readonly sync: SyncClient = {
        getStates: async (): Promise<AppResult<SyncStatePayload[]>> => {
            return ok(Array.from(this.syncStatesState.values()))
        },

        run: async (): Promise<AppResult<SyncRunResult>> => {
            const exchanges = Array.from(this.syncStatesState.keys()).map((ex) => ({
                exchange: ex,
                status: 'ok' as const,
                inserted: 0,
                updated: 0,
                wasFullBackfill: false,
            }))

            return ok({
                status: 'ok',
                exchanges,
                durationMs: 100,
            })
        },

        onProgress: (callback: (progress: SyncProgressPayload) => void): (() => void) => {
            this.syncProgressListeners.add(callback)
            return () => {
                this.syncProgressListeners.delete(callback)
            }
        },

        getBalances: async (): Promise<AppResult<AccountBalance[]>> => {
            return ok([...this.balancesState])
        },

        syncBalances: async (): Promise<AppResult<AccountBalance[]>> => {
            return ok([...this.balancesState])
        },

        getCredentialStatuses: async (): Promise<AppResult<CredentialStatusPayload[]>> => {
            return ok(Array.from(this.credentialStatusesState.values()))
        },

        saveCredentials: async (payload: CredentialSavePayload): Promise<AppResult<void>> => {
            const keyHint =
                payload.apiKey.length > 6
                    ? `${payload.apiKey.slice(0, 3)}...${payload.apiKey.slice(-3)}`
                    : '***'
            this.credentialStatusesState.set(payload.exchange, {
                exchange: payload.exchange,
                configured: true,
                keyHint,
                updatedAt: Date.now(),
            })
            return ok(undefined)
        },

        deleteCredentials: async (exchange: SyncableExchange): Promise<AppResult<void>> => {
            this.credentialStatusesState.delete(exchange)
            return ok(undefined)
        },
    }

    // -----------------------------------------------------------------------
    // Domain Media
    // -----------------------------------------------------------------------

    public readonly media: MediaClient = {
        uploadScreenshot: async (payload: ScreenshotUploadPayload): Promise<AppResult<string>> => {
            const relPath = `screenshots/${Date.now()}_${payload.fileName}`
            this.screenshotsState.set(relPath, payload.data)
            return ok(relPath)
        },

        getScreenshot: async (relPath: string): Promise<AppResult<string>> => {
            const data = this.screenshotsState.get(relPath)
            if (!data) {
                // Return default SVG placeholder mock jika tidak ada
                return ok('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>')
            }
            return ok('data:image/png;base64,mockScreenshotBase64')
        },

        saveMediaAsset: async (payload: MediaUploadPayload): Promise<AppResult<MediaAssetInfo>> => {
            const sha256 = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
            const ext = payload.fileName.split('.').pop()?.toLowerCase() || 'png'
            const mime = ext === 'mp4' ? 'video/mp4' : ext === 'webm' ? 'video/webm' : `image/${ext === 'jpg' ? 'jpeg' : ext}`
            const info: MediaAssetInfo = {
                sha256,
                kind: payload.kind,
                ext,
                mime,
                sizeBytes: payload.data.byteLength,
            }
            this.mediaAssetsState.set(sha256, {
                info,
                dataUrl: `data:${mime};base64,bW9jay1tZWRpYS1hc3NldA==`,
            })
            return ok(info)
        },

        getMediaAsset: async (sha256: string): Promise<AppResult<string>> => {
            const entry = this.mediaAssetsState.get(sha256)
            if (!entry) {
                return err(createAppError('MEDIA_NOT_FOUND', `Media '${sha256}' tidak ditemukan`))
            }
            return ok(entry.dataUrl)
        },

        deleteMediaAsset: async (sha256: string): Promise<AppResult<void>> => {
            this.mediaAssetsState.delete(sha256)
            return ok(undefined)
        },

        remuxVideoMp4: async (
            data: Uint8Array,
            _audioData?: Uint8Array
        ): Promise<AppResult<Uint8Array>> => {
            // Pada mock, kembalikan data biner masukan secara utuh
            return ok(data)
        },

        saveVideoFile: async (
            defaultName: string,
            data: Uint8Array
        ): Promise<AppResult<string | null>> => {
            this.savedVideosState.set(defaultName, data)
            return ok(`/mock/videos/${defaultName}`)
        },

        saveMediaExport: async (
            fileName: string,
            _mimeType: string,
            data: Uint8Array,
            mode: MediaSaveMode = 'default'
        ): Promise<AppResult<string | null>> => {
            this.savedVideosState.set(fileName, data)
            const baseDir =
                mode === 'default' && this.mediaExportFolderState.path
                    ? this.mediaExportFolderState.path
                    : '/mock/exports'
            return ok(`${baseDir}/${fileName}`)
        },

        getExportFolder: async (): Promise<AppResult<MediaExportFolderInfo>> => {
            return ok({ ...this.mediaExportFolderState })
        },

        selectExportFolder: async (): Promise<AppResult<MediaExportFolderInfo | null>> => {
            this.mediaExportFolderState = {
                path: '/mock/exports/nitirekso',
                displayName: 'nitirekso',
                isSaf: false,
            }
            return ok({ ...this.mediaExportFolderState })
        },

        resetExportFolder: async (): Promise<AppResult<void>> => {
            this.mediaExportFolderState = {
                path: null,
                displayName: null,
                isSaf: false,
            }
            return ok(undefined)
        },

        shareMediaExport: async (
            fileName: string,
            _mimeType: string,
            _title: string,
            data: Uint8Array
        ): Promise<AppResult<void>> => {
            this.savedVideosState.set(fileName, data)
            return ok(undefined)
        },

        copyMediaImage: async (
            fileName: string,
            _mimeType: string,
            data: Uint8Array
        ): Promise<AppResult<void>> => {
            this.savedVideosState.set(fileName, data)
            return ok(undefined)
        },
    }

    // -----------------------------------------------------------------------
    // Domain Backup (Local Snapshot)
    // -----------------------------------------------------------------------

    public readonly backup: BackupClient = {
        getStatus: async (): Promise<AppResult<BackupStatusPayload>> => {
            return ok({ ...this.backupStatusState })
        },

        run: async (): Promise<AppResult<BackupRunResult>> => {
            const now = Date.now()
            this.backupStatusState.lastBackupAt = now
            return ok({
                status: 'ok',
                filesUploaded: 3,
                bytesUploaded: 4096,
                durationMs: 80,
            })
        },

        restore: async (folderPath?: string): Promise<AppResult<BackupRestoreResult>> => {
            return ok({
                success: true,
                sourcePath: folderPath ?? '/mock/local-snapshot',
                tradesCount: this.tradesState.length,
                screenshotsRestored: this.screenshotsState.size,
                message: 'Data Local Snapshot berhasil dipulihkan di memori mock.',
            })
        },

        disconnect: async (): Promise<AppResult<void>> => {
            this.backupStatusState.connected = false
            this.backupStatusState.localFolder = null
            return ok(undefined)
        },

        selectFolder: async (): Promise<AppResult<string | null>> => {
            const selected = '/mock/local-snapshot-folder'
            this.backupStatusState.connected = true
            this.backupStatusState.localFolder = selected
            return ok(selected)
        },
    }

    // -----------------------------------------------------------------------
    // Domain DeviceSync (Sync Vault)
    // -----------------------------------------------------------------------

    public readonly deviceSync: DeviceSyncClient = {
        getStatus: async (): Promise<AppResult<DeviceSyncStatusPayload>> => {
            return ok({ ...this.deviceSyncStatusState })
        },

        selectFolder: async (): Promise<AppResult<string | null>> => {
            return ok('/mock/nitirekso-sync-vault')
        },

        connect: async (payload: DeviceSyncConnectPayload): Promise<AppResult<DeviceSyncRunResult>> => {
            const now = Date.now()
            this.deviceSyncStatusState = {
                ...this.deviceSyncStatusState,
                connected: true,
                vaultPath: payload.folderPath,
                hasPassphrase: payload.passphrase.trim().length > 0,
                lastSyncAt: now,
                lastError: null,
            }
            return ok({
                status: 'ok',
                appliedOps: 0,
                emittedOps: 1,
                mediaSynced: 0,
                credentialsSynced: 0,
                durationMs: 25,
            })
        },

        disconnect: async (): Promise<AppResult<void>> => {
            this.deviceSyncStatusState = {
                ...this.deviceSyncStatusState,
                connected: false,
                vaultPath: null,
                hasPassphrase: false,
            }
            return ok(undefined)
        },

        run: async (): Promise<AppResult<DeviceSyncRunResult>> => {
            const now = Date.now()
            this.deviceSyncStatusState.lastSyncAt = now
            return ok({
                status: 'ok',
                appliedOps: 0,
                emittedOps: 0,
                mediaSynced: 0,
                credentialsSynced: 0,
                durationMs: 15,
            })
        },

        onUpdated: (callback: () => void): (() => void) => {
            this.deviceSyncListeners.add(callback)
            return () => {
                this.deviceSyncListeners.delete(callback)
            }
        },
    }

    // -----------------------------------------------------------------------
    // Domain AI
    // -----------------------------------------------------------------------

    public readonly ai: AiClient = {
        getConfig: async (): Promise<AppResult<AiConfigStatus>> => {
            return ok({ ...this.aiConfigState })
        },

        saveConfig: async (payload: AiConfigPayload): Promise<AppResult<void>> => {
            const trimmedKey = payload.apiKey.trim()
            if (!trimmedKey && !this.aiConfigState.configured) {
                return err(
                    createAppError('AI_CONFIG_SAVE_FAILED', 'API key wajib diisi untuk konfigurasi pertama.')
                )
            }
            this.aiConfigState = {
                configured: true,
                model: payload.model,
                baseUrl: payload.baseUrl ?? this.aiConfigState.baseUrl ?? null,
                keyHint: trimmedKey
                    ? trimmedKey.length > 6
                        ? `${trimmedKey.slice(0, 3)}...${trimmedKey.slice(-3)}`
                        : '***'
                    : this.aiConfigState.keyHint,
            }
            return ok(undefined)
        },

        deleteConfig: async (): Promise<AppResult<void>> => {
            this.aiConfigState = {
                configured: false,
                model: null,
                baseUrl: null,
                keyHint: null,
            }
            return ok(undefined)
        },

        testConnection: async (
            payload?: AiConfigPayload
        ): Promise<AppResult<AiConnectionTestResult>> => {
            const hasKey = Boolean(payload?.apiKey.trim()) || this.aiConfigState.configured
            if (!hasKey) {
                return err(createAppError('AI_TEST_CONNECTION_FAILED', 'API key AI belum dikonfigurasi.'))
            }
            const model = payload?.model?.trim() || this.aiConfigState.model || 'gpt-4o'
            return ok({
                ok: true,
                latencyMs: 42,
                model,
                message: `Koneksi berhasil ke ${model} (42 ms)`,
            })
        },

        analyzeJournal: async (
            _filter?: TradeFilterPayload,
            _options?: AnalyzeJournalOptions
        ): Promise<AppResult<JournalAnalysisResult>> => {
            return ok({
                summary: 'Analisis mock AI: Pola eksekusi konsisten dengan disiplin risiko baik.',
                weaknesses: ['Kecenderungan exit terlalu dini sebelum mencapai target planned RR.'],
                suggestions: ['Pertahankan trailing stop dinamis alih-alih market close manual.'],
                metrics: [
                    { label: 'Win Rate', value: '62%' },
                    { label: 'Avg RR', value: '1.8' },
                ],
            })
        },

        parseTradePlanWithAi: async (
            payload: ParseTradePlanRequest
        ): Promise<AppResult<AiParsedTradePlan>> => {
            const parsed = parseTradePlanLocal(payload.rawText, payload.checklistLabels)
            return ok({
                symbol: parsed.symbol,
                direction: parsed.direction,
                entries: parsed.entries.map((e) => ({
                    id: e.id,
                    label: e.label,
                    price: e.price,
                    note: e.note ?? null,
                })),
                stopLoss: parsed.stopLoss,
                stopLossNote: parsed.stopLossNote,
                targets: parsed.targets.map((t) => ({
                    id: t.id,
                    label: t.label,
                    price: t.price,
                    note: t.note ?? null,
                })),
                setupTag: parsed.setupTag,
                statusSetup: parsed.statusSetup,
                confidenceLevel: parsed.confidenceLevel,
                structuredThesis: parsed.structuredThesis || null,
                suggestedTags: parsed.suggestedTags,
                checklistEvaluations: parsed.checklistRecommendations.map((c) => ({
                    label: c.label,
                    checked: c.checked,
                    reason: c.reason,
                })),
                warnings: parsed.warnings,
            })
        },
    }

    // -----------------------------------------------------------------------
    // Domain MCP Bridge
    // -----------------------------------------------------------------------

    public readonly mcp: McpClient = {
        getStatus: async (): Promise<AppResult<McpStatus>> => {
            return ok({ ...this.mcpStatusState })
        },

        updateConfig: async (payload: UpdateMcpConfigPayload): Promise<AppResult<McpStatus>> => {
            const next = { ...this.mcpStatusState }

            if (payload.port !== undefined) {
                if (!Number.isInteger(payload.port) || payload.port < 1024 || payload.port > 65535) {
                    return err(
                        createAppError(
                            'MCP_CONFIG_UPDATE_FAILED',
                            'Port MCP lokal harus antara 1024 dan 65535.'
                        )
                    )
                }
                next.port = payload.port
            }

            if (payload.localEnabled !== undefined) {
                next.localEnabled = payload.localEnabled
            }
            next.localRunning = next.localEnabled
            next.localEndpoint = `http://127.0.0.1:${next.port}/mcp`

            if (payload.customRelayUrl !== undefined) {
                if (payload.customRelayUrl === null || payload.customRelayUrl.trim() === '') {
                    next.customRelayUrl = null
                    if (next.relayUrl.trim() === '') {
                        next.remoteEnabled = false
                        next.relayState = 'disconnected'
                    }
                } else {
                    const trimmed = payload.customRelayUrl.trim().replace(/\/+$/, '')
                    let valid = false
                    try {
                        const parsed = new URL(trimmed)
                        const host = parsed.hostname.toLowerCase()
                        valid =
                            parsed.protocol === 'https:' ||
                            (parsed.protocol === 'http:' &&
                                (host === '127.0.0.1' || host === 'localhost' || host === '[::1]'))
                    } catch {
                        valid = false
                    }
                    if (!valid) {
                        return err(
                            createAppError(
                                'MCP_CONFIG_UPDATE_FAILED',
                                'URL Relay Cloudflare wajib memakai https:// (atau http://127.0.0.1/localhost untuk pengembangan lokal).'
                            )
                        )
                    }
                    next.customRelayUrl = trimmed
                }
            }

            next.effectiveRelayUrl = next.customRelayUrl ?? next.relayUrl
            next.remoteEndpoint = next.effectiveRelayUrl
                ? `${next.effectiveRelayUrl}/r/${next.relayId}/mcp`
                : ''

            if (payload.remoteEnabled !== undefined) {
                if (payload.remoteEnabled && next.effectiveRelayUrl.trim() === '') {
                    return err(
                        createAppError(
                            'MCP_CONFIG_UPDATE_FAILED',
                            'Isi URL Relay Cloudflare milik kamu terlebih dahulu sebelum mengaktifkan Remote MCP.'
                        )
                    )
                }
                next.remoteEnabled = payload.remoteEnabled
                next.relayState = payload.remoteEnabled ? 'connected' : 'disconnected'
            }
            if (payload.maskUsd !== undefined) {
                next.maskUsd = payload.maskUsd
            }
            if (payload.allowWrite !== undefined) {
                next.allowWrite = payload.allowWrite
            }
            next.lastError = null

            this.mcpStatusState = next
            this.emitMcpStatusChanged()
            return ok({ ...this.mcpStatusState })
        },

        rotateToken: async (): Promise<AppResult<McpStatus>> => {
            let nextToken = createMockMcpToken()
            while (nextToken === this.mcpStatusState.authToken) {
                nextToken = createMockMcpToken()
            }
            this.mcpStatusState = {
                ...this.mcpStatusState,
                authToken: nextToken,
            }
            this.emitMcpStatusChanged()
            return ok({ ...this.mcpStatusState })
        },

        getAuditLogs: async (): Promise<AppResult<McpAuditEntry[]>> => {
            return ok(this.mcpAuditLogsState.map((entry) => ({ ...entry })))
        },

        clearAuditLogs: async (): Promise<AppResult<void>> => {
            this.mcpAuditLogsState = []
            return ok(undefined)
        },

        deployCloudflareRelay: async (
            apiToken: string
        ): Promise<AppResult<CloudflareDeployResult>> => {
            const trimmed = apiToken.trim()
            if (!trimmed) {
                return err(
                    createAppError(
                        'MCP_CF_DEPLOY_FAILED',
                        'API Token Cloudflare tidak boleh kosong.'
                    )
                )
            }
            const subdomain = 'mock-trader'
            const relayUrl = `https://nitirekso-mcp-relay.${subdomain}.workers.dev`
            const nextStatus: McpStatus = {
                ...this.mcpStatusState,
                customRelayUrl: relayUrl,
                effectiveRelayUrl: relayUrl,
                remoteEndpoint: `${relayUrl}/r/${this.mcpStatusState.relayId}/mcp`,
                remoteEnabled: true,
                relayState: 'connected',
                lastError: null,
            }
            this.mcpStatusState = nextStatus
            this.emitMcpStatusChanged()
            return ok({
                relayUrl,
                accountId: 'mock-account-id',
                subdomain,
                updatedExisting: false,
                healthVerified: true,
                status: { ...nextStatus },
            })
        },

        onDataChanged: (callback: () => void): (() => void) => {
            this.mcpDataChangedListeners.add(callback)
            return () => {
                this.mcpDataChangedListeners.delete(callback)
            }
        },

        onStatusChanged: (callback: (status: McpStatus) => void): (() => void) => {
            this.mcpStatusChangedListeners.add(callback)
            return () => {
                this.mcpStatusChangedListeners.delete(callback)
            }
        },
    }

    // -----------------------------------------------------------------------
    // Domain System
    // -----------------------------------------------------------------------

    public readonly system: SystemClient = {
        getAppHealth: async (): Promise<AppResult<AppHealth>> => {
            return ok({
                ok: true,
                details: [
                    '[ok] InMemoryMockAdapter aktif',
                    '[ok] SQLite in-memory virtual state siap',
                ],
                dbPath: ':memory:',
            })
        },

        getAppVersion: async (): Promise<AppResult<string>> => {
            return ok('1.18.0-mock')
        },

        checkForUpdates: async (): Promise<AppResult<AppUpdateInfo>> => {
            return ok({
                hasUpdate: false,
                currentVersion: '1.18.0-mock',
                latestVersion: '1.18.0-mock',
                releaseUrl: 'https://github.com/KaleksananBarqi/nitirekso/releases',
            })
        },

        detectInstallEnvironment: async (): Promise<AppResult<InstallEnvironment>> => {
            return ok({
                os: 'linux',
                arch: 'x86_64',
                installKind: 'dev',
                packageManager: 'none',
                canSelfUpdate: false,
                storeManaged: false,
                isDev: true,
                executablePath: null,
            })
        },

        fetchReleaseMetadata: async (): Promise<AppResult<ReleaseMetadataResult>> => {
            return ok({
                notModified: false,
                etag: null,
                source: 'mock',
                latestVersion: '1.16.0',
                releaseUrl: 'https://github.com/KaleksananBarqi/nitirekso/releases',
                releaseNotes: null,
                publishedAt: null,
                assets: [],
                rateLimitResetAt: null,
            })
        },

        downloadLinuxPackage: async (
            _assetUrl: string,
            assetName: string
        ): Promise<AppResult<LinuxDownloadVerificationResult>> => {
            return ok({
                localPath: `/tmp/nitirekso-updates/${assetName}`,
                sha256: 'mock-sha256',
                size: 1024,
            })
        },

        installLinuxPackageAndRelaunch: async (
            _localPath: string,
            _installKind: InstallKind
        ): Promise<AppResult<LinuxInstallResult>> => {
            return ok({
                status: 'installed-relaunching',
                message: 'Simulasi instalasi mock selesai.',
            })
        },

        openLocalInstallerFallback: async (
            _localPath: string
        ): Promise<AppResult<LinuxInstallResult>> => {
            return ok({
                status: 'opened-fallback',
                message: 'Simulasi membuka installer fallback.',
            })
        },

        onUpdateDownloadProgress: (
            _callback: (progress: UpdateDownloadProgress) => void
        ): (() => void) => {
            return () => {}
        },

        openExternalUrl: async (_url: string): Promise<AppResult<void>> => {
            return ok(undefined)
        },

        getBtcKlines: async (payload: {
            startTime: number
            endTime: number
        }): Promise<AppResult<BtcKlinePoint[]>> => {
            const step = 3600 * 1000 // 1 jam
            const points: BtcKlinePoint[] = []
            let curr = payload.startTime
            let price = 65000
            while (curr <= payload.endTime && points.length < 500) {
                points.push({ time: Math.floor(curr / 1000), close: price })
                price += (Math.random() - 0.48) * 200
                curr += step
            }
            return ok(points)
        },

        getLogs: async (limit?: number): Promise<AppResult<LogEntry[]>> => {
            const logs = [...this.logsState]
            if (limit && limit > 0) {
                return ok(logs.slice(-limit))
            }
            return ok(logs)
        },

        clearLogs: async (): Promise<AppResult<void>> => {
            this.logsState = []
            return ok(undefined)
        },

        openLogFolder: async (): Promise<AppResult<void>> => {
            return ok(undefined)
        },

        log: async (
            level: 'INFO' | 'WARN' | 'ERROR',
            message: string,
            details?: unknown
        ): Promise<void> => {
            const entry: LogEntry = {
                timestamp: new Date().toISOString(),
                level,
                message,
                details: details
                    ? typeof details === 'string'
                        ? details
                        : JSON.stringify(details)
                    : undefined,
                raw: `[${new Date().toISOString()}] [${level}] ${message}`,
            }
            this.logsState.push(entry)
        },

        logInfo: async (message: string, details?: unknown): Promise<void> => {
            await this.system.log('INFO', message, details)
        },

        logWarn: async (message: string, details?: unknown): Promise<void> => {
            await this.system.log('WARN', message, details)
        },

        logError: async (message: string, details?: unknown): Promise<void> => {
            await this.system.log('ERROR', message, details)
        },
    }
}
