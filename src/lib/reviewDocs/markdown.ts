/**
 * Konverter dua arah Markdown <-> TipTap HTML untuk Dokumen Evaluasi Berkala.
 *
 * Pure TypeScript tanpa ketergantungan DOM global agar dapat diuji di Node/Vitest
 * sekaligus berjalan identik di WebView Tauri (Desktop & Android).
 */

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function unescapeHtml(text: string): string {
    return text
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
}

function formatInlineMarkdownToHtml(text: string): string {
    // Lindungi tag <u>...</u> yang berasal dari Underline TipTap sebelum escaping
    const uPlaceholders: string[] = []
    let prepared = text.replace(/<u>([\s\S]*?)<\/u>/gi, (_m, inner: string) => {
        const idx = uPlaceholders.length
        uPlaceholders.push(inner)
        return `\u0000U${idx}\u0000`
    })

    prepared = escapeHtml(prepared)
    prepared = prepared.replace(/`([^`]+)`/g, '<code>$1</code>')
    prepared = prepared.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    prepared = prepared.replace(/~~([^~]+)~~/g, '<s>$1</s>')
    prepared = prepared.replace(/\*([^*]+)\*/g, '<em>$1</em>')

    prepared = prepared.replace(/\u0000U(\d+)\u0000/g, (_m, idxStr: string) => {
        const inner = uPlaceholders[Number(idxStr)] ?? ''
        return `<u>${formatInlineMarkdownToHtml(inner)}</u>`
    })

    return prepared
}

/**
 * Mengekstrak seluruh SHA-256 media (`nitirekso-media://<sha256>`) yang direferensikan Markdown.
 */
export function extractMediaHashesFromMarkdown(md: string): string[] {
    const out: string[] = []
    const regex = /nitirekso-media:\/\/([a-fA-F0-9]{64})/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(md)) !== null) {
        const sha = match[1]?.toLowerCase()
        if (sha && !out.includes(sha)) {
            out.push(sha)
        }
    }
    return out
}

/**
 * Mengonversi Markdown menjadi HTML yang dipahami oleh editor TipTap.
 */
export function markdownToTipTapHtml(
    md: string,
    mediaCache?: Record<string, string>
): string {
    if (!md.trim()) return '<p></p>'

    const lines = md.replace(/\r\n/g, '\n').split('\n')
    const out: string[] = []
    let i = 0

    while (i < lines.length) {
        const line = lines[i] ?? ''
        const trimmed = line.trim()

        if (!trimmed) {
            i++
            continue
        }

        // Code block
        if (trimmed.startsWith('```')) {
            const codeLines: string[] = []
            i++
            while (i < lines.length && !(lines[i]?.trim().startsWith('```'))) {
                codeLines.push(lines[i] ?? '')
                i++
            }
            if (i < lines.length) i++
            out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
            continue
        }

        // Horizontal rule
        if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
            out.push('<hr>')
            i++
            continue
        }

        // Headings
        const hMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed)
        if (hMatch) {
            const level = hMatch[1]!.length
            out.push(`<h${level}>${formatInlineMarkdownToHtml(hMatch[2]!)}</h${level}>`)
            i++
            continue
        }

        // Blockquote (kelompokkan baris berurutan)
        if (trimmed.startsWith('> ')) {
            const quoteLines: string[] = []
            while (i < lines.length && lines[i]!.trim().startsWith('> ')) {
                quoteLines.push(`<p>${formatInlineMarkdownToHtml(lines[i]!.trim().slice(2))}</p>`)
                i++
            }
            out.push(`<blockquote>${quoteLines.join('')}</blockquote>`)
            continue
        }

        // Task list
        if (/^- \[[ xX]\]\s/.test(trimmed)) {
            const items: string[] = []
            while (i < lines.length && /^- \[[ xX]\]\s/.test(lines[i]!.trim())) {
                const cur = lines[i]!.trim()
                const checked = cur.startsWith('- [x]') || cur.startsWith('- [X]')
                const content = cur.slice(6)
                items.push(
                    `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}"><label><input type="checkbox"${
                        checked ? ' checked="checked"' : ''
                    }><span></span></label><div><p>${formatInlineMarkdownToHtml(content)}</p></div></li>`
                )
                i++
            }
            out.push(`<ul data-type="taskList">${items.join('')}</ul>`)
            continue
        }

        // Bullet list
        if (/^[-*]\s+/.test(trimmed)) {
            const items: string[] = []
            while (i < lines.length && /^[-*]\s+/.test(lines[i]!.trim()) && !/^- \[[ xX]\]\s/.test(lines[i]!.trim())) {
                const content = lines[i]!.trim().replace(/^[-*]\s+/, '')
                items.push(`<li><p>${formatInlineMarkdownToHtml(content)}</p></li>`)
                i++
            }
            out.push(`<ul>${items.join('')}</ul>`)
            continue
        }

        // Ordered list
        if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = []
            while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
                const content = lines[i]!.trim().replace(/^\d+\.\s+/, '')
                items.push(`<li><p>${formatInlineMarkdownToHtml(content)}</p></li>`)
                i++
            }
            out.push(`<ol>${items.join('')}</ol>`)
            continue
        }

        // Image standalone
        const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed)
        if (imgMatch) {
            const alt = imgMatch[1] ?? ''
            const rawSrc = imgMatch[2]!.trim()
            if (rawSrc.startsWith('nitirekso-media://')) {
                const sha = rawSrc.replace('nitirekso-media://', '').trim()
                const resolved = mediaCache?.[sha] ?? rawSrc
                out.push(
                    `<img src="${escapeHtml(resolved)}" data-nitirekso-sha="${escapeHtml(sha)}" alt="${escapeHtml(alt)}">`
                )
            } else {
                out.push(`<img src="${escapeHtml(rawSrc)}" alt="${escapeHtml(alt)}">`)
            }
            i++
            continue
        }

        // Paragraph
        out.push(`<p>${formatInlineMarkdownToHtml(trimmed)}</p>`)
        i++
    }

    return out.length > 0 ? out.join('') : '<p></p>'
}

