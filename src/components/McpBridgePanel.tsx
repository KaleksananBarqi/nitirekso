import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { McpAuditEntry, McpRelayState, McpStatus, UpdateMcpConfigPayload } from '@shared/ipc-contract'
import { useI18n, type TranslationKey } from '../lib/i18n'
import { cn } from '../lib/utils'
import { Badge, Button, Card, CardHeader, ErrorNote, Field, TextInput, ToggleSwitch } from './ui'

export type McpGuideTabId = 'local' | 'remote' | 'capabilities'

export const MCP_GUIDE_TABS: ReadonlyArray<McpGuideTabId> = ['local', 'remote', 'capabilities']

const CLOUDFLARE_SIGNUP_URL = 'https://dash.cloudflare.com/sign-up'
const CLOUDFLARE_API_TOKEN_URL = 'https://dash.cloudflare.com/profile/api-tokens'

/** Daftar nama tool baca yang sesuai persis dengan src-tauri/src/mcp/tools.rs. */
export const MCP_READ_TOOLS = [
    'list_trades',
    'get_trade',
    'get_trade_meta',
    'get_performance_summary',
    'get_balances',
    'list_review_documents',
    'get_review_document'
] as const

/** Daftar nama tool tulis yang dijaga oleh allowWrite di src-tauri/src/mcp/tools.rs. */
export const MCP_WRITE_TOOLS = [
    'update_trade_journal',
    'create_review_document',
    'update_review_document'
] as const

export type McpReadToolName = (typeof MCP_READ_TOOLS)[number]
export type McpWriteToolName = (typeof MCP_WRITE_TOOLS)[number]

/** Validasi port TCP MCP lokal agar berada di rentang user-space (1024..=65535). */
export function validateMcpPort(
    raw: string
): { ok: true; port: number } | { ok: false; reason: 'invalid' | 'range' } {
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) {
        return { ok: false, reason: 'invalid' }
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
        return { ok: false, reason: 'range' }
    }
    return { ok: true, port: parsed }
}

/**
 * Validasi URL relay kustom: kosong mengembalikan null (pakai default).
 * Hanya menerima https:// atau loopback lokal http://127.0.0.1, http://localhost, atau http://[::1].
 */
export function validateCustomRelayUrl(
    raw: string
): { ok: true; url: string | null } | { ok: false } {
    const trimmed = raw.trim().replace(/\/+$/, '')
    if (trimmed === '') {
        return { ok: true, url: null }
    }
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return { ok: false }
    }
    const hostname = parsed.hostname.toLowerCase()
    if (!hostname) {
        return { ok: false }
    }
    if (parsed.protocol === 'https:') {
        return { ok: true, url: trimmed }
    }
    const isLoopback =
        hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
    if (parsed.protocol === 'http:' && isLoopback) {
        return { ok: true, url: trimmed }
    }
    return { ok: false }
}

/** Menghasilkan snippet JSON Streamable HTTP lokal memakai endpoint dan token aktif. */
export function buildLocalHttpConfigSnippet(localEndpoint: string, authToken: string): string {
    return JSON.stringify(
        {
            mcpServers: {
                nitirekso: {
                    type: 'streamable-http',
                    url: localEndpoint,
                    headers: {
                        Authorization: `Bearer ${authToken}`
                    }
                }
            }
        },
        null,
        2
    )
}

/** Menghasilkan snippet fallback stdio berbasis npx mcp-remote untuk client lama. */
export function buildStdioFallbackSnippet(localEndpoint: string, authToken: string): string {
    return JSON.stringify(
        {
            mcpServers: {
                nitirekso: {
                    command: 'npx',
                    args: [
                        '-y',
                        'mcp-remote',
                        localEndpoint,
                        '--header',
                        `Authorization: Bearer ${authToken}`
                    ]
                }
            }
        },
        null,
        2
    )
}

/** Menghasilkan snippet JSON Remote MCP (Managed Relay) memakai URL remote dan token aktif. */
export function buildRemoteConfigSnippet(remoteEndpoint: string, authToken: string): string {
    return JSON.stringify(
        {
            mcpServers: {
                nitirekso: {
                    type: 'streamable-http',
                    url: remoteEndpoint,
                    headers: {
                        Authorization: `Bearer ${authToken}`
                    }
                }
            }
        },
        null,
        2
    )
}

/** Menentukan tab panduan berikutnya untuk navigasi keyboard tablist. */
export function getNextGuideTabId(current: McpGuideTabId, key: string): McpGuideTabId | null {
    const idx = MCP_GUIDE_TABS.indexOf(current)
    if (idx === -1) return null
    if (key === 'ArrowRight') return MCP_GUIDE_TABS[(idx + 1) % MCP_GUIDE_TABS.length]!
    if (key === 'ArrowLeft')
        return MCP_GUIDE_TABS[(idx - 1 + MCP_GUIDE_TABS.length) % MCP_GUIDE_TABS.length]!
    if (key === 'Home') return MCP_GUIDE_TABS[0]!
    if (key === 'End') return MCP_GUIDE_TABS[MCP_GUIDE_TABS.length - 1]!
    return null
}

