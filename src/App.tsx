import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TradeDetail } from '@shared/domain'
import { AppShell, type RouteId } from './components/AppShell'
import { SyncPanel } from './components/SyncPanel'
import { Button } from './components/ui'
import { PnlValue } from './components/PnlValue'
import { useTheme } from './hooks/useTheme'
import { useTrades } from './hooks/useTrades'
import { useHidePnl } from './hooks/useHidePnl'
import { useAppUpdater } from './hooks/useAppUpdater'
import { hydrateCustomThemesFromSettings } from './lib/customThemes'
import { hydrateLocaleFromSettings, useI18n } from './lib/i18n'
import { isAndroidApp } from './lib/platform'
import { hydrateShareSettingsFromBackend } from './lib/shareSettings'
import { migrateLegacyWebStorageIfNeeded } from './lib/storageMigration'
import { getUpdatePillContent } from './lib/update/updateHelpers'
import { updateService } from './lib/update/updateService'
import { Analytics } from './routes/Analytics'
import { Dashboard } from './routes/Dashboard'
import { ErrorLog } from './routes/ErrorLog'
import { JournalEntry, type JournalSubTab } from './routes/JournalEntry'
import { Settings, type SettingsTabId } from './routes/Settings'
import { TradeEditor } from './routes/TradeEditor'
import { TradeLog } from './routes/TradeLog'
import { About } from './routes/About'

/**
 * Orkestrator aplikasi.
 *
 * Navigasi memakai state sederhana, bukan router. Aplikasi desktop dengan lima
 * halaman tidak butuh URL routing, dan menambahkannya berarti menambah
 * dependency serta kompleksitas yang tidak memberi manfaat.
 *
 * Editor trade ditampilkan sebagai overlay penuh, bukan halaman terpisah —
 * supaya konteks daftar trade tetap terasa dekat saat mengedit.
 */

