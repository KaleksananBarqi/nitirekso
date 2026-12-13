import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import {
    extractMediaHashesFromMarkdown,
    markdownToTipTapHtml,
    tipTapHtmlToMarkdown
} from '../../lib/reviewDocs/markdown'
import { useI18n } from '../../lib/i18n'
import { cn } from '../../lib/utils'

/**
 * Ekstensi gambar TipTap dengan atribut `data-nitirekso-sha` agar referensi
 * media immutable Sync Vault (`nitirekso-media://<sha256>`) tetap utuh saat roundtrip.
 */
const ReviewImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            'data-nitirekso-sha': {
                default: null,
                parseHTML: (el) => el.getAttribute('data-nitirekso-sha'),
                renderHTML: (attrs) =>
                    attrs['data-nitirekso-sha']
                        ? { 'data-nitirekso-sha': attrs['data-nitirekso-sha'] }
                        : {}
            }
        }
    }
})

interface RichDocEditorProps {
    docId: number
    valueMd: string
    onChangeMd: (nextMd: string) => void
    onSaveShortcut?: () => void
    placeholder?: string
}

export function RichDocEditor({
    docId,
    valueMd,
    onChangeMd,
    onSaveShortcut,
    placeholder
}: RichDocEditorProps): React.JSX.Element {
    const { t } = useI18n()
    const fileInputRef = useRef<HTMLInputElement | null>(null)
    const [mediaCache, setMediaCache] = useState<Record<string, string>>({})
    const [uploadingImage, setUploadingImage] = useState(false)
    const [imageError, setImageError] = useState<string | null>(null)

    const lastEmittedMdRef = useRef<string>(valueMd)
    const lastDocIdRef = useRef<number>(docId)
    const onChangeRef = useRef(onChangeMd)
    onChangeRef.current = onChangeMd
    const onSaveRef = useRef(onSaveShortcut)
    onSaveRef.current = onSaveShortcut

    // Muat data URL untuk setiap gambar nitirekso-media://<sha256> yang belum ada di cache lokal
    useEffect(() => {
        const hashes = extractMediaHashesFromMarkdown(valueMd)
        const missing = hashes.filter((h) => !mediaCache[h])
        if (missing.length === 0 || !window.api?.getMediaAsset) return

        let cancelled = false
        void Promise.all(
            missing.map(async (sha) => {
                try {
                    const res = await window.api.getMediaAsset(sha)
                    return res.ok && res.data ? ([sha, res.data] as const) : null
                } catch {
                    return null
                }
            })
        ).then((entries) => {
            if (cancelled) return
            const nextEntries: Record<string, string> = {}
            for (const entry of entries) {
                if (entry) nextEntries[entry[0]] = entry[1]
            }
            if (Object.keys(nextEntries).length > 0) {
                setMediaCache((prev) => ({ ...prev, ...nextEntries }))
            }
        })

        return () => {
            cancelled = true
        }
    }, [valueMd, mediaCache])

    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: { levels: [1, 2, 3] }
            }),
            TaskList,
            TaskItem.configure({ nested: true }),
            Placeholder.configure({
                placeholder: placeholder ?? t('reviews.editor.placeholder')
            }),
            ReviewImage.configure({
                allowBase64: true
            })
        ],
        content: markdownToTipTapHtml(valueMd, mediaCache),
        editorProps: {
            handleKeyDown: (_view, event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                    event.preventDefault()
                    onSaveRef.current?.()
                    return true
                }
                return false
            },
            handlePaste: (_view, event) => {
                const items = event.clipboardData?.items
                if (!items) return false
                for (let i = 0; i < items.length; i++) {
                    const item = items[i]
                    if (item && item.type.startsWith('image/')) {
                        const file = item.getAsFile()
                        if (file) {
                            event.preventDefault()
                            void uploadAndInsertImage(file)
                            return true
                        }
                    }
                }
                return false
            }
        },
        onUpdate: ({ editor: ed }) => {
            const md = tipTapHtmlToMarkdown(ed.getHTML())
            lastEmittedMdRef.current = md
            onChangeRef.current(md)
        }
    })

    // Sinkronkan konten ketika pindah dokumen atau saat template/media baru disuntikkan dari luar
    useEffect(() => {
        if (!editor) return
        const docChanged = lastDocIdRef.current !== docId
        const externalMdChanged = valueMd !== lastEmittedMdRef.current

        if (docChanged || externalMdChanged) {
            lastDocIdRef.current = docId
            lastEmittedMdRef.current = valueMd
            editor.commands.setContent(markdownToTipTapHtml(valueMd, mediaCache), { emitUpdate: false })
        }
    }, [docId, valueMd, editor, mediaCache])

    // Perbarui src gambar di editor saat mediaCache selesai memuat aset yang baru disinkronkan
    useEffect(() => {
        if (!editor) return
        const hashes = extractMediaHashesFromMarkdown(valueMd)
        if (hashes.length === 0) return
        const hasMissingSrc = editor
            .getHTML()
            .includes('src="nitirekso-media://')
        if (hasMissingSrc && hashes.some((h) => Boolean(mediaCache[h]))) {
            editor.commands.setContent(markdownToTipTapHtml(valueMd, mediaCache), { emitUpdate: false })
        }
    }, [mediaCache, valueMd, editor])

    async function uploadAndInsertImage(file: File): Promise<void> {
        if (!editor) return
        setImageError(null)
        setUploadingImage(true)
        try {
            const buffer = await file.arrayBuffer()
            const bytes = new Uint8Array(buffer)
            if (window.api?.saveMediaAsset) {
                const res = await window.api.saveMediaAsset({
                    kind: 'review_media',
                    fileName: file.name || `review-${Date.now()}.png`,
                    data: bytes
                })
                if (!res.ok || !res.data) {
                    setImageError(res.error ?? t('reviews.editor.imageUploadFailed'))
                    return
                }
                const sha = res.data.sha256
                const assetRes = await window.api.getMediaAsset(sha)
                const dataUrl = assetRes.ok && assetRes.data ? assetRes.data : ''
                if (dataUrl) {
                    setMediaCache((prev) => ({ ...prev, [sha]: dataUrl }))
                    editor
                        .chain()
                        .focus()
                        .setImage({
                            src: dataUrl,
                            alt: file.name || 'chart',
                            ...({ 'data-nitirekso-sha': sha } as Record<string, unknown>)
                        })
                        .run()
                }
            }
        } catch (err) {
            setImageError(err instanceof Error ? err.message : String(err))
        } finally {
            setUploadingImage(false)
        }
    }

    if (!editor) {
        return <div className="p-4 text-xs text-muted-foreground">{t('reviews.loading')}</div>
    }

    const toolbarBtn = (
        label: string,
        title: string,
        active: boolean,
        onClick: () => void,
        disabled = false
    ) => (
        <button
            key={title}
            type="button"
            title={title}
            aria-label={title}
            aria-pressed={active}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 rounded-md px-2 text-xs font-semibold transition-colors',
                active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                disabled && 'opacity-40 cursor-not-allowed'
            )}
        >
            {label}
        </button>
    )

    return (
        <div className="flex flex-col rounded-xl border border-border/60 bg-card overflow-hidden">
            {/* Toolbar Standar Dokumen Editor */}
            <div className="flex flex-wrap items-center gap-1 border-b border-border/50 bg-muted/35 px-2.5 py-1.5">
                {toolbarBtn('H1', t('reviews.toolbar.h1'), editor.isActive('heading', { level: 1 }), () =>
                    editor.chain().focus().toggleHeading({ level: 1 }).run()
                )}
                {toolbarBtn('H2', t('reviews.toolbar.h2'), editor.isActive('heading', { level: 2 }), () =>
                    editor.chain().focus().toggleHeading({ level: 2 }).run()
                )}
                {toolbarBtn('H3', t('reviews.toolbar.h3'), editor.isActive('heading', { level: 3 }), () =>
                    editor.chain().focus().toggleHeading({ level: 3 }).run()
                )}

                <span className="mx-1 h-5 w-px bg-border/60" aria-hidden="true" />

                {toolbarBtn('B', t('reviews.toolbar.bold'), editor.isActive('bold'), () =>
                    editor.chain().focus().toggleBold().run()
                )}
                {toolbarBtn('I', t('reviews.toolbar.italic'), editor.isActive('italic'), () =>
                    editor.chain().focus().toggleItalic().run()
                )}
                {toolbarBtn('U', t('reviews.toolbar.underline'), editor.isActive('underline'), () =>
                    editor.chain().focus().toggleUnderline().run()
                )}
                {toolbarBtn('S', t('reviews.toolbar.strike'), editor.isActive('strike'), () =>
                    editor.chain().focus().toggleStrike().run()
                )}

                <span className="mx-1 h-5 w-px bg-border/60" aria-hidden="true" />

                {toolbarBtn(t('reviews.toolbar.bulletLabel'), t('reviews.toolbar.bulletList'), editor.isActive('bulletList'), () =>
                    editor.chain().focus().toggleBulletList().run()
                )}
                {toolbarBtn(t('reviews.toolbar.orderedLabel'), t('reviews.toolbar.orderedList'), editor.isActive('orderedList'), () =>
                    editor.chain().focus().toggleOrderedList().run()
                )}
                {toolbarBtn(t('reviews.toolbar.taskLabel'), t('reviews.toolbar.taskList'), editor.isActive('taskList'), () =>
                    editor.chain().focus().toggleTaskList().run()
                )}
                {toolbarBtn(t('reviews.toolbar.quoteLabel'), t('reviews.toolbar.quote'), editor.isActive('blockquote'), () =>
                    editor.chain().focus().toggleBlockquote().run()
                )}
                {toolbarBtn(t('reviews.toolbar.codeLabel'), t('reviews.toolbar.codeBlock'), editor.isActive('codeBlock'), () =>
                    editor.chain().focus().toggleCodeBlock().run()
                )}
                {toolbarBtn('---', t('reviews.toolbar.divider'), false, () =>
                    editor.chain().focus().setHorizontalRule().run()
                )}

                <span className="mx-1 h-5 w-px bg-border/60" aria-hidden="true" />

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) void uploadAndInsertImage(file)
                        if (fileInputRef.current) fileInputRef.current.value = ''
                    }}
                />
                {toolbarBtn(
                    uploadingImage ? '...' : t('reviews.toolbar.image'),
                    t('reviews.toolbar.imageHint'),
                    false,
                    () => fileInputRef.current?.click(),
                    uploadingImage
                )}

                <div className="ml-auto flex items-center gap-1">
                    {toolbarBtn(
                        t('reviews.toolbar.undoLabel'),
                        t('reviews.toolbar.undoHint'),
                        false,
                        () => editor.chain().focus().undo().run(),
                        !editor.can().undo()
                    )}
                    {toolbarBtn(
                        t('reviews.toolbar.redoLabel'),
                        t('reviews.toolbar.redoHint'),
                        false,
                        () => editor.chain().focus().redo().run(),
                        !editor.can().redo()
                    )}
                </div>
            </div>

            {imageError && (
                <div className="border-b border-loss/30 bg-loss/10 px-3 py-1.5 text-xs text-loss">
                    {imageError}
                </div>
            )}

            <div className="review-tiptap px-4 py-3 sm:px-6 sm:py-5">
                <EditorContent editor={editor} />
            </div>
        </div>
    )
}
