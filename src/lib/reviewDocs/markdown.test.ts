import { describe, expect, it } from 'vitest'
import {
    extractMediaHashesFromMarkdown,
    markdownToTipTapHtml,
    tipTapHtmlToMarkdown
} from './markdown'

describe('reviewDocs.markdown', () => {
    it('melakukan roundtrip heading, bold, italic, underline, list, checklist, quote, dan gambar Sync Vault', () => {
        const sha = 'a'.repeat(64)
        const sourceMd = [
            '# Evaluasi Pekan 50',
            'Eksekusi **sangat rapi** dan *tenang* serta <u>konsisten</u>.',
            '- [x] Patuhi stop loss',
            '- [ ] Kurangi overtrading',
            '- Poin catatan',
            '1. Langkah satu',
            '> Jangan entry saat emosi.',
            `![chart](nitirekso-media://${sha})`
        ].join('\n\n')

        const html = markdownToTipTapHtml(sourceMd, { [sha]: 'data:image/png;base64,AAAA' })
        expect(html).toContain('<h1>Evaluasi Pekan 50</h1>')
        expect(html).toContain('<strong>sangat rapi</strong>')
        expect(html).toContain('<u>konsisten</u>')
        expect(html).toContain('data-type="taskList"')
        expect(html).toContain(`data-nitirekso-sha="${sha}"`)

        const backToMd = tipTapHtmlToMarkdown(html)
        expect(backToMd).toContain('# Evaluasi Pekan 50')
        expect(backToMd).toContain('**sangat rapi**')
        expect(backToMd).toContain('*tenang*')
        expect(backToMd).toContain('<u>konsisten</u>')
        expect(backToMd).toContain('- [x] Patuhi stop loss')
        expect(backToMd).toContain('- [ ] Kurangi overtrading')
        expect(backToMd).toContain('- Poin catatan')
        expect(backToMd).toContain('1. Langkah satu')
        expect(backToMd).toContain('> Jangan entry saat emosi.')
        expect(backToMd).toContain(`![chart](nitirekso-media://${sha})`)
    })

    it('mengekstrak hash SHA-256 media dari Markdown tanpa duplikasi', () => {
        const h1 = 'b'.repeat(64)
        const h2 = 'c'.repeat(64)
        const md = `![a](nitirekso-media://${h1})\n\n![b](nitirekso-media://${h1})\n\n![c](nitirekso-media://${h2})`
        expect(extractMediaHashesFromMarkdown(md)).toEqual([h1, h2])
    })
})