/** Pemetaan warna badge status koneksi Managed Relay. */
export function getRelayBadgeTone(state: McpRelayState): 'profit' | 'warning' | 'loss' | 'muted' {
    switch (state) {
        case 'connected':
            return 'profit'
        case 'connecting':
        case 'reconnecting':
            return 'warning'
        case 'error':
            return 'loss'
        default:
            return 'muted'
    }
}

/** Pemetaan warna badge status panggilan audit log. */
export function getAuditStatusBadgeTone(
    status: McpAuditEntry['status']
): 'profit' | 'warning' | 'loss' {
    if (status === 'ok') return 'profit'
    if (status === 'denied') return 'warning'
    return 'loss'
}

/** Menyensor Bearer token agar tidak mudah terbaca dari tangkapan layar secara tidak sengaja. */
export function maskBearerToken(token: string): string {
    if (!token) return ''
    if (token.length <= 12) return '•'.repeat(token.length)
    return `${token.slice(0, 6)}${'•'.repeat(16)}${token.slice(-6)}`
}

function getRelayStatusLabelKey(state: McpRelayState): TranslationKey {
    switch (state) {
        case 'connected':
            return 'settings.mcp.badge.relayConnected'
        case 'connecting':
            return 'settings.mcp.badge.relayConnecting'
        case 'reconnecting':
            return 'settings.mcp.badge.relayReconnecting'
        case 'error':
            return 'settings.mcp.badge.relayError'
        default:
            return 'settings.mcp.badge.relayDisconnected'
    }
}

function formatAuditTime(timestampMs: number): string {
    const d = new Date(timestampMs)
    if (Number.isNaN(d.getTime())) return '--:--:--'
    return d.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    })
}

async function copyTextToClipboard(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text)
            return true
        }
    } catch {
        // Lanjut ke fallback textarea
    }
    try {
        if (typeof document === 'undefined') return false
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        return ok
    } catch {
        return false
    }
}

/**
 * Panel pengaturan desktop-only untuk MCP / AI Bridge.
 * Mengikuti pola Neo-Quant Bento Shell tanpa warna hex hardcoded, tanpa emoji, dan tanpa em dash.
 */