// ---------------------------------------------------------------------------
// TipTap HTML -> Markdown Serializer (Pure TS)
// ---------------------------------------------------------------------------

interface HtmlNode {
    type: 'element' | 'text'
    tag?: string
    attrs?: Record<string, string>
    text?: string
    children: HtmlNode[]
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input'])

function parseAttributes(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {}
    const regex = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
    let m: RegExpExecArray | null
    while ((m = regex.exec(attrStr)) !== null) {
        const key = m[1]!.toLowerCase()
        const val = m[2] ?? m[3] ?? m[4] ?? ''
        attrs[key] = unescapeHtml(val)
    }
    return attrs
}

function parseHtmlNodes(html: string): HtmlNode[] {
    const root: HtmlNode = { type: 'element', tag: 'root', children: [] }
    const stack: HtmlNode[] = [root]
    const tokenRegex = /(<\/?[a-zA-Z0-9-]+(?:\s+[^>]*)?>)|([^<]+)/g
    let match: RegExpExecArray | null

    while ((match = tokenRegex.exec(html)) !== null) {
        const tagToken = match[1]
        const textToken = match[2]

        if (textToken !== undefined) {
            stack[stack.length - 1]!.children.push({
                type: 'text',
                text: unescapeHtml(textToken),
                children: []
            })
            continue
        }

        if (!tagToken) continue
        if (tagToken.startsWith('</')) {
            const closeTag = tagToken.slice(2, -1).trim().toLowerCase()
            for (let idx = stack.length - 1; idx >= 1; idx--) {
                if (stack[idx]!.tag === closeTag) {
                    stack.length = idx
                    break
                }
            }
        } else {
            const selfClosing = tagToken.endsWith('/>')
            const inner = tagToken.slice(1, selfClosing ? -2 : -1).trim()
            const spaceIdx = inner.search(/\s/)
            const tagName = (spaceIdx === -1 ? inner : inner.slice(0, spaceIdx)).toLowerCase()
            const attrStr = spaceIdx === -1 ? '' : inner.slice(spaceIdx + 1)
            const node: HtmlNode = {
                type: 'element',
                tag: tagName,
                attrs: parseAttributes(attrStr),
                children: []
            }
            stack[stack.length - 1]!.children.push(node)
            if (!selfClosing && !VOID_TAGS.has(tagName)) {
                stack.push(node)
            }
        }
    }

    return root.children
}

function serializeInline(nodes: HtmlNode[]): string {
    let out = ''
    for (const node of nodes) {
        if (node.type === 'text') {
            out += node.text ?? ''
            continue
        }
        const tag = node.tag ?? ''
        const inner = serializeInline(node.children)
        switch (tag) {
            case 'strong':
            case 'b':
                out += inner ? `**${inner}**` : ''
                break
            case 'em':
            case 'i':
                out += inner ? `*${inner}*` : ''
                break
            case 'u':
                out += inner ? `<u>${inner}</u>` : ''
                break
            case 's':
            case 'strike':
            case 'del':
                out += inner ? `~~${inner}~~` : ''
                break
            case 'code':
                out += inner ? `\`${inner}\`` : ''
                break
            case 'br':
                out += '  \n'
                break
            case 'img': {
                const sha = node.attrs?.['data-nitirekso-sha']?.trim()
                const alt = node.attrs?.alt ?? ''
                const src = sha ? `nitirekso-media://${sha}` : (node.attrs?.src ?? '')
                if (src) {
                    out += `![${alt}](${src})`
                }
                break
            }
            default:
                out += inner
                break
        }
    }
    return out
}

function serializeBlocks(nodes: HtmlNode[]): string[] {
    const blocks: string[] = []

    for (const node of nodes) {
        if (node.type === 'text') {
            const t = (node.text ?? '').trim()
            if (t) blocks.push(t)
            continue
        }

        const tag = node.tag ?? ''
        switch (tag) {
            case 'h1':
                blocks.push(`# ${serializeInline(node.children).trim()}`)
                break
            case 'h2':
                blocks.push(`## ${serializeInline(node.children).trim()}`)
                break
            case 'h3':
            case 'h4':
                blocks.push(`### ${serializeInline(node.children).trim()}`)
                break
            case 'p': {
                const inline = serializeInline(node.children).trim()
                if (inline) blocks.push(inline)
                break
            }
            case 'hr':
                blocks.push('---')
                break
            case 'pre': {
                const text = node.children
                    .map((c) => (c.type === 'text' ? c.text ?? '' : serializeInline(c.children)))
                    .join('')
                blocks.push(`\`\`\`\n${text.replace(/\n$/, '')}\n\`\`\``)
                break
            }
            case 'blockquote': {
                const innerLines = serializeBlocks(node.children)
                    .join('\n')
                    .split('\n')
                    .map((l) => `> ${l}`)
                blocks.push(innerLines.join('\n'))
                break
            }
            case 'ul': {
                const isTaskList = node.attrs?.['data-type'] === 'taskList'
                const items: string[] = []
                for (const li of node.children) {
                    if (li.tag !== 'li') continue
                    if (isTaskList || li.attrs?.['data-type'] === 'taskItem') {
                        const checked = li.attrs?.['data-checked'] === 'true'
                        const contentNodes = li.children.filter((c) => c.tag !== 'label')
                        const text = serializeBlocks(contentNodes).join(' ').trim() || serializeInline(contentNodes).trim()
                        items.push(`- [${checked ? 'x' : ' '}] ${text}`)
                    } else {
                        const text = serializeBlocks(li.children).join(' ').trim() || serializeInline(li.children).trim()
                        items.push(`- ${text}`)
                    }
                }
                if (items.length > 0) blocks.push(items.join('\n'))
                break
            }
            case 'ol': {
                const items: string[] = []
                let idx = 1
                for (const li of node.children) {
                    if (li.tag !== 'li') continue
                    const text = serializeBlocks(li.children).join(' ').trim() || serializeInline(li.children).trim()
                    items.push(`${idx}. ${text}`)
                    idx++
                }
                if (items.length > 0) blocks.push(items.join('\n'))
                break
            }
            case 'img': {
                const sha = node.attrs?.['data-nitirekso-sha']?.trim()
                const alt = node.attrs?.alt ?? ''
                const src = sha ? `nitirekso-media://${sha}` : (node.attrs?.src ?? '')
                if (src) blocks.push(`![${alt}](${src})`)
                break
            }
            default: {
                const sub = serializeBlocks(node.children)
                blocks.push(...sub)
                break
            }
        }
    }

    return blocks
}

/**
 * Mengonversi HTML output TipTap kembali menjadi Markdown bersih untuk penyimpanan SQLite & Sync Vault.
 */
export function tipTapHtmlToMarkdown(html: string): string {
    const nodes = parseHtmlNodes(html)
    const blocks = serializeBlocks(nodes)
    return blocks.join('\n\n').trim()
}
