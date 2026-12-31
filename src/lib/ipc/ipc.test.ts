import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({
    invoke: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({
    listen: vi.fn().mockResolvedValue(vi.fn()),
}))

import {
    createApiClient,
    createAppError,
    err,
    isTauriEnvironment,
    normalizeAppError,
    ok,
    InMemoryMockAdapter,
    NativeTauriAdapter,
    type TradeSavePayload,
} from './index'
import { createTauriApi } from '../tauri-api'

describe('IPC Types & Error Helpers', () => {
    it('membuat AppResult sukses dan gagal dengan tepat', () => {
        const success = ok({ id: 1, name: 'trade' })
        expect(success.ok).toBe(true)
        if (success.ok) {
            expect(success.data.id).toBe(1)
        }

        const failure = err(createAppError('NOT_FOUND', 'Data tidak ditemukan', { id: 1 }))
        expect(failure.ok).toBe(false)
        if (!failure.ok) {
            expect(failure.error.code).toBe('NOT_FOUND')
            expect(failure.error.message).toBe('Data tidak ditemukan')
            expect(failure.error.details).toEqual({ id: 1 })
        }
    })

    it('menormalisasi berbagai format error menjadi AppError standar', () => {
        // Objek error asli bawaan JS
        const jsError = new Error('Koneksi timeout')
        const normJs = normalizeAppError(jsError, 'TIMEOUT')
        expect(normJs.code).toBe('TIMEOUT')
        expect(normJs.message).toBe('Koneksi timeout')
        expect(typeof normJs.details).toBe('string')

        // Error berupa string murni
        const strError = 'Tauri IPC failure'
        const normStr = normalizeAppError(strError, 'IPC_FAILED')
        expect(normStr.code).toBe('IPC_FAILED')
        expect(normStr.message).toBe('Tauri IPC failure')

        // Objek yang sudah memiliki code & message
        const customObj = { code: 'CUSTOM_CODE', message: 'Pesan kustom', details: { foo: 'bar' } }
        const normObj = normalizeAppError(customObj)
        expect(normObj.code).toBe('CUSTOM_CODE')
        expect(normObj.message).toBe('Pesan kustom')
        expect(normObj.details).toEqual({ foo: 'bar' })

        // Nilai primitif tak dikenal atau null
        const normUnknown = normalizeAppError(12345)
        expect(normUnknown.code).toBe('INTERNAL_ERROR')
        expect(normUnknown.message).toBe('Terjadi kesalahan sistem yang tidak diketahui')
    })
})

describe('InMemoryMockAdapter', () => {
    let mock: InMemoryMockAdapter

    beforeEach(() => {
        mock = new InMemoryMockAdapter()
    })

    describe('Domain Trades', () => {
        const samplePayload: TradeSavePayload = {
            trade: {
                exchange: 'mexc',
                symbol: 'BTCUSDT',
                direction: 'long',
                entryPrice: 60000,
                exitPrice: 62000,
                entryTime: 1700000000000,
                exitTime: 1700003600000,
                size: 0.5,
                leverage: 10,
                marginMode: 'cross',
                realizedPnl: 1000,
                feeOpen: 5,
                feeClose: 5,
                fundingFee: 0,
            },
            journal: {
                setupTag: 'Breakout',
                tags: ['trend', 'momentum'],
                checklist: [{ label: 'Konfirmasi volume', checked: true }],
            },
            plannedRisk: {
                plannedStop: 59000,
                plannedTarget: 63000,
                riskAmount: 500,
                plannedRr: 2.0,
            },
        }

        it('menjalankan siklus CRUD trade secara lengkap di memori', async () => {
            // 1. Create
            const createRes = await mock.trades.create(samplePayload)
            expect(createRes.ok).toBe(true)
            if (!createRes.ok) return
            const tradeId = createRes.data
            expect(tradeId).toBe(1)

            // 2. Get
            const getRes = await mock.trades.get(tradeId)
            expect(getRes.ok).toBe(true)
            if (!getRes.ok) return
            expect(getRes.data).not.toBeNull()
            expect(getRes.data?.trade.symbol).toBe('BTCUSDT')
            expect(getRes.data?.journal?.setupTag).toBe('Breakout')
            expect(getRes.data?.plannedRisk?.plannedRr).toBe(2.0)

            // 3. List dengan filter
            const listAll = await mock.trades.list()
            expect(listAll.ok).toBe(true)
            if (listAll.ok) {
                expect(listAll.data.length).toBe(1)
            }

            const listFiltered = await mock.trades.list({ symbol: 'BTC', exchange: 'mexc' })
            expect(listFiltered.ok).toBe(true)
            if (listFiltered.ok) {
                expect(listFiltered.data.length).toBe(1)
            }

            const listNone = await mock.trades.list({ symbol: 'ETH' })
            expect(listNone.ok).toBe(true)
            if (listNone.ok) {
                expect(listNone.data.length).toBe(0)
            }

            // 4. Update
            const updatePayload: TradeSavePayload = {
                ...samplePayload,
                trade: {
                    ...samplePayload.trade,
                    realizedPnl: 1500,
                },
            }
            const updateRes = await mock.trades.update(tradeId, updatePayload)
            expect(updateRes.ok).toBe(true)

            const getAfterUpdate = await mock.trades.get(tradeId)
            expect(getAfterUpdate.ok).toBe(true)
            if (getAfterUpdate.ok) {
                expect(getAfterUpdate.data?.trade.realizedPnl).toBe(1500)
            }

            // 5. Meta
            const metaRes = await mock.trades.getMeta()
            expect(metaRes.ok).toBe(true)
            if (metaRes.ok) {
                expect(metaRes.data.symbols).toContain('BTCUSDT')
                expect(metaRes.data.setupTags).toContain('Breakout')
                expect(metaRes.data.tags).toContain('trend')
                expect(metaRes.data.totalTrades).toBe(1)
            }

            // 6. Export Journal (JSON dan CSV)
            const exportJson = await mock.trades.exportJournal('json')
            expect(exportJson.ok).toBe(true)
            if (exportJson.ok) {
                expect(exportJson.data).toContain('BTCUSDT')
            }

            const exportCsv = await mock.trades.exportJournal('csv')
            expect(exportCsv.ok).toBe(true)
            if (exportCsv.ok) {
                expect(exportCsv.data).toContain('BTCUSDT')
            }

            // 7. Delete
            const deleteRes = await mock.trades.delete(tradeId)
            expect(deleteRes.ok).toBe(true)

            const getAfterDelete = await mock.trades.get(tradeId)
            expect(getAfterDelete.ok).toBe(true)
            if (getAfterDelete.ok) {
                expect(getAfterDelete.data).toBeNull()
            }
        })

        it('mengembalikan error NOT_FOUND saat update atau delete trade yang tidak ada', async () => {
            const updateRes = await mock.trades.update(999, samplePayload)
            expect(updateRes.ok).toBe(false)
            if (!updateRes.ok) {
                expect(updateRes.error.code).toBe('TRADE_NOT_FOUND')
            }

            const deleteRes = await mock.trades.delete(999)
            expect(deleteRes.ok).toBe(false)
            if (!deleteRes.ok) {
                expect(deleteRes.error.code).toBe('TRADE_NOT_FOUND')
            }
        })
    })

    describe('Domain Settings', () => {
        it('menyimpan dan membaca pengaturan secara persisten di memori', async () => {
            const setRes = await mock.settings.set({ theme: 'dark', hidePnl: true })
            expect(setRes.ok).toBe(true)

            const getRes = await mock.settings.getAll()
            expect(getRes.ok).toBe(true)
            if (getRes.ok) {
                expect(getRes.data.theme).toBe('dark')
                expect(getRes.data.hidePnl).toBe(true)
            }
        })
    })

    describe('Domain Sync & Progress Event', () => {
        it('menangani lifecycle kredensial, saldo, dan event progres sync', async () => {
            // Save & Get credentials
            const saveCred = await mock.sync.saveCredentials({
                exchange: 'bybit',
                apiKey: 'apiKeySecretKey123',
                apiSecret: 'secretValue',
            })
            expect(saveCred.ok).toBe(true)

            const statuses = await mock.sync.getCredentialStatuses()
            expect(statuses.ok).toBe(true)
            if (statuses.ok && statuses.data.length > 0) {
                expect(statuses.data[0]?.exchange).toBe('bybit')
                expect(statuses.data[0]?.keyHint).toContain('api...123')
            }

            // Listen progress event
            const progressUpdates: string[] = []
            const unlisten = mock.sync.onProgress((p) => {
                progressUpdates.push(p.stage)
            })

            mock.emitSyncProgress({
                exchange: 'bybit',
                stage: 'positions',
                message: 'Mengambil posisi aktif',
            })
            mock.emitSyncProgress({
                exchange: 'bybit',
                stage: 'done',
                message: 'Selesai sinkronisasi',
            })

            expect(progressUpdates).toEqual(['positions', 'done'])

            // Unlisten
            unlisten()
            mock.emitSyncProgress({
                exchange: 'bybit',
                stage: 'fills',
                message: 'Tidak boleh terpanggil',
            })
            expect(progressUpdates.length).toBe(2)

            // Delete credentials
            const deleteCred = await mock.sync.deleteCredentials('bybit')
            expect(deleteCred.ok).toBe(true)

            const afterDel = await mock.sync.getCredentialStatuses()
            expect(afterDel.ok).toBe(true)
            if (afterDel.ok) {
                expect(afterDel.data.length).toBe(0)
            }
        })
    })

    describe('Domain Media, Backup, AI, & System', () => {
        it('menguji operasi media biner (screenshot & video)', async () => {
            const testBytes = new Uint8Array([1, 2, 3, 4, 5])
            const uploadRes = await mock.media.uploadScreenshot({
                fileName: 'chart.png',
                data: testBytes,
            })
            expect(uploadRes.ok).toBe(true)
            if (uploadRes.ok) {
                expect(uploadRes.data).toContain('chart.png')
            }

            const remuxRes = await mock.media.remuxVideoMp4(testBytes)
            expect(remuxRes.ok).toBe(true)
            if (remuxRes.ok) {
                expect(remuxRes.data).toEqual(testBytes)
            }

            const saveRes = await mock.media.saveVideoFile('export.mp4', testBytes)
            expect(saveRes.ok).toBe(true)
            if (saveRes.ok) {
                expect(saveRes.data).toContain('export.mp4')
            }
            expect(mock.getSavedVideo('export.mp4')).toEqual(testBytes)
        })

        it('menguji alur Local Snapshot dan Device Sync', async () => {
            const status = await mock.backup.getStatus()
            expect(status.ok).toBe(true)

            const run = await mock.backup.run()
            expect(run.ok).toBe(true)

            const restore = await mock.backup.restore('/path/to/backup')
            expect(restore.ok).toBe(true)
            if (restore.ok) {
                expect(restore.data.success).toBe(true)
            }

            const vaultConnect = await mock.deviceSync.connect({
                folderPath: '/mock/sync-vault',
                passphrase: 'vault-passphrase-aman',
            })
            expect(vaultConnect.ok).toBe(true)
            const vaultStatus = await mock.deviceSync.getStatus()
            expect(vaultStatus.ok).toBe(true)
            if (vaultStatus.ok) {
                expect(vaultStatus.data.connected).toBe(true)
                expect(vaultStatus.data.hasPassphrase).toBe(true)
            }
        })

        it('menguji konfigurasi AI dan analisis jurnal', async () => {
            const saveConfig = await mock.ai.saveConfig({
                apiKey: 'sk-ai-test-key-long-enough',
                model: 'gpt-4o',
            })
            expect(saveConfig.ok).toBe(true)

            const config = await mock.ai.getConfig()
            expect(config.ok).toBe(true)
            if (config.ok) {
                expect(config.data.configured).toBe(true)
                expect(config.data.model).toBe('gpt-4o')
            }

            const analysis = await mock.ai.analyzeJournal()
            expect(analysis.ok).toBe(true)
            if (analysis.ok) {
                expect(analysis.data.summary).toContain('Analisis mock AI')
            }
        })

        it('menguji utilitas sistem, log, dan health', async () => {
            const health = await mock.system.getAppHealth()
            expect(health.ok).toBe(true)
            if (health.ok) {
                expect(health.data.ok).toBe(true)
            }

            const version = await mock.system.getAppVersion()
            expect(version.ok).toBe(true)
            if (version.ok) {
                expect(version.data).toBe('1.18.0-mock')
            }

            await mock.system.logInfo('Pesan info pengujian')
            await mock.system.logError('Pesan galat pengujian')

            const logs = await mock.system.getLogs()
            expect(logs.ok).toBe(true)
            if (logs.ok && logs.data.length >= 2) {
                expect(logs.data.length).toBe(2)
                expect(logs.data[0]?.level).toBe('INFO')
                expect(logs.data[1]?.level).toBe('ERROR')
            }

            await mock.system.clearLogs()
            const logsAfterClear = await mock.system.getLogs()
            expect(logsAfterClear.ok).toBe(true)
            if (logsAfterClear.ok) {
                expect(logsAfterClear.data.length).toBe(0)
            }
        })

        it('menguji lifecycle MCP Bridge, validasi, rotasi token, event, dan audit log', async () => {
            // 1. Default status cocok dengan backend Rust
            const statusRes = await mock.mcp.getStatus()
            expect(statusRes.ok).toBe(true)
            if (!statusRes.ok) return
            expect(statusRes.data.supported).toBe(true)
            expect(statusRes.data.localEnabled).toBe(false)
            expect(statusRes.data.localRunning).toBe(false)
            expect(statusRes.data.port).toBe(47850)
            expect(statusRes.data.localEndpoint).toBe('http://127.0.0.1:47850/mcp')
            expect(statusRes.data.remoteEnabled).toBe(false)
            expect(statusRes.data.relayState).toBe('disconnected')
            expect(statusRes.data.relayUrl).toBe('')
            expect(statusRes.data.customRelayUrl).toBeNull()
            expect(statusRes.data.effectiveRelayUrl).toBe('')
            expect(statusRes.data.remoteEndpoint).toBe('')
            expect(statusRes.data.maskUsd).toBe(true)
            expect(statusRes.data.allowWrite).toBe(false)
            expect(statusRes.data.authToken.length).toBe(64)
            const initialToken = statusRes.data.authToken

            // 2. Event status & data changed
            const statusEvents: boolean[] = []
            const dataEvents: number[] = []
            const unlistenStatus = mock.mcp.onStatusChanged((s) => {
                statusEvents.push(s.localRunning)
            })
            const unlistenData = mock.mcp.onDataChanged(() => {
                dataEvents.push(1)
            })

            // 3. Validasi port < 1024 ditolak
            const badPort = await mock.mcp.updateConfig({ port: 80 })
            expect(badPort.ok).toBe(false)
            if (!badPort.ok) {
                expect(badPort.error.code).toBe('MCP_CONFIG_UPDATE_FAILED')
            }

            // 4. Validasi URL relay non-https ditolak & remoteEnabled tanpa URL ditolak
            const badRelay = await mock.mcp.updateConfig({ customRelayUrl: 'http://evil.example' })
            expect(badRelay.ok).toBe(false)
            const remoteWithoutUrl = await mock.mcp.updateConfig({ remoteEnabled: true })
            expect(remoteWithoutUrl.ok).toBe(false)

            // 5. Update config valid (local + port + remote + custom relay + privacy + write)
            const updated = await mock.mcp.updateConfig({
                localEnabled: true,
                port: 48000,
                remoteEnabled: true,
                customRelayUrl: 'https://relay.contoh.dev/',
                maskUsd: false,
                allowWrite: true,
            })
            expect(updated.ok).toBe(true)
            if (!updated.ok) return
            expect(updated.data.localRunning).toBe(true)
            expect(updated.data.port).toBe(48000)
            expect(updated.data.localEndpoint).toBe('http://127.0.0.1:48000/mcp')
            expect(updated.data.remoteEnabled).toBe(true)
            expect(updated.data.relayState).toBe('connected')
            expect(updated.data.customRelayUrl).toBe('https://relay.contoh.dev')
            expect(updated.data.effectiveRelayUrl).toBe('https://relay.contoh.dev')
            expect(updated.data.remoteEndpoint).toBe(
                `https://relay.contoh.dev/r/${updated.data.relayId}/mcp`
            )
            expect(updated.data.maskUsd).toBe(false)
            expect(updated.data.allowWrite).toBe(true)
            expect(statusEvents).toEqual([true])

            // 6. Hapus URL relay otomatis mematikan Remote MCP (BYO Cloudflare)
            const resetRelay = await mock.mcp.updateConfig({ customRelayUrl: null })
            expect(resetRelay.ok).toBe(true)
            if (resetRelay.ok) {
                expect(resetRelay.data.customRelayUrl).toBeNull()
                expect(resetRelay.data.effectiveRelayUrl).toBe('')
                expect(resetRelay.data.remoteEndpoint).toBe('')
                expect(resetRelay.data.remoteEnabled).toBe(false)
            }

            // 7. Rotate token menghasilkan token baru berbeda
            const rotated = await mock.mcp.rotateToken()
            expect(rotated.ok).toBe(true)
            if (rotated.ok) {
                expect(rotated.data.authToken.length).toBe(64)
                expect(rotated.data.authToken).not.toBe(initialToken)
            }

            // 8. Emit data changed
            mock.emitMcpDataChanged()
            expect(dataEvents.length).toBe(1)

            unlistenStatus()
            unlistenData()
            mock.emitMcpDataChanged()
            expect(dataEvents.length).toBe(1)

            // 9. Audit log list & clear
            const emptyLogs = await mock.mcp.getAuditLogs()
            expect(emptyLogs.ok).toBe(true)
            if (emptyLogs.ok) expect(emptyLogs.data).toEqual([])

            mock.pushMcpAuditLog({
                timestampMs: 1_700_000_000_000,
                source: 'local',
                toolName: 'list_trades',
                status: 'ok',
                durationMs: 12,
                summary: 'limit=50 offset=0 count=10',
            })
            const filledLogs = await mock.mcp.getAuditLogs()
            expect(filledLogs.ok).toBe(true)
            if (filledLogs.ok) {
                expect(filledLogs.data.length).toBe(1)
                expect(filledLogs.data[0]?.toolName).toBe('list_trades')
            }

            const cleared = await mock.mcp.clearAuditLogs()
            expect(cleared.ok).toBe(true)
            const afterClear = await mock.mcp.getAuditLogs()
            expect(afterClear.ok).toBe(true)
            if (afterClear.ok) expect(afterClear.data).toEqual([])

            // 10. Deploy Cloudflare relay otomatis (mock)
            const badDeploy = await mock.mcp.deployCloudflareRelay('   ')
            expect(badDeploy.ok).toBe(false)
            const okDeploy = await mock.mcp.deployCloudflareRelay('cf-test-token')
            expect(okDeploy.ok).toBe(true)
            if (okDeploy.ok) {
                expect(okDeploy.data.relayUrl).toBe(
                    'https://nitirekso-mcp-relay.mock-trader.workers.dev'
                )
                expect(okDeploy.data.status.remoteEnabled).toBe(true)
                expect(okDeploy.data.status.relayState).toBe('connected')
            }
        })
    })
})

describe('createApiClient Factory', () => {
    it('mengembalikan InMemoryMockAdapter saat forceMock: true', () => {
        const client = createApiClient({ forceMock: true })
        expect(client).toBeInstanceOf(InMemoryMockAdapter)
    })

    it('mengembalikan InMemoryMockAdapter saat tidak di lingkungan Tauri desktop', () => {
        const client = createApiClient()
        expect(client).toBeInstanceOf(InMemoryMockAdapter)
    })

    it('mendeteksi lingkungan Tauri dengan akurat', () => {
        expect(isTauriEnvironment()).toBe(false)
    })
})

describe('NativeTauriAdapter & Error Normalization', () => {
    it('mengonversi respon invoke direct dan mutation menjadi AppResult dengan aman', async () => {
        const adapter = new NativeTauriAdapter()

        // Mock module @tauri-apps/api/core invoke
        const { invoke } = await import('@tauri-apps/api/core')
        const invokeMock = vi.mocked(invoke)

        // Skenario 1: invoke sukses pada direct call
        invokeMock.mockResolvedValueOnce({ ok: true, details: [], dbPath: 'db.sqlite' })
        const healthRes = await adapter.system.getAppHealth()
        expect(healthRes.ok).toBe(true)
        if (healthRes.ok) {
            expect(healthRes.data.dbPath).toBe('db.sqlite')
        }

        // Skenario 2: invoke throw exception pada direct call
        invokeMock.mockRejectedValueOnce(new Error('Koneksi IPC terputus'))
        const failHealth = await adapter.system.getAppHealth()
        expect(failHealth.ok).toBe(false)
        if (!failHealth.ok) {
            expect(failHealth.error.code).toBe('APP_HEALTH_ERROR')
            expect(failHealth.error.message).toBe('Koneksi IPC terputus')
        }

        // Skenario 3: invoke mutation call yang mengembalikan MutationResult ok: false
        invokeMock.mockResolvedValueOnce({ ok: false, error: 'Database terkunci' })
        const deleteRes = await adapter.trades.delete(10)
        expect(deleteRes.ok).toBe(false)
        if (!deleteRes.ok) {
            expect(deleteRes.error.code).toBe('TRADE_DELETE_FAILED')
            expect(deleteRes.error.message).toBe('Database terkunci')
        }

        // Skenario 4: invoke mutation call yang berhasil
        invokeMock.mockResolvedValueOnce({ ok: true, data: 42 })
        const createRes = await adapter.trades.create({
            trade: {
                exchange: 'mexc',
                symbol: 'ETHUSDT',
                direction: 'short',
                entryPrice: 3000,
                exitPrice: 2900,
                entryTime: 1,
                exitTime: 2,
                size: 1,
                leverage: 5,
                marginMode: null,
                realizedPnl: 100,
                feeOpen: 1,
                feeClose: 1,
                fundingFee: 0,
            },
        })
        expect(createRes.ok).toBe(true)
        if (createRes.ok) {
            expect(createRes.data).toBe(42)
        }
    })

    it('mengoptimalkan aliran biner media video tanpa serialisasi array JSON', async () => {
        const adapter = new NativeTauriAdapter()
        const { invoke } = await import('@tauri-apps/api/core')
        const invokeMock = vi.mocked(invoke)

        // 1. Uji remuxVideoMp4 dengan audio sekunder
        const dummyVideo = new Uint8Array([10, 20, 30, 40])
        const dummyAudio = new Uint8Array([100, 200])
        const remuxedBuffer = new Uint8Array([7, 8, 9]).buffer

        invokeMock.mockResolvedValueOnce(remuxedBuffer)
        const remuxRes = await adapter.media.remuxVideoMp4(dummyVideo, dummyAudio)

        expect(invokeMock).toHaveBeenCalledWith('remux_video_mp4', expect.any(Uint8Array))

        // Verifikasi payload yang dikirim ke invoke adalah Uint8Array mentah (bukan array number JSON)
        const passedPayload = invokeMock.mock.calls[0]?.[1] as Uint8Array
        expect(passedPayload).toBeInstanceOf(Uint8Array)
        // Panjang payload harus = 4 (header) + 2 (audio) + 4 (video) = 10 byte
        expect(passedPayload.byteLength).toBe(10)

        // Verifikasi header audio_len big-endian
        const view = new DataView(passedPayload.buffer, passedPayload.byteOffset, passedPayload.byteLength)
        expect(view.getUint32(0, false)).toBe(2)
        // Verifikasi isi audio dan video
        expect(Array.from(passedPayload.slice(4, 6))).toEqual([100, 200])
        expect(Array.from(passedPayload.slice(6))).toEqual([10, 20, 30, 40])

        // Verifikasi hasil kembalian adalah Uint8Array
        expect(remuxRes.ok).toBe(true)
        if (remuxRes.ok) {
            expect(remuxRes.data).toBeInstanceOf(Uint8Array)
            expect(Array.from(remuxRes.data)).toEqual([7, 8, 9])
        }

        // 2. Uji remuxVideoMp4 tanpa audio (audio_len = 0)
        invokeMock.mockResolvedValueOnce(new Uint8Array([1, 2, 3]))
        const remuxNoAudioRes = await adapter.media.remuxVideoMp4(dummyVideo)
        const passedNoAudio = invokeMock.mock.calls[1]?.[1] as Uint8Array
        const noAudioView = new DataView(passedNoAudio.buffer, passedNoAudio.byteOffset, passedNoAudio.byteLength)
        expect(noAudioView.getUint32(0, false)).toBe(0)
        expect(passedNoAudio.byteLength).toBe(4 + dummyVideo.byteLength)
        expect(remuxNoAudioRes.ok).toBe(true)

        // 3. Uji remuxVideoMp4 saat backend melempar error
        invokeMock.mockRejectedValueOnce(new Error('FFmpeg missing in system'))
        const remuxFail = await adapter.media.remuxVideoMp4(dummyVideo)
        expect(remuxFail.ok).toBe(false)
        if (!remuxFail.ok) {
            expect(remuxFail.error.code).toBe('VIDEO_REMUX_ERROR')
            expect(remuxFail.error.message).toContain('FFmpeg missing')
        }

        // 4. Uji saveVideoFile mentransmisikan Uint8Array dan header URL-encoded
        const saveBytes = new Uint8Array([55, 66, 77, 88])
        invokeMock.mockResolvedValueOnce({ ok: true, data: '/path/to/saved/video.mp4' })
        const saveRes = await adapter.media.saveVideoFile('hasil export 2026.mp4', saveBytes)

        expect(invokeMock).toHaveBeenCalledWith('save_video_file', saveBytes, {
            headers: {
                'x-file-name': 'hasil%20export%202026.mp4',
            },
        })
        expect(saveRes.ok).toBe(true)
        if (saveRes.ok) {
            expect(saveRes.data).toBe('/path/to/saved/video.mp4')
        }

        // 5. Uji saveVideoFile kegagalan mutasi backend
        invokeMock.mockResolvedValueOnce({ ok: false, error: 'Akses disk ditolak' })
        const saveFail = await adapter.media.saveVideoFile('test.mp4', saveBytes)
        expect(saveFail.ok).toBe(false)
        if (!saveFail.ok) {
            expect(saveFail.error.code).toBe('SAVE_VIDEO_FAILED')
            expect(saveFail.error.message).toBe('Akses disk ditolak')
        }
    })

    it('memanggil seluruh command MCP Tauri dengan nama dan argumen payload yang tepat', async () => {
        const adapter = new NativeTauriAdapter()
        const { invoke } = await import('@tauri-apps/api/core')
        const invokeMock = vi.mocked(invoke)
        invokeMock.mockClear()

        const sampleStatus = {
            supported: true,
            localEnabled: true,
            localRunning: true,
            port: 47850,
            localEndpoint: 'http://127.0.0.1:47850/mcp',
            remoteEnabled: false,
            relayState: 'disconnected' as const,
            relayUrl: '',
            customRelayUrl: null,
            effectiveRelayUrl: '',
            relayId: 'relay-1',
            remoteEndpoint: '',
            maskUsd: true,
            allowWrite: false,
            authToken: 'a'.repeat(64),
            lastError: null,
        }

        invokeMock.mockResolvedValueOnce(sampleStatus)
        const sRes = await adapter.mcp.getStatus()
        expect(invokeMock).toHaveBeenLastCalledWith('get_mcp_status', undefined)
        expect(sRes.ok).toBe(true)

        invokeMock.mockResolvedValueOnce({ ok: true, data: sampleStatus })
        const uRes = await adapter.mcp.updateConfig({ localEnabled: true, port: 47850 })
        expect(invokeMock).toHaveBeenLastCalledWith('update_mcp_config', {
            payload: { localEnabled: true, port: 47850 },
        })
        expect(uRes.ok).toBe(true)

        invokeMock.mockResolvedValueOnce({ ok: true, data: sampleStatus })
        const rRes = await adapter.mcp.rotateToken()
        expect(invokeMock).toHaveBeenLastCalledWith('rotate_mcp_token', undefined)
        expect(rRes.ok).toBe(true)

        invokeMock.mockResolvedValueOnce([])
        const lRes = await adapter.mcp.getAuditLogs()
        expect(invokeMock).toHaveBeenLastCalledWith('get_mcp_audit_logs', undefined)
        expect(lRes.ok).toBe(true)

        invokeMock.mockResolvedValueOnce({ ok: true })
        const cRes = await adapter.mcp.clearAuditLogs()
        expect(invokeMock).toHaveBeenLastCalledWith('clear_mcp_audit_logs', undefined)
        expect(cRes.ok).toBe(true)

        invokeMock.mockResolvedValueOnce({
            ok: true,
            data: {
                relayUrl: 'https://nitirekso-mcp-relay.user.workers.dev',
                accountId: 'acc-1',
                subdomain: 'user',
                updatedExisting: false,
                healthVerified: true,
                status: sampleStatus,
            },
        })
        const dRes = await adapter.mcp.deployCloudflareRelay('cf-tok-123')
        expect(invokeMock).toHaveBeenLastCalledWith('deploy_mcp_cloudflare_relay', {
            apiToken: 'cf-tok-123',
        })
        expect(dRes.ok).toBe(true)
    })
})

describe('Backwards Compatibility Bridge (createTauriApi)', () => {
    it('menjaga kontrak PreloadApi / window.api 100% kompatibel tanpa merusak pemanggil lama', async () => {
        const mock = new InMemoryMockAdapter()
        const api = createTauriApi(mock)

        // 1. Operasi direct (mis. getAppHealth, getTradeMeta, listTrades)
        const health = await api.getAppHealth()
        expect(health.ok).toBe(true)
        expect(health.dbPath).toBe(':memory:')

        const meta = await api.getTradeMeta()
        expect(meta.totalTrades).toBe(0)

        // 2. Operasi mutasi yang mengembalikan MutationResult (mis. createTrade)
        const createRes = await api.createTrade({
            trade: {
                exchange: 'binance',
                symbol: 'SOLUSDT',
                direction: 'long',
                entryPrice: 150,
                exitPrice: 160,
                entryTime: 1000,
                exitTime: 2000,
                size: 10,
                leverage: 3,
                marginMode: 'isolated',
                realizedPnl: 100,
                feeOpen: 0.5,
                feeClose: 0.5,
                fundingFee: 0,
            },
        })
        expect(createRes.ok).toBe(true)
        expect(createRes.data).toBe(1)

        // 3. Memastikan listTrades mengembalikan daftar trade murni
        const trades = await api.listTrades()
        expect(Array.isArray(trades)).toBe(true)
        expect(trades.length).toBe(1)
        expect(trades[0]?.trade.symbol).toBe('SOLUSDT')

        // 4. Operasi mutasi yang gagal (mis. deleteTrade pada ID fiktif)
        const deleteRes = await api.deleteTrade(9999)
        expect(deleteRes.ok).toBe(false)
        expect(deleteRes.error).toContain('tidak ditemukan')

        // 5. Operasi video remuxing biner
        const dummyData = new Uint8Array([10, 20, 30])
        const remuxRes = await api.remuxVideoMp4!(dummyData)
        expect(remuxRes.ok).toBe(true)
        expect(remuxRes.data).toEqual(dummyData)

        // 6. Operasi salin jurnal antar trade (termasuk Planned Risk & hapus rMultiple saat sumber kosong)
        const targetRes = await api.createTrade({
            trade: {
                exchange: 'binance',
                symbol: 'SOLUSDT',
                direction: 'long',
                entryPrice: 152,
                exitPrice: 160,
                entryTime: 1100,
                exitTime: 2100,
                size: 5,
                leverage: 3,
                marginMode: 'isolated',
                realizedPnl: 40,
                feeOpen: 0.2,
                feeClose: 0.2,
                fundingFee: 0,
            },
            plannedRisk: {
                plannedStop: 145,
                plannedTarget: 170,
                riskAmount: 20,
                plannedRr: 2.5,
            },
        })
        expect(targetRes.ok).toBe(true)
        const copyRes = await api.copyTradeJournal(1, [targetRes.data!])
        expect(copyRes.ok).toBe(true)
        expect(copyRes.data).toBe(1)
        const updatedTarget = await api.getTrade(targetRes.data!)
        expect(updatedTarget?.plannedRisk).toBeNull()
        expect(updatedTarget?.rMultiple).toBeNull()

        // 7. Operasi kelola folder default ekspor media & save_as vs default
        const initialFolder = await api.getMediaExportFolder!()
        expect(initialFolder.path).toBeNull()
        const pickedFolder = await api.selectMediaExportFolder!()
        expect(pickedFolder.ok).toBe(true)
        expect(pickedFolder.data?.path).toBe('/mock/exports/nitirekso')

        const defaultSave = await api.saveMediaExport!('pnl.png', 'image/png', dummyData, 'default')
        expect(defaultSave.data).toBe('/mock/exports/nitirekso/pnl.png')
        const saveAs = await api.saveMediaExport!('pnl.png', 'image/png', dummyData, 'save_as')
        expect(saveAs.data).toBe('/mock/exports/pnl.png')

        const resetRes = await api.resetMediaExportFolder!()
        expect(resetRes.ok).toBe(true)
        const afterReset = await api.getMediaExportFolder!()
        expect(afterReset.path).toBeNull()

        // 8. Operasi MCP Bridge pada window.api
        const mcpStatus = await api.getMcpStatus()
        expect(mcpStatus.port).toBe(47850)
        expect(mcpStatus.maskUsd).toBe(true)
        expect(mcpStatus.allowWrite).toBe(false)
        const mcpUpdate = await api.updateMcpConfig({ localEnabled: true, port: 47999 })
        expect(mcpUpdate.ok).toBe(true)
        expect(mcpUpdate.data?.port).toBe(47999)
        const mcpRotate = await api.rotateMcpToken()
        expect(mcpRotate.ok).toBe(true)
        expect(mcpRotate.data?.authToken).not.toBe(mcpStatus.authToken)
        const mcpLogs = await api.getMcpAuditLogs()
        expect(mcpLogs).toEqual([])
        const mcpClear = await api.clearMcpAuditLogs()
        expect(mcpClear.ok).toBe(true)
    })
})