export function McpBridgePanel(): React.JSX.Element {
    const { t } = useI18n()
    const [status, setStatus] = useState<McpStatus | null>(null)
    const [auditLogs, setAuditLogs] = useState<McpAuditEntry[]>([])
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [copiedKey, setCopiedKey] = useState<string | null>(null)
    const [showToken, setShowToken] = useState(false)
    const [confirmRotate, setConfirmRotate] = useState(false)
    const [rotateNotice, setRotateNotice] = useState<string | null>(null)

    const [portDraft, setPortDraft] = useState('47850')
    const [portError, setPortError] = useState<string | null>(null)
    const [portSaved, setPortSaved] = useState(false)

    const [manualRelayOpen, setManualRelayOpen] = useState(false)
    const [customRelayDraft, setCustomRelayDraft] = useState('')
    const [customRelayError, setCustomRelayError] = useState<string | null>(null)
    const [customRelaySaved, setCustomRelaySaved] = useState(false)

    const [cfApiToken, setCfApiToken] = useState('')
    const [cfDeploying, setCfDeploying] = useState(false)
    const [cfDeployError, setCfDeployError] = useState<string | null>(null)
    const [cfDeploySuccess, setCfDeploySuccess] = useState<string | null>(null)

    const [guideTab, setGuideTab] = useState<McpGuideTabId>('local')
    const copyTimerRef = useRef<number | null>(null)

    const loadAuditLogs = useCallback(async () => {
        if (!window.api?.getMcpAuditLogs) return
        try {
            const logs = await window.api.getMcpAuditLogs()
            setAuditLogs(logs)
        } catch {
            // Tidak fatal bila log belum tersedia
        }
    }, [])

    const loadInitial = useCallback(async () => {
        if (!window.api?.getMcpStatus) {
            setLoading(false)
            return
        }
        setLoading(true)
        setError(null)
        try {
            const [s, logs] = await Promise.all([
                window.api.getMcpStatus(),
                window.api.getMcpAuditLogs ? window.api.getMcpAuditLogs() : Promise.resolve([])
            ])
            setStatus(s)
            setPortDraft(String(s.port))
            setCustomRelayDraft(s.customRelayUrl ?? '')
            setAuditLogs(logs)
        } catch (err) {
            setError(err instanceof Error ? err.message : t('settings.mcp.loadError'))
        } finally {
            setLoading(false)
        }
    }, [t])

    useEffect(() => {
        void loadInitial()

        const unlistenStatus = window.api?.onMcpStatusChanged?.((next) => {
            setStatus(next)
            setPortDraft(String(next.port))
        })
        const unlistenData = window.api?.onMcpDataChanged?.(() => {
            void loadAuditLogs()
        })

        return () => {
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current)
            }
            if (unlistenStatus) unlistenStatus()
            if (unlistenData) unlistenData()
        }
    }, [loadInitial, loadAuditLogs])

    const applyConfig = useCallback(async (payload: UpdateMcpConfigPayload): Promise<boolean> => {
        if (!window.api?.updateMcpConfig) return false
        setBusy(true)
        setError(null)
        try {
            const res = await window.api.updateMcpConfig(payload)
            if (!res.ok || !res.data) {
                setError(res.error ?? t('settings.mcp.loadError'))
                return false
            }
            setStatus(res.data)
            setPortDraft(String(res.data.port))
            setCustomRelayDraft(res.data.customRelayUrl ?? '')
            return true
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            return false
        } finally {
            setBusy(false)
        }
    }, [t])

    async function handleCopy(key: string, value: string): Promise<void> {
        const ok = await copyTextToClipboard(value)
        if (!ok) {
            setError(t('settings.mcp.action.copyError'))
            return
        }
        setCopiedKey(key)
        if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = window.setTimeout(() => {
            setCopiedKey(null)
        }, 2000)
    }

    async function handleSavePort(): Promise<void> {
        setPortError(null)
        setPortSaved(false)
        const check = validateMcpPort(portDraft)
        if (!check.ok) {
            setPortError(t('settings.mcp.port.invalid'))
            return
        }
        const ok = await applyConfig({ port: check.port })
        if (ok) {
            setPortSaved(true)
            window.setTimeout(() => setPortSaved(false), 2500)
        }
    }

    async function handleSaveCustomRelay(): Promise<void> {
        setCustomRelayError(null)
        setCustomRelaySaved(false)
        const check = validateCustomRelayUrl(customRelayDraft)
        if (!check.ok) {
            setCustomRelayError(t('settings.mcp.customRelay.invalid'))
            return
        }
        const ok = await applyConfig({ customRelayUrl: check.url })
        if (ok) {
            setCustomRelaySaved(true)
            window.setTimeout(() => setCustomRelaySaved(false), 2500)
        }
    }

    async function handleResetCustomRelay(): Promise<void> {
        setCustomRelayError(null)
        setCustomRelaySaved(false)
        const ok = await applyConfig({ customRelayUrl: null })
        if (ok) {
            setCustomRelayDraft('')
            setCustomRelaySaved(true)
            window.setTimeout(() => setCustomRelaySaved(false), 2500)
        }
    }

    function openExternal(url: string): void {
        if (window.api?.openExternalUrl) {
            void window.api.openExternalUrl(url)
        } else {
            window.open(url, '_blank', 'noopener,noreferrer')
        }
    }

    async function handleDeployCloudflareRelay(): Promise<void> {
        const trimmed = cfApiToken.trim()
        if (!trimmed) {
            setCfDeployError(t('settings.mcp.selfHost.tokenRequired'))
            return
        }
        if (!window.api?.deployMcpCloudflareRelay) {
            setCfDeployError(t('settings.mcp.selfHost.unavailable'))
            return
        }
        setCfDeploying(true)
        setCfDeployError(null)
        setCfDeploySuccess(null)
        try {
            const res = await window.api.deployMcpCloudflareRelay(trimmed)
            if (!res.ok || !res.data) {
                setCfDeployError(res.error ?? t('settings.mcp.selfHost.deployFailed'))
                return
            }
            setCfApiToken('')
            setStatus(res.data.status)
            setCustomRelayDraft(res.data.relayUrl)
            setCfDeploySuccess(res.data.relayUrl)
        } catch (err) {
            setCfDeployError(err instanceof Error ? err.message : String(err))
        } finally {
            setCfDeploying(false)
        }
    }

    async function handleRotateToken(): Promise<void> {
        if (!window.api?.rotateMcpToken) return
        setBusy(true)
        setError(null)
        setRotateNotice(null)
        try {
            const res = await window.api.rotateMcpToken()
            if (!res.ok || !res.data) {
                setError(res.error ?? t('settings.mcp.loadError'))
                return
            }
            setStatus(res.data)
            setConfirmRotate(false)
            setRotateNotice(t('settings.mcp.token.rotated'))
            window.setTimeout(() => setRotateNotice(null), 4000)
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setBusy(false)
        }
    }

    async function handleClearLogs(): Promise<void> {
        if (!window.api?.clearMcpAuditLogs) return
        setBusy(true)
        setError(null)
        try {
            const res = await window.api.clearMcpAuditLogs()
            if (!res.ok) {
                setError(res.error ?? t('settings.mcp.loadError'))
                return
            }
            setAuditLogs([])
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setBusy(false)
        }
    }

    const localHttpSnippet = useMemo(
        () =>
            status ? buildLocalHttpConfigSnippet(status.localEndpoint, status.authToken) : '',
        [status]
    )
    const stdioSnippet = useMemo(
        () =>
            status ? buildStdioFallbackSnippet(status.localEndpoint, status.authToken) : '',
        [status]
    )
    const remoteSnippet = useMemo(
        () =>
            status ? buildRemoteConfigSnippet(status.remoteEndpoint, status.authToken) : '',
        [status]
    )

    if (loading) {
        return (
            <Card>
                <div className="p-6 text-xs text-muted-foreground">{t('settings.mcp.loading')}</div>
            </Card>
        )
    }

    if (status && !status.supported) {
        return (
            <Card>
                <div className="p-6 text-xs text-muted-foreground">
                    {t('settings.mcp.unsupported')}
                </div>
            </Card>
        )
    }

    const activeStatus = status
    const localActive = Boolean(activeStatus?.localEnabled && activeStatus?.localRunning)
    const relayState: McpRelayState = activeStatus?.relayState ?? 'disconnected'

    return (
        <div className="flex flex-col gap-4">
            {error && <ErrorNote message={error} />}
            {activeStatus?.lastError && activeStatus.lastError !== error && (
                <ErrorNote message={activeStatus.lastError} />
            )}

            {/* ── KARTU 1: STATUS & KONTROL UTAMA ── */}
            <Card>
                <CardHeader
                    title={t('settings.mcp.statusCard.title')}
                    description={t('settings.mcp.statusCard.desc')}
                    action={
                        <div className="flex flex-wrap items-center justify-end gap-2">
                            <Badge tone={localActive ? 'profit' : 'muted'}>
                                {localActive
                                    ? t('settings.mcp.badge.localActive')
                                    : t('settings.mcp.badge.localInactive')}
                            </Badge>
                            <Badge tone={getRelayBadgeTone(relayState)}>
                                {t(getRelayStatusLabelKey(relayState))}
                            </Badge>
                        </div>
                    }
                />
                <div className="flex flex-col gap-4 p-4">
                    {/* Local MCP Toggle + Port */}
                    <div className="flex flex-col gap-3 rounded-lg bg-background p-3.5 ring-1 ring-border/40">
                        <ToggleSwitch
                            id="mcp-local-toggle"
                            checked={Boolean(activeStatus?.localEnabled)}
                            disabled={busy || !activeStatus}
                            onChange={(next) => void applyConfig({ localEnabled: next })}
                            label={t('settings.mcp.local.toggleLabel')}
                            description={t('settings.mcp.local.toggleDesc')}
                        />

                        <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-end">
                            <Field
                                label={t('settings.mcp.port.label')}
                                htmlFor="mcp-local-port"
                                hint={t('settings.mcp.port.hint')}
                                error={portError ?? undefined}
                                className="sm:w-52"
                            >
                                <TextInput
                                    id="mcp-local-port"
                                    type="number"
                                    inputMode="numeric"
                                    min={1024}
                                    max={65535}
                                    value={portDraft}
                                    disabled={busy || !activeStatus}
                                    onChange={(e) => {
                                        setPortDraft(e.target.value)
                                        setPortError(null)
                                    }}
                                    className="min-h-11 font-mono tabular sm:min-h-9"
                                    numeric
                                />
                            </Field>
                            <div className="flex items-center gap-2">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={busy || !activeStatus}
                                    onClick={() => void handleSavePort()}
                                    className="min-h-11 sm:min-h-9"
                                >
                                    {busy ? t('settings.mcp.saving') : t('settings.mcp.port.save')}
                                </Button>
                                {portSaved && (
                                    <Badge tone="profit">{t('settings.mcp.port.saved')}</Badge>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Remote MCP Toggle + One-Click Cloudflare Deploy + Collapsible Manual URL */}
                    <div className="flex flex-col gap-3 rounded-lg bg-background p-3.5 ring-1 ring-border/40">
                        <ToggleSwitch
                            id="mcp-remote-toggle"
                            checked={Boolean(activeStatus?.remoteEnabled)}
                            disabled={
                                busy ||
                                !activeStatus ||
                                (!activeStatus.effectiveRelayUrl && !activeStatus.remoteEnabled)
                            }
                            onChange={(next) => void applyConfig({ remoteEnabled: next })}
                            label={t('settings.mcp.remote.toggleLabel')}
                            description={t('settings.mcp.remote.toggleDesc')}
                        />

                        {activeStatus?.effectiveRelayUrl ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 py-2">
                                <p className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">
                                    {t('settings.mcp.customRelay.defaultLabel', {
                                        url: activeStatus.effectiveRelayUrl
                                    })}
                                </p>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || !activeStatus.customRelayUrl}
                                    onClick={() => void handleResetCustomRelay()}
                                    className="min-h-11 shrink-0 sm:min-h-8"
                                >
                                    {t('settings.mcp.customRelay.reset')}
                                </Button>
                            </div>
                        ) : (
                            <p className="rounded-lg bg-muted/55 px-3 py-2 text-[11px] text-muted-foreground">
                                {t('settings.mcp.customRelay.requiredHint')}
                            </p>
                        )}

                        {/* Pasang Relay Otomatis ke Cloudflare (Tanpa Terminal) */}
                        <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3.5 ring-1 ring-border/40">
                            <div className="flex flex-col gap-1">
                                <p className="text-xs font-semibold text-foreground">
                                    {t('settings.mcp.selfHost.title')}
                                </p>
                                <p className="text-[11px] leading-relaxed text-muted-foreground">
                                    {t('settings.mcp.selfHost.desc')}
                                </p>
                            </div>

                            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[11px] text-muted-foreground">
                                <li>{t('settings.mcp.selfHost.step1')}</li>
                                <li>{t('settings.mcp.selfHost.step2')}</li>
                                <li>{t('settings.mcp.selfHost.step3')}</li>
                            </ol>

                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openExternal(CLOUDFLARE_SIGNUP_URL)}
                                    className="min-h-11 sm:min-h-9"
                                >
                                    {t('settings.mcp.selfHost.openSignup')}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openExternal(CLOUDFLARE_API_TOKEN_URL)}
                                    className="min-h-11 sm:min-h-9"
                                >
                                    {t('settings.mcp.selfHost.openApiToken')}
                                </Button>
                            </div>

                            <div className="flex flex-col gap-2 border-t border-border/40 pt-3 sm:flex-row sm:items-end">
                                <Field
                                    label={t('settings.mcp.selfHost.tokenLabel')}
                                    htmlFor="mcp-cf-api-token"
                                    hint={t('settings.mcp.selfHost.tokenHint')}
                                    error={cfDeployError ?? undefined}
                                    className="flex-1"
                                >
                                    <TextInput
                                        id="mcp-cf-api-token"
                                        type="password"
                                        autoComplete="off"
                                        value={cfApiToken}
                                        disabled={cfDeploying || !activeStatus}
                                        placeholder={t('settings.mcp.selfHost.tokenPlaceholder')}
                                        onChange={(e) => {
                                            setCfApiToken(e.target.value)
                                            setCfDeployError(null)
                                        }}
                                        className="min-h-11 font-mono text-xs sm:min-h-9"
                                    />
                                </Field>
                                <Button
                                    type="button"
                                    disabled={cfDeploying || !activeStatus || !cfApiToken.trim()}
                                    onClick={() => void handleDeployCloudflareRelay()}
                                    className="min-h-11 shrink-0 sm:min-h-9"
                                >
                                    {cfDeploying
                                        ? t('settings.mcp.selfHost.deploying')
                                        : t('settings.mcp.selfHost.deployButton')}
                                </Button>
                            </div>

                            {cfDeploySuccess && (
                                <div className="rounded-lg bg-profit/10 px-3 py-2 text-[11px] text-profit">
                                    {t('settings.mcp.selfHost.deploySuccess', {
                                        url: cfDeploySuccess
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Collapsible URL Relay Manual (Lanjutan) */}
                        <div className="border-t border-border/40 pt-2.5">
                            <button
                                type="button"
                                aria-expanded={manualRelayOpen}
                                aria-controls="mcp-custom-relay-panel"
                                onClick={() => setManualRelayOpen((prev) => !prev)}
                                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 text-left text-xs font-semibold text-foreground transition-colors hover:bg-muted sm:min-h-9"
                            >
                                <span>{t('settings.mcp.customRelay.manualToggle')}</span>
                                <span aria-hidden="true" className="text-muted-foreground">
                                    {manualRelayOpen ? '-' : '+'}
                                </span>
                            </button>

                            {manualRelayOpen && (
                                <div
                                    id="mcp-custom-relay-panel"
                                    className="mt-3 flex flex-col gap-3 rounded-lg bg-muted/35 p-3"
                                >
                                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                                        {t('settings.mcp.customRelay.desc')}
                                    </p>
                                    <Field
                                        label={t('settings.mcp.customRelay.label')}
                                        htmlFor="mcp-custom-relay-url"
                                        error={customRelayError ?? undefined}
                                    >
                                        <TextInput
                                            id="mcp-custom-relay-url"
                                            type="url"
                                            value={customRelayDraft}
                                            disabled={busy || !activeStatus}
                                            placeholder={t('settings.mcp.customRelay.placeholder')}
                                            onChange={(e) => {
                                                setCustomRelayDraft(e.target.value)
                                                setCustomRelayError(null)
                                            }}
                                            className="min-h-11 font-mono text-xs sm:min-h-9"
                                        />
                                    </Field>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            disabled={busy || !activeStatus}
                                            onClick={() => void handleSaveCustomRelay()}
                                            className="min-h-11 sm:min-h-9"
                                        >
                                            {t('settings.mcp.customRelay.save')}
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={
                                                busy ||
                                                !activeStatus ||
                                                !activeStatus.customRelayUrl
                                            }
                                            onClick={() => void handleResetCustomRelay()}
                                            className="min-h-11 sm:min-h-9"
                                        >
                                            {t('settings.mcp.customRelay.reset')}
                                        </Button>
                                        {customRelaySaved && (
                                            <Badge tone="profit">
                                                {t('settings.mcp.customRelay.saved')}
                                            </Badge>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </Card>

            {/* ── KARTU 2: PRIVASI & IZIN AKSES ── */}
            <Card>
                <CardHeader
                    title={t('settings.mcp.privacyCard.title')}
                    description={t('settings.mcp.privacyCard.desc')}
                />
                <div className="flex flex-col gap-3 p-4">
                    <ToggleSwitch
                        id="mcp-mask-usd-toggle"
                        checked={activeStatus?.maskUsd ?? true}
                        disabled={busy || !activeStatus}
                        onChange={(next) => void applyConfig({ maskUsd: next })}
                        label={t('settings.mcp.maskUsd.toggleLabel')}
                        description={t('settings.mcp.maskUsd.toggleDesc')}
                    />

                    <ToggleSwitch
                        id="mcp-allow-write-toggle"
                        checked={activeStatus?.allowWrite ?? false}
                        disabled={busy || !activeStatus}
                        onChange={(next) => void applyConfig({ allowWrite: next })}
                        label={t('settings.mcp.allowWrite.toggleLabel')}
                        description={t('settings.mcp.allowWrite.toggleDesc')}
                    />

                    {/* Banner keamanan editorial permanen */}
                    <div className="rounded-lg bg-muted/65 px-3.5 py-3 text-[11px] leading-relaxed ring-1 ring-border/50">
                        <p className="font-semibold text-foreground">
                            {t('settings.mcp.securityBanner.title')}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                            {t('settings.mcp.securityBanner.body')}
                        </p>
                    </div>
                </div>
            </Card>

            {/* ── KARTU 3: KREDENSIAL KONEKSI & PANDUAN INTERAKTIF ── */}
            <Card>
                <CardHeader
                    title={t('settings.mcp.credentialsCard.title')}
                    description={t('settings.mcp.credentialsCard.desc')}
                />
                <div className="flex flex-col gap-4 p-4">
                    {/* Endpoint Lokal */}
                    <div className="flex flex-col gap-1.5">
                        <label
                            htmlFor="mcp-local-endpoint"
                            className="text-xs font-medium text-muted-foreground"
                        >
                            {t('settings.mcp.endpoint.localLabel')}
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <TextInput
                                id="mcp-local-endpoint"
                                readOnly
                                value={activeStatus?.localEndpoint ?? ''}
                                className="min-h-11 font-mono text-xs sm:min-h-9"
                            />
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={!activeStatus?.localEndpoint}
                                onClick={() =>
                                    activeStatus &&
                                    void handleCopy('localEndpoint', activeStatus.localEndpoint)
                                }
                                className="min-h-11 shrink-0 sm:min-h-9"
                            >
                                {copiedKey === 'localEndpoint'
                                    ? t('settings.mcp.action.copied')
                                    : t('settings.mcp.action.copy')}
                            </Button>
                        </div>
                    </div>

                    {/* Endpoint Remote */}
                    <div className="flex flex-col gap-1.5">
                        <label
                            htmlFor="mcp-remote-endpoint"
                            className="text-xs font-medium text-muted-foreground"
                        >
                            {t('settings.mcp.endpoint.remoteLabel')}
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <TextInput
                                id="mcp-remote-endpoint"
                                readOnly
                                value={activeStatus?.remoteEndpoint ?? ''}
                                placeholder={t('settings.mcp.endpoint.remoteEmpty')}
                                className="min-h-11 font-mono text-xs sm:min-h-9"
                            />
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={!activeStatus?.remoteEndpoint}
                                onClick={() =>
                                    activeStatus &&
                                    void handleCopy('remoteEndpoint', activeStatus.remoteEndpoint)
                                }
                                className="min-h-11 shrink-0 sm:min-h-9"
                            >
                                {copiedKey === 'remoteEndpoint'
                                    ? t('settings.mcp.action.copied')
                                    : t('settings.mcp.action.copy')}
                            </Button>
                        </div>
                    </div>

                    {/* Bearer Token */}
                    <div className="flex flex-col gap-2">
                        <label
                            htmlFor="mcp-bearer-token"
                            className="text-xs font-medium text-muted-foreground"
                        >
                            {t('settings.mcp.token.label')}
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                            <TextInput
                                id="mcp-bearer-token"
                                readOnly
                                value={
                                    activeStatus
                                        ? showToken
                                            ? activeStatus.authToken
                                            : maskBearerToken(activeStatus.authToken)
                                        : ''
                                }
                                className="min-h-11 font-mono text-xs sm:min-h-9"
                            />
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={!activeStatus}
                                    onClick={() => setShowToken((prev) => !prev)}
                                    className="min-h-11 sm:min-h-9"
                                >
                                    {showToken
                                        ? t('settings.mcp.token.hide')
                                        : t('settings.mcp.token.show')}
                                </Button>
                                <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={!activeStatus?.authToken}
                                    onClick={() =>
                                        activeStatus &&
                                        void handleCopy('authToken', activeStatus.authToken)
                                    }
                                    className="min-h-11 sm:min-h-9"
                                >
                                    {copiedKey === 'authToken'
                                        ? t('settings.mcp.action.copied')
                                        : t('settings.mcp.action.copy')}
                                </Button>
                                {!confirmRotate ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={busy || !activeStatus}
                                        onClick={() => setConfirmRotate(true)}
                                        className="min-h-11 sm:min-h-9"
                                    >
                                        {t('settings.mcp.token.rotate')}
                                    </Button>
                                ) : (
                                    <>
                                        <Button
                                            type="button"
                                            variant="danger"
                                            disabled={busy || !activeStatus}
                                            onClick={() => void handleRotateToken()}
                                            className="min-h-11 sm:min-h-9"
                                        >
                                            {t('settings.mcp.token.rotateConfirm')}
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            disabled={busy}
                                            onClick={() => setConfirmRotate(false)}
                                            className="min-h-11 sm:min-h-9"
                                        >
                                            {t('settings.mcp.token.cancel')}
                                        </Button>
                                    </>
                                )}
                            </div>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                            {t('settings.mcp.token.hint')}
                        </p>
                        {confirmRotate && (
                            <div className="rounded-lg border border-loss/40 bg-loss/10 px-3 py-2 text-[11px] text-loss">
                                {t('settings.mcp.token.rotateWarning')}
                            </div>
                        )}
                        {rotateNotice && (
                            <div>
                                <Badge tone="profit">{rotateNotice}</Badge>
                            </div>
                        )}
                    </div>

                    {/* Tabbed Interactive Guide (3 Tab, Keyboard Accessible) */}
                    <div className="flex flex-col gap-3 border-t border-border/40 pt-4">
                        <div
                            role="tablist"
                            aria-label={t('settings.mcp.guide.tablistLabel')}
                            className="flex items-center gap-2 overflow-x-auto pb-0.5"
                        >
                            {MCP_GUIDE_TABS.map((tabId) => {
                                const isActive = guideTab === tabId
                                const labelKey: TranslationKey =
                                    tabId === 'local'
                                        ? 'settings.mcp.guide.tabLocal'
                                        : tabId === 'remote'
                                          ? 'settings.mcp.guide.tabRemote'
                                          : 'settings.mcp.guide.tabCapabilities'
                                return (
                                    <button
                                        key={tabId}
                                        id={`mcp-guide-tab-${tabId}`}
                                        type="button"
                                        role="tab"
                                        aria-selected={isActive}
                                        aria-controls={`mcp-guide-panel-${tabId}`}
                                        tabIndex={isActive ? 0 : -1}
                                        onClick={() => setGuideTab(tabId)}
                                        onKeyDown={(e) => {
                                            const next = getNextGuideTabId(tabId, e.key)
                                            if (next) {
                                                e.preventDefault()
                                                setGuideTab(next)
                                                document
                                                    .getElementById(`mcp-guide-tab-${next}`)
                                                    ?.focus()
                                            }
                                        }}
                                        className={cn(
                                            'min-h-11 shrink-0 rounded-lg px-3.5 text-xs font-semibold transition-colors sm:min-h-9',
                                            isActive
                                                ? 'bg-primary text-primary-foreground'
                                                : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                        )}
                                    >
                                        {t(labelKey)}
                                    </button>
                                )
                            })}
                        </div>

                        <div
                            id={`mcp-guide-panel-${guideTab}`}
                            role="tabpanel"
                            aria-labelledby={`mcp-guide-tab-${guideTab}`}
                            className="flex flex-col gap-3 rounded-lg bg-background p-3.5 ring-1 ring-border/40"
                        >
                            {guideTab === 'local' && activeStatus && (
                                <>
                                    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-xs text-muted-foreground">
                                        <li>
                                            {t('settings.mcp.guide.local.step1', {
                                                port: activeStatus.port
                                            })}
                                        </li>
                                        <li>{t('settings.mcp.guide.local.step2')}</li>
                                        <li>{t('settings.mcp.guide.local.step3')}</li>
                                    </ol>

                                    <SnippetBlock
                                        title={t('settings.mcp.guide.local.httpTitle')}
                                        code={localHttpSnippet}
                                        copied={copiedKey === 'localHttpSnippet'}
                                        copyLabel={t('settings.mcp.action.copy')}
                                        copiedLabel={t('settings.mcp.action.copied')}
                                        onCopy={() =>
                                            void handleCopy('localHttpSnippet', localHttpSnippet)
                                        }
                                    />

                                    <SnippetBlock
                                        title={t('settings.mcp.guide.local.stdioTitle')}
                                        code={stdioSnippet}
                                        copied={copiedKey === 'stdioSnippet'}
                                        copyLabel={t('settings.mcp.action.copy')}
                                        copiedLabel={t('settings.mcp.action.copied')}
                                        onCopy={() => void handleCopy('stdioSnippet', stdioSnippet)}
                                    />
                                </>
                            )}

                            {guideTab === 'remote' && activeStatus && (
                                <>
                                    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-xs text-muted-foreground">
                                        <li>{t('settings.mcp.guide.remote.step1')}</li>
                                        <li>{t('settings.mcp.guide.remote.step2')}</li>
                                        <li>{t('settings.mcp.guide.remote.step3')}</li>
                                    </ol>

                                    {activeStatus.remoteEndpoint ? (
                                        <SnippetBlock
                                            title={t('settings.mcp.guide.remote.snippetTitle')}
                                            code={remoteSnippet}
                                            copied={copiedKey === 'remoteSnippet'}
                                            copyLabel={t('settings.mcp.action.copy')}
                                            copiedLabel={t('settings.mcp.action.copied')}
                                            onCopy={() =>
                                                void handleCopy('remoteSnippet', remoteSnippet)
                                            }
                                        />
                                    ) : (
                                        <p className="rounded-lg bg-muted/45 px-3 py-2 text-[11px] text-muted-foreground">
                                            {t('settings.mcp.endpoint.remoteEmpty')}
                                        </p>
                                    )}

                                    <p className="rounded-lg bg-muted/55 px-3 py-2 text-[11px] text-muted-foreground">
                                        {t('settings.mcp.guide.remote.offlineNote')}
                                    </p>
                                </>
                            )}

                            {guideTab === 'capabilities' && activeStatus && (
                                <div className="flex flex-col gap-4">
                                    <div>
                                        <h3 className="mb-2 text-xs font-semibold text-foreground">
                                            {t('settings.mcp.guide.caps.readTitle')}
                                        </h3>
                                        <ul className="flex flex-col gap-1.5">
                                            {MCP_READ_TOOLS.map((toolName) => (
                                                <li
                                                    key={toolName}
                                                    className="flex flex-col gap-0.5 rounded-lg bg-muted/40 px-3 py-2 sm:flex-row sm:items-baseline sm:gap-3"
                                                >
                                                    <code className="shrink-0 font-mono text-[11px] font-semibold text-foreground">
                                                        {toolName}
                                                    </code>
                                                    <span className="text-[11px] text-muted-foreground">
                                                        {t(
                                                            `settings.mcp.tool.${toolName}` as TranslationKey
                                                        )}
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    <div>
                                        <div className="mb-2 flex flex-wrap items-center gap-2">
                                            <h3 className="text-xs font-semibold text-foreground">
                                                {t('settings.mcp.guide.caps.writeTitle')}
                                            </h3>
                                            <Badge
                                                tone={activeStatus.allowWrite ? 'profit' : 'muted'}
                                            >
                                                {activeStatus.allowWrite
                                                    ? t('settings.mcp.guide.caps.writeOpen')
                                                    : t('settings.mcp.guide.caps.writeLocked')}
                                            </Badge>
                                        </div>
                                        <ul className="flex flex-col gap-1.5">
                                            {MCP_WRITE_TOOLS.map((toolName) => (
                                                <li
                                                    key={toolName}
                                                    className="flex flex-col gap-0.5 rounded-lg bg-muted/40 px-3 py-2 sm:flex-row sm:items-baseline sm:gap-3"
                                                >
                                                    <code className="shrink-0 font-mono text-[11px] font-semibold text-foreground">
                                                        {toolName}
                                                    </code>
                                                    <span className="text-[11px] text-muted-foreground">
                                                        {t(
                                                            `settings.mcp.tool.${toolName}` as TranslationKey
                                                        )}
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    <div className="rounded-lg bg-muted/65 px-3.5 py-2.5 text-[11px] leading-relaxed ring-1 ring-border/45">
                                        <p className="font-semibold text-foreground">
                                            {t('settings.mcp.guide.caps.limitsTitle')}
                                        </p>
                                        <p className="mt-0.5 text-muted-foreground">
                                            {t('settings.mcp.guide.caps.limitsBody')}
                                        </p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </Card>

            {/* ── KARTU 4: AUDIT LOG LIVE ── */}
            <Card>
                <CardHeader
                    title={t('settings.mcp.auditCard.title')}
                    description={t('settings.mcp.auditCard.desc')}
                    action={
                        <div className="flex items-center gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => void loadAuditLogs()}
                                className="min-h-11 sm:min-h-8"
                            >
                                {t('settings.mcp.audit.refresh')}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy || auditLogs.length === 0}
                                onClick={() => void handleClearLogs()}
                                className="min-h-11 sm:min-h-8"
                            >
                                {t('settings.mcp.audit.clear')}
                            </Button>
                        </div>
                    }
                />
                <div className="p-4">
                    {auditLogs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg bg-muted/35 px-4 py-10 text-center">
                            <p className="text-xs font-semibold text-foreground">
                                {t('settings.mcp.audit.emptyTitle')}
                            </p>
                            <p className="max-w-md text-[11px] text-muted-foreground">
                                {t('settings.mcp.audit.emptyDesc')}
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-lg ring-1 ring-border/40">
                            <table className="w-full border-collapse text-xs">
                                <thead className="border-b border-border/50 bg-muted/50 text-left text-[11px] font-semibold text-muted-foreground">
                                    <tr>
                                        <th className="whitespace-nowrap px-3 py-2">
                                            {t('settings.mcp.audit.colTime')}
                                        </th>
                                        <th className="whitespace-nowrap px-3 py-2">
                                            {t('settings.mcp.audit.colSource')}
                                        </th>
                                        <th className="whitespace-nowrap px-3 py-2">
                                            {t('settings.mcp.audit.colTool')}
                                        </th>
                                        <th className="whitespace-nowrap px-3 py-2">
                                            {t('settings.mcp.audit.colStatus')}
                                        </th>
                                        <th className="whitespace-nowrap px-3 py-2 text-right">
                                            {t('settings.mcp.audit.colDuration')}
                                        </th>
                                        <th className="px-3 py-2">
                                            {t('settings.mcp.audit.colSummary')}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {auditLogs.map((entry, index) => (
                                        <tr
                                            key={`${entry.timestampMs}-${entry.toolName}-${index}`}
                                            className="border-b border-border/40 last:border-b-0"
                                        >
                                            <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] tabular text-muted-foreground">
                                                {formatAuditTime(entry.timestampMs)}
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2">
                                                <Badge tone="muted">
                                                    {entry.source === 'relay'
                                                        ? t('settings.mcp.audit.sourceRelay')
                                                        : t('settings.mcp.audit.sourceLocal')}
                                                </Badge>
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-foreground">
                                                {entry.toolName}
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2">
                                                <Badge tone={getAuditStatusBadgeTone(entry.status)}>
                                                    {entry.status === 'ok'
                                                        ? t('settings.mcp.audit.statusOk')
                                                        : entry.status === 'denied'
                                                          ? t('settings.mcp.audit.statusDenied')
                                                          : t('settings.mcp.audit.statusError')}
                                                </Badge>
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] tabular text-muted-foreground">
                                                {entry.durationMs} ms
                                            </td>
                                            <td className="max-w-xs truncate px-3 py-2 text-[11px] text-muted-foreground">
                                                {entry.summary}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </Card>
        </div>
    )
}

function SnippetBlock({
    title,
    code,
    copied,
    copyLabel,
    copiedLabel,
    onCopy
}: {
    title: string
    code: string
    copied: boolean
    copyLabel: string
    copiedLabel: string
    onCopy: () => void
}): React.JSX.Element {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-foreground">{title}</p>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onCopy}
                    className="min-h-11 sm:min-h-8"
                >
                    {copied ? copiedLabel : copyLabel}
                </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-foreground ring-1 ring-border/40">
                <code>{code}</code>
            </pre>
        </div>
    )
}