export default function App(): React.JSX.Element {
    const [route, setRoute] = useState<RouteId>('dashboard')
    const [journalTab, setJournalTab] = useState<JournalSubTab>('trades')
    const [selectedReviewDocId, setSelectedReviewDocId] = useState<number | null>(null)
    const [settingsTab, setSettingsTab] = useState<SettingsTabId | undefined>(undefined)
    const [editing, setEditing] = useState<TradeDetail | null>(null)
    const [creating, setCreating] = useState(false)
    const [dbPath, setDbPath] = useState('')

    const { t } = useI18n()
    const { theme, colorblindSafe, isDark, setTheme, setColorblindSafe } = useTheme()
    const { trades, meta, loading, error, reload } = useTrades()
    const { hidePnl, setHidePnl } = useHidePnl()
    const updaterState = useAppUpdater()
    const updatePill = useMemo(() => getUpdatePillContent(updaterState), [updaterState])

    // Hidrasi pengaturan & media dari Local Cache SQLite, migrasi satu kali, dan dengarkan Device Sync.
    useEffect(() => {
        let isMounted = true

        const hydrateAllSettings = async () => {
            try {
                if (!window.api?.getSettings) return
                const rawSettings = await window.api.getSettings()
                const migratedSettings = await migrateLegacyWebStorageIfNeeded(rawSettings)
                if (!isMounted) return
                hydrateLocaleFromSettings(migratedSettings)
                hydrateCustomThemesFromSettings(migratedSettings)
                await hydrateShareSettingsFromBackend(migratedSettings)
            } catch {
                // Tidak fatal bila IPC belum siap
            }
        }

        void hydrateAllSettings()

        // Inisialisasi Hybrid In-App Updater: silent check setelah 3 detik + berkala tiap 6 jam
        void updateService.init()
        const initialUpdateTimer = window.setTimeout(() => {
            void updateService.checkForUpdates({ silent: true })
        }, 3000)
        const periodicUpdateTimer = window.setInterval(() => {
            void updateService.checkForUpdates({ silent: true })
        }, 6 * 60 * 60 * 1000)

        window.api
            .getAppHealth()
            .then((health) => {
                setDbPath(health.dbPath)
                void window.api.logInfo(`[App] Aplikasi Trading Journal dibuka. DB: ${health.dbPath}`)
            })
            .catch(() => setDbPath('tidak diketahui'))

        const handleGlobalError = (event: ErrorEvent) => {
            void window.api.logError(event.message, event.error?.stack ?? event.error)
        }
        const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
            void window.api.logError('Unhandled Promise Rejection di Renderer', event.reason)
        }

        window.addEventListener('error', handleGlobalError)
        window.addEventListener('unhandledrejection', handleUnhandledRejection)

        // Dengarkan pembaruan dari Sync Vault (file watcher / manual sync / connect)
        const unlistenDeviceSync = window.api.onDeviceSyncUpdated?.(() => {
            void reload()
            void hydrateAllSettings()
        })

        // Dengarkan mutasi jurnal atau review dari tool tulis MCP Bridge
        const unlistenMcpData = window.api.onMcpDataChanged?.(() => {
            void reload()
        })

        // Pull ringan saat jendela kembali aktif / aplikasi mobile kembali ke foreground (throttled minimal 5 detik)
        let lastFocusSyncAt = 0
        const triggerForegroundDeviceSync = () => {
            const now = Date.now()
            if (now - lastFocusSyncAt < 5000) return
            lastFocusSyncAt = now
            if (!window.api?.runDeviceSync) return
            void window.api.runDeviceSync().then((res) => {
                if (
                    res.ok &&
                    res.data &&
                    (res.data.appliedOps > 0 || res.data.mediaSynced > 0 || res.data.credentialsSynced > 0)
                ) {
                    void reload()
                    void hydrateAllSettings()
                }
            })
        }
        const handleWindowFocus = () => {
            triggerForegroundDeviceSync()
        }
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                triggerForegroundDeviceSync()
            }
        }
        window.addEventListener('focus', handleWindowFocus)
        document.addEventListener('visibilitychange', handleVisibilityChange)

        // Di Android tidak ada file watcher OS untuk SAF; jalankan polling ringan tiap 15 detik
        // hanya ketika aplikasi sedang aktif di layar depan (berhenti total saat di background).
        const androidForegroundSyncTimer = isAndroidApp()
            ? window.setInterval(() => {
                  if (document.visibilityState === 'visible') {
                      triggerForegroundDeviceSync()
                  }
              }, 15_000)
            : null

        // --- Sinkron Exchange Otomatis Saat Pertama Kali Buka App ---
        const triggerStartupSync = async () => {
            try {
                const statuses = await window.api.getCredentialStatuses()
                const hasConfigured = statuses.some((s) => s.configured)
                if (!hasConfigured) {
                    void window.api.logInfo('[App] Melewati auto-sync startup: belum ada exchange yang dikonfigurasi.')
                    return
                }

                void window.api.logInfo('[App] Memulai sinkronisasi otomatis saat pembukaan aplikasi...')
                const res = await window.api.runSync()
                if (isMounted) {
                    if (res.ok) {
                        void window.api.logInfo('[App] Sinkronisasi otomatis startup selesai dengan sukses.')
                    } else {
                        void window.api.logWarn(`[App] Sinkronisasi otomatis startup selesai dengan catatan: ${res.error ?? 'tidak diketahui'}`)
                    }
                    await reload()
                    window.dispatchEvent(new CustomEvent('app:sync-complete'))
                }
            } catch (err) {
                void window.api.logWarn('[App] Gagal menjalankan sinkronisasi otomatis startup:', err)
            }
        }

        void triggerStartupSync()

        const handleGlobalSyncComplete = () => {
            void reload()
        }
        window.addEventListener('app:sync-complete', handleGlobalSyncComplete)

        return () => {
            isMounted = false
            if (unlistenDeviceSync) unlistenDeviceSync()
            if (unlistenMcpData) unlistenMcpData()
            window.clearTimeout(initialUpdateTimer)
            window.clearInterval(periodicUpdateTimer)
            window.removeEventListener('error', handleGlobalError)
            window.removeEventListener('unhandledrejection', handleUnhandledRejection)
            window.removeEventListener('focus', handleWindowFocus)
            document.removeEventListener('visibilitychange', handleVisibilityChange)
            if (androidForegroundSyncTimer !== null) {
                window.clearInterval(androidForegroundSyncTimer)
            }
            window.removeEventListener('app:sync-complete', handleGlobalSyncComplete)
        }
    }, [reload])

    const isEditing = creating || editing !== null

    // Shortcut Navigasi Keyboard (Ctrl+1 s/d Ctrl+6)
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
                return
            }

            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
                switch (e.key) {
                    case '1':
                        e.preventDefault()
                        setRoute('dashboard')
                        break
                    case '2':
                        e.preventDefault()
                        setRoute('trades')
                        break
                    case '3':
                        e.preventDefault()
                        setRoute('journal')
                        break
                    case '4':
                        e.preventDefault()
                        setRoute('analytics')
                        break
                    case '5':
                        e.preventDefault()
                        setRoute('settings')
                        break
                    case '6':
                        e.preventDefault()
                        setRoute('about')
                        break
                }
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [])

    const closeEditor = useCallback(() => {
        setCreating(false)
        setEditing(null)
    }, [])

    const handleSaved = useCallback(async (): Promise<void> => {
        await reload()
        closeEditor()
    }, [reload, closeEditor])

    const handleDelete = useCallback(
        async (detail: TradeDetail): Promise<void> => {
            const confirmed = window.confirm(
                `Hapus trade ${detail.trade.symbol} #${detail.trade.id}?\n\n` +
                'Catatan jurnal dan checklist untuk trade ini ikut terhapus. ' +
                'Tindakan ini tidak bisa dibatalkan.'
            )
            if (!confirmed) return

            const result = await window.api.deleteTrade(detail.trade.id)
            if (!result.ok) {
                window.alert(result.error ?? 'Gagal menghapus trade.')
                return
            }
            await reload()
            if (editing?.trade.id === detail.trade.id) closeEditor()
        },
        [reload, editing, closeEditor]
    )

    const handleNavigate = useCallback((next: RouteId) => {
        if (isEditing && next !== route) {
            const confirmed = window.confirm(
                'Editor trade sedang terbuka. Pindah halaman sekarang akan menutup editor dan membuang perubahan yang belum disimpan. Lanjutkan?'
            )
            if (!confirmed) return
        }
        setRoute(next)
        closeEditor()
    }, [isEditing, route, closeEditor])

    const handleExport = useCallback(async (format: 'csv' | 'json' | 'pdf'): Promise<void> => {
        const result = await window.api.exportJournal(format, {})
        if (!result.ok) {
            window.alert(result.error ?? 'Gagal mengekspor journal.')
        }
    }, [])

    const handleCreateReviewFromAi = useCallback(
        async (
            markdown: string,
            title: string,
            range?: { from?: number; to?: number }
        ): Promise<void> => {
            if (!window.api?.createReviewDocument) return
            let periodType: 'weekly' | 'monthly' | 'free' = 'free'
            if (range?.from && range?.to) {
                const days = Math.round((range.to - range.from) / 86_400_000) + 1
                if (days <= 7) {
                    periodType = 'weekly'
                } else if (days >= 28 && days <= 31) {
                    periodType = 'monthly'
                }
            }
            const res = await window.api.createReviewDocument({
                periodType,
                periodStart: range?.from ?? null,
                periodEnd: range?.to ?? null,
                title,
                contentMd: markdown,
                tags: ['ai-insight']
            })
            if (res.ok && res.data) {
                setSelectedReviewDocId(res.data.id)
                setJournalTab('reviews')
                setRoute('journal')
            } else {
                window.alert(res.error ?? t('reviews.error.createFromAiFailed'))
            }
        },
        [t]
    )

    /** Status ringkas + sync di kaki sidebar. */
    const statusSlot = useMemo(
        () => (
            <div className="flex flex-col gap-1.5 text-[10px] text-muted-foreground">
                <div className="flex items-center justify-between">
                    <span>{t('nav.totalTrades')}</span>
                    <span className="tabular font-semibold text-foreground">{trades.length}</span>
                </div>
                <div className="flex items-center justify-between">
                    <span>{t('nav.database')}</span>
                    <span className={error ? 'text-loss font-semibold' : 'text-profit font-semibold'}>
                        {error ? t('nav.dbError') : loading ? t('nav.dbLoading') : t('nav.dbReady')}
                    </span>
                </div>
                <div className="my-1">
                    <SyncPanel variant="compact" onSyncComplete={reload} />
                </div>
                <div className="flex gap-1">
                    <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 flex-1 px-1.5 text-[10px]"
                        onClick={() => setTheme(isDark ? 'light' : 'dark')}
                    >
                        {isDark ? t('appearance.modeLight') : t('appearance.modeDark')}
                    </Button>
                    <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 flex-1 px-1.5 text-[10px]"
                        onClick={() => setColorblindSafe(!colorblindSafe)}
                        title={t('appearance.colorblindHint')}
                    >
                        {colorblindSafe ? 'CB: On' : 'CB: Off'}
                    </Button>
                </div>
                <div className="flex gap-1">
                    <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 flex-1 px-1.5 text-[10px]"
                        onClick={() => setHidePnl(!hidePnl)}
                    >
                        <PnlValue value={hidePnl ? t('nav.showPnl') : t('nav.hidePnl')} hide={false} />
                    </Button>
                </div>
            </div>
        ),
        [trades.length, error, loading, isDark, colorblindSafe, setTheme, setColorblindSafe, hidePnl, setHidePnl, t, reload]
    )

    return (
        <AppShell active={route} onNavigate={handleNavigate} statusSlot={statusSlot} updatePill={updatePill}>
            {isEditing ? (
                <TradeEditor
                    detail={editing}
                    trades={trades}
                    meta={meta}
                    hidePnl={hidePnl}
                    onSaved={handleSaved}
                    onDataChanged={reload}
                    onCancel={closeEditor}
                />
            ) : route === 'dashboard' ? (
                <Dashboard trades={trades} hidePnl={hidePnl} />
            ) : route === 'trades' ? (
                <TradeLog
                    trades={trades}
                    loading={loading}
                    error={error}
                    onEdit={setEditing}
                    onDelete={(detail) => void handleDelete(detail)}
                    onCreate={() => setCreating(true)}
                    hidePnl={hidePnl}
                    onExport={(format) => void handleExport(format)}
                    onDataChanged={reload}
                />
            ) : route === 'journal' ? (
                <JournalEntry
                    trades={trades}
                    hidePnl={hidePnl}
                    activeTab={journalTab}
                    onTabChange={setJournalTab}
                    selectedReviewDocId={selectedReviewDocId}
                    onSelectReviewDocId={setSelectedReviewDocId}
                    onOpen={setEditing}
                    onDataChanged={reload}
                />
            ) : route === 'analytics' ? (
                <Analytics
                    trades={trades}
                    hidePnl={hidePnl}
                    onOpenTrade={setEditing}
                    onOpenAiSettings={() => {
                        setSettingsTab('journal')
                        setRoute('settings')
                    }}
                    onCreateReviewFromAi={handleCreateReviewFromAi}
                />
            ) : route === 'settings' ? (
                <Settings
                    theme={theme}
                    colorblindSafe={colorblindSafe}
                    isDark={isDark}
                    initialTab={settingsTab}
                    onThemeChange={setTheme}
                    onColorblindChange={setColorblindSafe}
                    dbPath={dbPath}
                    onChecklistTemplateSaved={reload}
                    onDataChanged={reload}
                />
            ) : route === 'about' ? (
                <About />
            ) : (
                <ErrorLog />
            )}
        </AppShell>
    )
}
