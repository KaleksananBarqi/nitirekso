import { useCallback, useEffect, useState } from 'react'
import type { MediaExportFolderInfo } from '@shared/ipc-contract'
import { Badge, Button, Card, CardHeader } from './ui'
import { useI18n } from '../lib/i18n'
import { isAndroidApp } from '../lib/platform'

const EMPTY_FOLDER: MediaExportFolderInfo = {
    path: null,
    displayName: null,
    isSaf: false,
}

export function useMediaExportFolder() {
    const [folder, setFolder] = useState<MediaExportFolderInfo>(EMPTY_FOLDER)
    const [busy, setBusy] = useState(false)

    const refresh = useCallback(async () => {
        if (!window.api?.getMediaExportFolder) return
        try {
            const info = await window.api.getMediaExportFolder()
            setFolder(info)
        } catch {
            // Abaikan error pembacaan awal
        }
    }, [])

    useEffect(() => {
        void refresh()
    }, [refresh])

    const selectFolder = useCallback(async (): Promise<MediaExportFolderInfo | null> => {
        if (!window.api?.selectMediaExportFolder) return null
        setBusy(true)
        try {
            const res = await window.api.selectMediaExportFolder()
            if (res.ok && res.data) {
                setFolder(res.data)
                return res.data
            }
            return null
        } finally {
            setBusy(false)
        }
    }, [])

    const resetFolder = useCallback(async (): Promise<boolean> => {
        if (!window.api?.resetMediaExportFolder) return false
        setBusy(true)
        try {
            const res = await window.api.resetMediaExportFolder()
            if (res.ok) {
                setFolder(EMPTY_FOLDER)
                return true
            }
            return false
        } finally {
            setBusy(false)
        }
    }, [])

    return {
        folder,
        busy,
        refresh,
        selectFolder,
        resetFolder,
    }
}

/**
 * Kartu pengaturan Folder Default Ekspor Media di halaman Settings.
 */
export function ExportFolderSettingsCard(): React.JSX.Element {
    const { t } = useI18n()
    const { folder, busy, selectFolder, resetFolder } = useMediaExportFolder()
    const [feedback, setFeedback] = useState<string | null>(null)
    const android = isAndroidApp()
    const hasFolder = Boolean(folder.path)

    const handleSelect = async () => {
        const picked = await selectFolder()
        if (picked) {
            setFeedback(t('exportFolder.savedSuccess'))
            setTimeout(() => setFeedback(null), 3000)
        }
    }

    const handleReset = async () => {
        const ok = await resetFolder()
        if (ok) {
            setFeedback(t('exportFolder.resetSuccess'))
            setTimeout(() => setFeedback(null), 3000)
        }
    }

    return (
        <Card>
            <CardHeader
                title={t('exportFolder.title')}
                description={t('exportFolder.subtitle')}
            />
            <div className="flex flex-col gap-3 p-4">
                <div className="flex flex-col gap-1 rounded-lg bg-muted/50 px-3 py-2.5 text-xs">
                    <span className="text-[11px] text-muted-foreground">
                        {t('exportFolder.activeLabel')}
                    </span>
                    <span
                        className="truncate font-mono text-xs text-foreground"
                        title={folder.path ?? undefined}
                    >
                        {hasFolder
                            ? folder.displayName || folder.path
                            : android
                              ? t('exportFolder.notSetAndroid')
                              : t('exportFolder.notSetDesktop')}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        size="sm"
                        variant="primary"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => void handleSelect()}
                        disabled={busy}
                    >
                        <svg viewBox="0 0 24 24" className="mr-1.5 h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                        </svg>
                        {hasFolder ? t('exportFolder.change') : t('exportFolder.choose')}
                    </Button>
                    {hasFolder && (
                        <Button
                            size="sm"
                            variant="outline"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void handleReset()}
                            disabled={busy}
                        >
                            <svg viewBox="0 0 24 24" className="mr-1.5 h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                                <path d="M3 3v5h5" />
                            </svg>
                            {t('exportFolder.reset')}
                        </Button>
                    )}
                    {feedback && <Badge tone="profit">{feedback}</Badge>}
                </div>
            </div>
        </Card>
    )
}

