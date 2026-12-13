import { useEffect, useState } from 'react'
import type { AiConfigStatus } from '@shared/ipc-contract'
import { useI18n } from '../lib/i18n'
import { cn } from '../lib/utils'
import { Badge, Button, Card, CardHeader, ErrorNote, Field, TextInput } from './ui'

/**
 * Panel konfigurasi AI Insights (fitur 6).
 *
 * API key disimpan terenkripsi oleh OS/backend. Perubahan Model atau Base URL
 * dapat disimpan tanpa mengetik ulang API key bila sudah terkonfigurasi, serta
 * dilengkapi preset provider OpenAI-compatible dan tombol Tes Koneksi langsung.
 */

interface AiProviderPreset {
    id: string
    label: string
    baseUrl: string
    model: string
}

const AI_PROVIDER_PRESETS: ReadonlyArray<AiProviderPreset> = [
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
    { id: 'gemini', label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
    { id: 'ollama', label: 'Ollama Lokal', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' }
]

interface AiConfigPanelProps {
    onSaved: () => void
}

export function AiConfigPanel({ onSaved }: AiConfigPanelProps): React.JSX.Element {
    const { t } = useI18n()
    const [status, setStatus] = useState<AiConfigStatus | null>(null)
    const [apiKey, setApiKey] = useState('')
    const [model, setModel] = useState('')
    const [baseUrl, setBaseUrl] = useState('')
    const [saving, setSaving] = useState(false)
    const [testing, setTesting] = useState(false)
    const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [saved, setSaved] = useState(false)

    useEffect(() => {
        void loadStatus()
    }, [])

    async function loadStatus(): Promise<void> {
        try {
            const s = await window.api.getAiConfig()
            setStatus(s)
            setModel(s.model ?? '')
            setBaseUrl(s.baseUrl ?? '')
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        }
    }

    async function handleSave(): Promise<void> {
        setSaving(true)
        setError(null)
        setTestResult(null)
        try {
            const result = await window.api.saveAiConfig({
                apiKey,
                model: model.trim() || 'gpt-4o',
                baseUrl: baseUrl.trim() || undefined
            })
            if (!result.ok) {
                setError(result.error ?? 'Gagal menyimpan konfigurasi AI.')
                return
            }
            setSaved(true)
            setTimeout(() => setSaved(false), 2500)
            setApiKey('')
            await loadStatus()
            onSaved()
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setSaving(false)
        }
    }

    async function handleTestConnection(): Promise<void> {
        setTesting(true)
        setError(null)
        setTestResult(null)
        try {
            const res = await window.api.testAiConnection({
                apiKey,
                model: model.trim() || 'gpt-4o',
                baseUrl: baseUrl.trim() || undefined
            })
            if (!res.ok || !res.data) {
                setTestResult({
                    ok: false,
                    message: res.error ?? t('ai.config.testFailed')
                })
                return
            }
            setTestResult({
                ok: res.data.ok,
                message: res.data.message
            })
        } catch (err) {
            setTestResult({
                ok: false,
                message: err instanceof Error ? err.message : String(err)
            })
        } finally {
            setTesting(false)
        }
    }

    async function handleDelete(): Promise<void> {
        setSaving(true)
        setError(null)
        setTestResult(null)
        try {
            const result = await window.api.deleteAiConfig()
            if (!result.ok) {
                setError(result.error ?? 'Gagal menghapus konfigurasi AI.')
                return
            }
            setApiKey('')
            await loadStatus()
            onSaved()
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setSaving(false)
        }
    }

    const isConfigured = status?.configured ?? false
    const canSave = !saving && (apiKey.trim() !== '' || isConfigured)
    const canTest = !testing && !saving && (apiKey.trim() !== '' || isConfigured)

    return (
        <Card>
            <CardHeader
                title={t('ai.config.title')}
                description={t('ai.config.desc')}
            />
            <div className="flex flex-col gap-3.5 p-4">
                {error && <ErrorNote message={error} />}

                {isConfigured && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge tone="profit">{t('ai.config.connected')}</Badge>
                        <span className="text-muted-foreground">
                            Key: {status?.keyHint} · Model: {status?.model}
                        </span>
                    </div>
                )}

                {/* Preset Cepat Provider OpenAI-compatible */}
                <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                        {t('ai.config.presetsLabel')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                        {AI_PROVIDER_PRESETS.map((preset) => {
                            const active = baseUrl.trim() === preset.baseUrl
                            return (
                                <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => {
                                        setBaseUrl(preset.baseUrl)
                                        setModel(preset.model)
                                        setTestResult(null)
                                    }}
                                    className={cn(
                                        'min-h-9 sm:min-h-0 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors border',
                                        active
                                            ? 'border-primary bg-primary/15 text-foreground font-semibold'
                                            : 'border-border/60 bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                >
                                    {preset.label}
                                </button>
                            )
                        })}
                    </div>
                </div>

                <Field
                    label="API Key"
                    hint={
                        isConfigured
                            ? t('ai.config.keyHintConfigured', { hint: status?.keyHint ?? '••••' })
                            : t('ai.config.keyHintEmpty')
                    }
                >
                    <TextInput
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder={isConfigured ? t('ai.config.keyPlaceholderKeep') : 'sk-...'}
                    />
                </Field>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Model" hint="mis. gpt-4o-mini, deepseek-chat">
                        <TextInput
                            value={model}
                            onChange={(e) => setModel(e.target.value)}
                            placeholder="gpt-4o-mini"
                        />
                    </Field>
                    <Field label="Base URL (opsional)" hint="Provider OpenAI-compatible">
                        <TextInput
                            value={baseUrl}
                            onChange={(e) => setBaseUrl(e.target.value)}
                            placeholder="https://api.openai.com/v1"
                        />
                    </Field>
                </div>

                {testResult && (
                    <div
                        className={cn(
                            'rounded-lg border px-3 py-2 text-xs',
                            testResult.ok
                                ? 'border-profit/40 bg-profit/10 text-profit'
                                : 'border-loss/40 bg-loss/10 text-loss'
                        )}
                    >
                        {testResult.message}
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                    <Button
                        variant="primary"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => void handleSave()}
                        disabled={!canSave}
                    >
                        {saving ? t('ai.config.saving') : t('ai.config.save')}
                    </Button>
                    <Button
                        variant="outline"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => void handleTestConnection()}
                        disabled={!canTest}
                    >
                        {testing ? t('ai.config.testing') : t('ai.config.test')}
                    </Button>
                    {isConfigured && (
                        <Button
                            variant="ghost"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void handleDelete()}
                            disabled={saving || testing}
                        >
                            {t('ai.config.delete')}
                        </Button>
                    )}
                    {saved && <Badge tone="profit">{t('ai.config.saved')}</Badge>}
                </div>

                <p className="text-[11px] text-muted-foreground">
                    {t('ai.config.privacyNote')}
                </p>
            </div>
        </Card>
    )
}
