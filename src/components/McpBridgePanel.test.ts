import { describe, expect, it } from 'vitest'
import { _getDictionaryForTesting, type Locale } from '../lib/i18n'
import {
    MCP_READ_TOOLS,
    MCP_WRITE_TOOLS,
    buildLocalHttpConfigSnippet,
    buildRemoteConfigSnippet,
    buildStdioFallbackSnippet,
    getAuditStatusBadgeTone,
    getNextGuideTabId,
    getRelayBadgeTone,
    maskBearerToken,
    validateCustomRelayUrl,
    validateMcpPort
} from './McpBridgePanel'

const EM_DASH = '\u2014'

describe('McpBridgePanel helpers & snippets', () => {
    it('memvalidasi rentang port MCP lokal (1024..65535)', () => {
        expect(validateMcpPort('47850')).toEqual({ ok: true, port: 47850 })
        expect(validateMcpPort(' 1024 ')).toEqual({ ok: true, port: 1024 })
        expect(validateMcpPort('65535')).toEqual({ ok: true, port: 65535 })

        expect(validateMcpPort('80')).toEqual({ ok: false, reason: 'range' })
        expect(validateMcpPort('1023')).toEqual({ ok: false, reason: 'range' })
        expect(validateMcpPort('65536')).toEqual({ ok: false, reason: 'range' })
        expect(validateMcpPort('abc')).toEqual({ ok: false, reason: 'invalid' })
        expect(validateMcpPort('47850.5')).toEqual({ ok: false, reason: 'invalid' })
        expect(validateMcpPort('')).toEqual({ ok: false, reason: 'invalid' })
    })

    it('memvalidasi Custom Relay URL dan menghapus trailing slash', () => {
        expect(validateCustomRelayUrl('')).toEqual({ ok: true, url: null })
        expect(validateCustomRelayUrl('   ')).toEqual({ ok: true, url: null })
        expect(validateCustomRelayUrl('https://relay.contoh.dev///')).toEqual({
            ok: true,
            url: 'https://relay.contoh.dev'
        })
        expect(validateCustomRelayUrl('https://mcp-relay.example.com')).toEqual({
            ok: true,
            url: 'https://mcp-relay.example.com'
        })
        expect(validateCustomRelayUrl('http://127.0.0.1:8787/')).toEqual({
            ok: true,
            url: 'http://127.0.0.1:8787'
        })
        expect(validateCustomRelayUrl('http://localhost:8787')).toEqual({
            ok: true,
            url: 'http://localhost:8787'
        })
        expect(validateCustomRelayUrl('http://[::1]:8787')).toEqual({
            ok: true,
            url: 'http://[::1]:8787'
        })
        expect(validateCustomRelayUrl('http://localhost.evil.com')).toEqual({ ok: false })
        expect(validateCustomRelayUrl('http://127.0.0.1.evil.com')).toEqual({ ok: false })
        expect(validateCustomRelayUrl('http://example.com')).toEqual({ ok: false })
        expect(validateCustomRelayUrl('http://evil.example')).toEqual({ ok: false })
        expect(validateCustomRelayUrl('http://localhost@evil.com')).toEqual({ ok: false })
        expect(validateCustomRelayUrl('ftp://relay.contoh.dev')).toEqual({ ok: false })
    })

    it('menghasilkan snippet JSON Streamable HTTP lokal, stdio fallback, dan remote yang valid', () => {
        const localEndpoint = 'http://127.0.0.1:48123/mcp'
        const remoteEndpoint = 'https://nitirekso-mcp-relay.user-anda.workers.dev/r/relay-abc/mcp'
        const token = 'tok_secret_123456'

        const localParsed = JSON.parse(buildLocalHttpConfigSnippet(localEndpoint, token))
        expect(localParsed).toEqual({
            mcpServers: {
                nitirekso: {
                    type: 'streamable-http',
                    url: localEndpoint,
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            }
        })

        const stdioParsed = JSON.parse(buildStdioFallbackSnippet(localEndpoint, token))
        expect(stdioParsed).toEqual({
            mcpServers: {
                nitirekso: {
                    command: 'npx',
                    args: ['-y', 'mcp-remote', localEndpoint, '--header', `Authorization: Bearer ${token}`]
                }
            }
        })

        const remoteParsed = JSON.parse(buildRemoteConfigSnippet(remoteEndpoint, token))
        expect(remoteParsed).toEqual({
            mcpServers: {
                nitirekso: {
                    type: 'streamable-http',
                    url: remoteEndpoint,
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            }
        })
    })

    it('mengelola navigasi keyboard tablist panduan secara siklikal dan Home/End', () => {
        expect(getNextGuideTabId('local', 'ArrowRight')).toBe('remote')
        expect(getNextGuideTabId('remote', 'ArrowRight')).toBe('capabilities')
        expect(getNextGuideTabId('capabilities', 'ArrowRight')).toBe('local')

        expect(getNextGuideTabId('local', 'ArrowLeft')).toBe('capabilities')
        expect(getNextGuideTabId('capabilities', 'ArrowLeft')).toBe('remote')
        expect(getNextGuideTabId('remote', 'ArrowLeft')).toBe('local')

        expect(getNextGuideTabId('capabilities', 'Home')).toBe('local')
        expect(getNextGuideTabId('local', 'End')).toBe('capabilities')
        expect(getNextGuideTabId('local', 'Enter')).toBeNull()
    })

    it('memetakan tone badge status relay/audit dan menyensor Bearer token', () => {
        expect(getRelayBadgeTone('connected')).toBe('profit')
        expect(getRelayBadgeTone('connecting')).toBe('warning')
        expect(getRelayBadgeTone('reconnecting')).toBe('warning')
        expect(getRelayBadgeTone('error')).toBe('loss')
        expect(getRelayBadgeTone('disconnected')).toBe('muted')

        expect(getAuditStatusBadgeTone('ok')).toBe('profit')
        expect(getAuditStatusBadgeTone('denied')).toBe('warning')
        expect(getAuditStatusBadgeTone('error')).toBe('loss')

        expect(maskBearerToken('')).toBe('')
        expect(maskBearerToken('short')).toBe('•••••')
        const full = 'abcdef1234567890fedcba'
        const masked = maskBearerToken(full)
        expect(masked.startsWith('abcdef')).toBe(true)
        expect(masked.endsWith('fedcba')).toBe(true)
        expect(masked).not.toContain('1234567890')
    })

    it('menjaga daftar tepat 7 tool baca dan 3 tool tulis sesuai backend Rust', () => {
        expect(MCP_READ_TOOLS).toEqual([
            'list_trades',
            'get_trade',
            'get_trade_meta',
            'get_performance_summary',
            'get_balances',
            'list_review_documents',
            'get_review_document'
        ])
        expect(MCP_WRITE_TOOLS).toEqual([
            'update_trade_journal',
            'create_review_document',
            'update_review_document'
        ])
    })
})

describe('MCP i18n parity & hygiene (jv, id, en)', () => {
    it('memiliki paritas penuh key settings.mcp.* dan settings.tab.mcp di semua locale tanpa em dash', () => {
        const dict = _getDictionaryForTesting()
        const locales: Locale[] = ['jv', 'id', 'en']
        const mcpKeysByLocale = new Map<Locale, string[]>()

        for (const loc of locales) {
            const table = dict[loc] as Record<string, string>
            const keys = Object.keys(table)
                .filter((k) => k === 'settings.tab.mcp' || k.startsWith('settings.mcp.'))
                .sort()
            mcpKeysByLocale.set(loc, keys)

            for (const key of keys) {
                const value = table[key] ?? ''
                expect(value.trim().length, `${loc}.${key} tidak boleh kosong`).toBeGreaterThan(0)
                expect(value.includes(EM_DASH), `${loc}.${key} mengandung em dash U+2014`).toBe(false)
            }

            // Pastikan semua 10 nama tool memiliki deskripsi terlokalisasi
            for (const toolName of [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS]) {
                const toolKey = `settings.mcp.tool.${toolName}`
                expect(table[toolKey], `${loc}.${toolKey} wajib ada`).toBeTruthy()
            }
        }

        const jvKeys = mcpKeysByLocale.get('jv')!
        expect(jvKeys.length).toBeGreaterThan(50)
        expect(mcpKeysByLocale.get('id')).toEqual(jvKeys)
        expect(mcpKeysByLocale.get('en')).toEqual(jvKeys)
    })
})