export type MediaExportFolderState = ReturnType<typeof useMediaExportFolder>

interface ExportFolderBarProps {
    folderState: MediaExportFolderState
    askLocationOnce?: boolean
    onToggleAskLocationOnce?: (next: boolean) => void
    onSaveAs?: () => void
    saveAsDisabled?: boolean
    savedLocation?: string | null
    folderUnavailableError?: string | null
    onClearError?: () => void
}

/**
 * Bar ringkas indikator & kontrol folder ekspor di dalam modal Share PnL / Share Analytics.
 */
export function ExportFolderBar({
    folderState,
    askLocationOnce = false,
    onToggleAskLocationOnce,
    onSaveAs,
    saveAsDisabled,
    savedLocation,
    folderUnavailableError,
    onClearError,
}: ExportFolderBarProps): React.JSX.Element {
    const { t } = useI18n()
    const { folder, busy, selectFolder, resetFolder } = folderState
    const android = isAndroidApp()
    const hasFolder = Boolean(folder.path)

    const handlePickAgain = async () => {
        const picked = await selectFolder()
        if (picked) {
            onClearError?.()
        }
    }

    return (
        <div className="flex flex-col gap-2 px-2">
            {folderUnavailableError && (
                <div className="flex flex-col gap-2 rounded-xl border border-loss/40 bg-loss/10 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2">
                        <svg viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0 text-loss" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                            <line x1="12" y1="9" x2="12" y2="13" />
                            <line x1="12" y1="17" x2="12.01" y2="17" />
                        </svg>
                        <div className="min-w-0">
                            <div className="font-semibold text-foreground">
                                {t('exportFolder.unavailableTitle')}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                                {t('exportFolder.unavailableDesc')}
                            </div>
                        </div>
                    </div>
                    <Button
                        size="sm"
                        variant="primary"
                        className="min-h-11 shrink-0 sm:min-h-8"
                        onClick={() => void handlePickAgain()}
                        disabled={busy}
                    >
                        {t('exportFolder.pickAgain')}
                    </Button>
                </div>
            )}

            {savedLocation && !folderUnavailableError && (
                <div className="truncate rounded-lg border border-profit/35 bg-profit/10 px-3 py-1.5 text-[11px] font-medium text-profit">
                    {savedLocation}
                </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/35 px-3 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                    </svg>
                    <span className="truncate text-[11px] text-muted-foreground" title={folder.path ?? undefined}>
                        <strong className="font-medium text-foreground">
                            {t('exportFolder.activeLabel')}:
                        </strong>{' '}
                        {hasFolder
                            ? folder.displayName || folder.path
                            : android
                              ? t('exportFolder.notSetAndroid')
                              : t('exportFolder.notSetDesktop')}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {!android && hasFolder && onToggleAskLocationOnce && (
                        <label className="flex min-h-11 cursor-pointer select-none items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2.5 text-[11px] text-foreground sm:min-h-8">
                            <input
                                type="checkbox"
                                checked={askLocationOnce}
                                onChange={(e) => onToggleAskLocationOnce(e.target.checked)}
                                className="h-3.5 w-3.5 accent-[var(--primary)]"
                            />
                            <span>{t('exportFolder.askOnce')}</span>
                        </label>
                    )}
                    {!android && hasFolder && !onToggleAskLocationOnce && onSaveAs && (
                        <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-11 px-2.5 text-[11px] sm:min-h-8"
                            onClick={onSaveAs}
                            disabled={busy || saveAsDisabled}
                        >
                            {t('exportFolder.saveAs')}
                        </Button>
                    )}
                    <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11 px-3 text-[11px] sm:min-h-8 sm:px-2.5"
                        onClick={() => void handlePickAgain()}
                        disabled={busy}
                    >
                        {hasFolder ? t('exportFolder.change') : t('exportFolder.choose')}
                    </Button>
                    {hasFolder && (
                        <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-11 px-2.5 text-[11px] text-muted-foreground hover:text-foreground sm:min-h-8"
                            onClick={() => void resetFolder()}
                            disabled={busy}
                        >
                            {t('exportFolder.reset')}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    )
}
