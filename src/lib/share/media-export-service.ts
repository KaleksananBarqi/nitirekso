/**
 * Layanan Orkestrasi Ekspor Media Kartu Visual (MediaExportService).
 *
 * Deep module mandiri yang menyerap seluruh orkestrasi perenderan dan ekspor media kartu:
 * - Siklus loop render per frame deterministik (bebas wall-clock drop).
 * - Sinkronisasi seek video wallpaper per milidetik tanpa intervensi DOM React.
 * - Pembingkaian rasio aspek media sosial (TikTok & Instagram Reels 9:16 portrait) dengan background blur adaptif.
 * - Perekaman WebCodecs deterministik (H.264 MP4), fallback MediaRecorder, dan animasi GIF.
 * - Penarikan trek audio AAC dari wallpaper video dan muxing backend FFmpeg via IPC Tauri.
 * - Dialog native save file Tauri dengan fallback unduhan browser otomatis.
 */

import { CardCanvasEngine } from './card-canvas-engine'
import { ensureShareFontsLoaded } from './fonts'
import { composeAspectFrame } from '../share-frame'
import {
    captureAndExportVideo,
    mediaUrlToBytes,
    type FrameRenderContext
} from '../video-export'
import { captureAndExportGif } from '../gif-export'
import { SharePnlErrorCode, logSharePnlError } from '../shareErrorCodes'
import { isAndroidApp } from '../platform'
import type { MediaSaveMode } from '@shared/ipc-contract'
import type {
    CardRenderSpec,
    MediaExportOptions,
    MediaExportResult
} from './types'

/**
 * Membuat elemen kanvas baru secara aman di lingkungan browser maupun lingkungan pengujian/SSR.
 */
function createOffscreenCanvas(width = 1080, height = 1080): HTMLCanvasElement {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const c = document.createElement('canvas')
        c.width = width
        c.height = height
        return c
    }
    return {
        width,
        height,
        getContext: () => null,
        toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' })),
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    } as unknown as HTMLCanvasElement
}

/**
 * Menyinkronkan posisi waktu pemutaran video latar belakang secara deterministik.
 * Menunggu sinyal event `seeked` dan frame commit dari browser sebelum melanjutkan render kanvas.
 */
async function seekVideoToTime(vid: HTMLVideoElement, timeSec: number): Promise<void> {
    if (!vid.duration || !isFinite(vid.duration) || vid.duration <= 0) return

    const targetTime = timeSec % vid.duration
    if (Math.abs(vid.currentTime - targetTime) <= 0.001) return

    vid.currentTime = targetTime

    await new Promise<void>((resolve) => {
        let resolved = false
        const onDone = () => {
            if (resolved) return
            resolved = true
            vid.removeEventListener('seeked', onDone)
            resolve()
        }
        vid.addEventListener('seeked', onDone, { once: true })
        // Batas waktu pengaman 250ms jika event seek terhambat oleh thread browser
        setTimeout(onDone, 250)
    })

    // Pastikan frame video baru benar-benar ter-commit ke context rendering kanvas
    if ('requestVideoFrameCallback' in vid && typeof (vid as any).requestVideoFrameCallback === 'function') {
        await new Promise<void>((r) => {
            ;(vid as any).requestVideoFrameCallback(() => r())
            setTimeout(r, 40)
        })
    } else {
        await new Promise((r) => setTimeout(r, 8))
    }
}

/**
 * Menggambar sumber frame yang memiliki siklus hidup `.close()` (`VideoFrame` / `ImageBitmap`)
 * ke kanvas target lalu langsung membebaskan memorinya.
 */
function drawClosableSourceToCanvas(
    ctx: CanvasRenderingContext2D,
    targetCanvas: HTMLCanvasElement,
    source: CanvasImageSource & { close(): void },
    width: number,
    height: number
): HTMLCanvasElement {
    try {
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(source, 0, 0, width, height)
        return targetCanvas
    } finally {
        source.close()
    }
}

/**
 * Mengekstrak frame aktif dari HTMLVideoElement ke kanvas perantara melalui VideoFrame / ImageBitmap.
 * Diperlukan karena WebKitGTK (Linux) mengabaikan `ctx.drawImage(HTMLVideoElement)` dan menggambar
 * transparan ketika elemen video berada di luar viewport, ber-opacity 0, atau sedang dijeda.
 */
async function captureVideoFrameCanvas(
    video: HTMLVideoElement,
    targetCanvas: HTMLCanvasElement
): Promise<HTMLCanvasElement | HTMLVideoElement> {
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) return video

    if (targetCanvas.width !== vw || targetCanvas.height !== vh) {
        targetCanvas.width = vw
        targetCanvas.height = vh
    }
    const ctx = targetCanvas.getContext('2d')
    if (!ctx) return video

    if (typeof VideoFrame !== 'undefined') {
        try {
            const vf = new VideoFrame(video)
            return drawClosableSourceToCanvas(
                ctx,
                targetCanvas,
                vf as unknown as CanvasImageSource & { close(): void },
                vw,
                vh
            )
        } catch {
            // Lanjut ke fallback createImageBitmap
        }
    }

    if (typeof createImageBitmap === 'function') {
        try {
            const bmp = await createImageBitmap(video)
            return drawClosableSourceToCanvas(ctx, targetCanvas, bmp, vw, vh)
        } catch {
            // Lanjut ke fallback HTMLVideoElement langsung
        }
    }

    return video
}

/**
 * Mengonversi elemen kanvas menjadi objek Blob secara aman di lingkungan browser maupun headless mock.
 */
async function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string): Promise<Blob> {
    if (typeof canvas.toBlob === 'function') {
        return new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((b) => {
                if (b) {
                    resolve(b)
                } else {
                    reject(new Error(`Gagal membuat Blob untuk tipe ${mimeType}`))
                }
            }, mimeType)
        })
    }

    if (typeof canvas.toDataURL === 'function') {
        const dataUrl = canvas.toDataURL(mimeType)
        const bytes = await mediaUrlToBytes(dataUrl)
        return new Blob([bytes as unknown as BlobPart], { type: mimeType })
    }

    // Fallback headless / pengujian vitest tanpa canvas native
    return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: mimeType })
}

/**
 * Menjalankan pengunduhan berkas melalui elemen `<a>` DOM browser.
 */
function triggerBrowserDownload(blob: Blob, filename: string): void {
    if (typeof document === 'undefined') return

    try {
        const createObjUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL
            : null
        if (!createObjUrl) return

        const url = createObjUrl(blob)
        const link = document.createElement('a')
        link.download = filename
        link.href = url
        link.click()

        if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url)
        }
    } catch (e) {
        console.warn('[MediaExportService] Unduhan browser dilewati atau gagal:', e)
    }
}

function inferMediaMime(filename: string, fallbackType?: string): string {
    if (fallbackType && fallbackType.trim() !== '') return fallbackType
    const lower = filename.toLowerCase()
    if (lower.endsWith('.mp4')) return 'video/mp4'
    if (lower.endsWith('.gif')) return 'image/gif'
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
    if (lower.endsWith('.webp')) return 'image/webp'
    return 'image/png'
}

/**
 * Error khusus ketika folder default ekspor terhapus atau izin SAF Android dicabut sistem.
 */
export class ExportFolderUnavailableError extends Error {
    public readonly code = 'EXPORT_FOLDER_UNAVAILABLE' as const

    constructor(message: string) {
        super(message)
        this.name = 'ExportFolderUnavailableError'
    }
}

/**
 * Menyimpan berkas media menggunakan folder default / dialog native sistem (Tauri Desktop),
 * folder pilihan SAF Android, atau fallback ke browser download.
 */
export async function saveMediaFile(
    filename: string,
    blob: Blob,
    saveMode: MediaSaveMode = 'default'
): Promise<string | null> {
    const isMp4 = filename.toLowerCase().endsWith('.mp4')
    const mime = inferMediaMime(filename, blob.type)

    // 1. Prioritas utama lintas platform (Desktop folder default/dialog & Android SAF):
    //    `save_media_export` mendukung PNG, GIF, MP4, WebM, dan JPEG secara seragam.
    if (typeof window !== 'undefined' && window.api?.saveMediaExport) {
        try {
            const arrayBuffer = await blob.arrayBuffer()
            const saveRes = await window.api.saveMediaExport(
                filename,
                mime,
                new Uint8Array(arrayBuffer),
                saveMode
            )
            if (saveRes?.ok && saveRes.data) {
                return saveRes.data
            }
            if (saveRes?.ok && saveRes.data === null) {
                // Pemilihan folder penyimpanan dibatalkan oleh pengguna
                return null
            }
            if (saveRes && !saveRes.ok) {
                const errMsg = saveRes.error || 'Unknown error'
                logSharePnlError(
                    SharePnlErrorCode.FILE_SAVE_FAILED,
                    `Penyimpanan media native gagal: ${errMsg}`,
                    saveRes,
                    'WARN'
                )
                if (errMsg.includes('EXPORT_FOLDER_UNAVAILABLE')) {
                    throw new ExportFolderUnavailableError(errMsg)
                }
            }
        } catch (saveErr) {
            if (saveErr instanceof ExportFolderUnavailableError) {
                throw saveErr
            }
            logSharePnlError(
                SharePnlErrorCode.FILE_SAVE_FAILED,
                'Gagal menyimpan berkas media melalui IPC native',
                saveErr,
                'WARN'
            )
        }
    }

    // 2. Jalur kompatibilitas mundur khusus MP4 jika hanya saveVideoFile yang tersedia
    if (isMp4 && typeof window !== 'undefined' && window.api?.saveVideoFile) {
        try {
            const arrayBuffer = await blob.arrayBuffer()
            const saveRes = await window.api.saveVideoFile(filename, new Uint8Array(arrayBuffer))
            if (saveRes?.ok && saveRes.data) {
                return saveRes.data
            }
            if (saveRes?.ok && saveRes.data === null) {
                return null
            }
            if (saveRes && !saveRes.ok) {
                logSharePnlError(
                    SharePnlErrorCode.FILE_SAVE_FAILED,
                    `Penyimpanan via native dialog gagal: ${saveRes.error || 'Unknown error'}`,
                    saveRes,
                    'WARN'
                )
                triggerBrowserDownload(blob, filename)
                return null
            }
        } catch (saveErr) {
            logSharePnlError(
                SharePnlErrorCode.FILE_SAVE_FAILED,
                'Gagal memanggil native save file dialog, beralih ke unduhan browser',
                saveErr,
                'WARN'
            )
            triggerBrowserDownload(blob, filename)
            return null
        }
    }

    // 3. Fallback untuk lingkungan web browser murni (tanpa Tauri)
    triggerBrowserDownload(blob, filename)
    return null
}

/**
 * Membagikan berkas media langsung via Android Share Sheet (Intent.ACTION_SEND),
 * atau fallback ke penyimpanan lokal pada Desktop.
 */
export async function shareMediaFile(filename: string, title: string, blob: Blob): Promise<boolean> {
    const mime = inferMediaMime(filename, blob.type)
    if (typeof window !== 'undefined' && window.api?.shareMediaExport) {
        const arrayBuffer = await blob.arrayBuffer()
        const res = await window.api.shareMediaExport(filename, mime, title, new Uint8Array(arrayBuffer))
        if (res.ok) return true
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
        try {
            const file = new File([blob], filename, { type: mime })
            await navigator.share({ title, files: [file] })
            return true
        } catch {
            // Fallback ke simpan lokal
        }
    }
    await saveMediaFile(filename, blob)
    return false
}

/**
 * Menyusun nama berkas otomatis berdasarkan konfigurasi branding, data kartu, tanggal, dan format.
 */
export function resolveFilename(options: MediaExportOptions): string {
    const format = options.format
    if (options.filename && options.filename.trim().length > 0) {
        const trimmed = options.filename.trim()
        if (trimmed.toLowerCase().endsWith(`.${format}`)) {
            return trimmed
        }
        return `${trimmed}.${format}`
    }

    const dateStr = new Date().toISOString().slice(0, 10)
    const aspectSuffix = options.aspect === '9:16' ? '-9x16' : ''
    const brand = options.spec.branding?.brandTitle || 'nitirekso'
    const symbol = (options.spec.data && 'symbol' in options.spec.data && options.spec.data.symbol)
        ? options.spec.data.symbol
        : 'card'

    return `${brand}-${symbol}-${dateStr}${aspectSuffix}.${format}`
}

/**
 * Titik masuk terpadu ekspor media visual kartu (PNG, MP4, atau GIF).
 * Menyerap seluruh siklus komputasi kanvas, pembingkaian 9:16 vertikal, sinkronisasi video,
 * peracikan audio, kompresi encoding, dan penyimpanan berkas.
 *
 * @param options Konfigurasi ekspor terpadu
 * @returns Hasil ekspor berupa Blob biner, nama berkas, path penyimpanan, dan ekstensi
 */
export async function exportCardMedia(options: MediaExportOptions): Promise<MediaExportResult> {
    const filename = resolveFilename(options)
    const format = options.format
    const wpMedia = options.wallpaperMediaElement ?? (options.spec.theme.customMedia as any) ?? null

    const isVideoWallpaper = wpMedia && (
        (typeof HTMLVideoElement !== 'undefined' && wpMedia instanceof HTMLVideoElement) ||
        (typeof (wpMedia as any).currentTime === 'number' && typeof (wpMedia as any).pause === 'function')
    )
    const activeVideo = isVideoWallpaper ? (wpMedia as HTMLVideoElement) : null
    let wasPlaying = false

    // Jeda pemutaran live preview jika video sedang berjalan agar seek deterministik dapat dikontrol
    if (activeVideo) {
        try {
            wasPlaying = !activeVideo.paused
            activeVideo.pause()
            activeVideo.currentTime = 0
        } catch {
            // Abaikan pencegahan pemutaran browser
        }
    }

    try {
        await ensureShareFontsLoaded()
        // Kanvas perantara untuk render kartu murni sebelum pembingkaian
        let rawCardCanvas: HTMLCanvasElement | null = null
        // Kanvas snapshot frame video wallpaper agar kompatibel dengan WebKitGTK
        let videoFrameCanvas: HTMLCanvasElement | null = null

        const renderFrame = async (targetCanvas: HTMLCanvasElement, context?: FrameRenderContext): Promise<void> => {
            const currentTimeSec = context?.currentTimeSec ?? 0

            // Sinkronkan video wallpaper ke detik yang tepat lalu ekstrak snapshot frame-nya
            let frameMedia: any = wpMedia
            if (activeVideo) {
                await seekVideoToTime(activeVideo, currentTimeSec)
                if (!videoFrameCanvas) {
                    videoFrameCanvas = createOffscreenCanvas(
                        activeVideo.videoWidth || 1080,
                        activeVideo.videoHeight || 1080
                    )
                }
                frameMedia = await captureVideoFrameCanvas(activeVideo, videoFrameCanvas)
            }

            // Pastikan tema kanvas menyertakan media wallpaper terbaru
            const frameSpec: CardRenderSpec = frameMedia
                ? {
                    ...options.spec,
                    theme: {
                        ...options.spec.theme,
                        customMedia: frameMedia
                    }
                }
                : options.spec

            if (options.aspect === '9:16') {
                if (!rawCardCanvas) {
                    rawCardCanvas = createOffscreenCanvas()
                }
                CardCanvasEngine.render(frameSpec, rawCardCanvas)
                composeAspectFrame(rawCardCanvas, targetCanvas, {
                    aspect: '9:16',
                    bgSource: options.frameBgSource ?? 'card-blur',
                    blurPx: options.frameBlur ?? 25,
                    dimPercent: options.frameDim ?? 40,
                    wallpaperSource: frameMedia
                })
            } else {
                CardCanvasEngine.render(frameSpec, targetCanvas)
            }
        }

        // -------------------------------------------------------------------
        // 1. Ekspor Gambar PNG Statis
        // -------------------------------------------------------------------
        if (format === 'png') {
            options.onProgress?.(10)
            const finalCanvas = createOffscreenCanvas()
            await renderFrame(finalCanvas, {
                frameIndex: 0,
                totalFrames: 1,
                currentTimeSec: 0,
                fps: 1
            })
            options.onProgress?.(50)

            const blob = await canvasToBlob(finalCanvas, 'image/png')
            options.onProgress?.(80)

            const savedFilePath = await saveMediaFile(filename, blob, options.saveMode)
            options.onProgress?.(100)

            return {
                blob,
                filename,
                savedFilePath,
                extension: 'png'
            }
        }

        // -------------------------------------------------------------------
        // 2. Ekspor Animasi GIF Bergerak
        // -------------------------------------------------------------------
        if (format === 'gif') {
            options.onProgress?.(5)
            const fps = options.fps ?? 8
            const durationMs = options.durationMs ?? 2000
            const frameCount = Math.max(1, Math.round((durationMs / 1000) * fps))

            const blob = await captureAndExportGif(renderFrame, {
                fps,
                frameCount,
                durationMs,
                onProgress: options.onProgress
            })

            const savedFilePath = await saveMediaFile(filename, blob, options.saveMode)
            options.onProgress?.(100)

            return {
                blob,
                filename,
                savedFilePath,
                extension: 'gif'
            }
        }

        // -------------------------------------------------------------------
        // 3. Ekspor Video MP4 Resolusi Tinggi
        // -------------------------------------------------------------------
        const durationMs = options.durationMs ?? 15_000
        const fps = options.fps ?? 30
        const videoBitsPerSecond = options.videoBitsPerSecond ?? 8_000_000

        const videoResult = await captureAndExportVideo(renderFrame, {
            durationMs,
            fps,
            videoBitsPerSecond,
            onProgress: (pct) => options.onProgress?.(Math.round(pct * 0.9)),
            audioSourceVideo: activeVideo || undefined
        })

        let finalBlob = videoResult.blob
        let finalExt: 'mp4' | 'webm' = videoResult.extension
        let finalFilename = filename

        // 3.1 Penyiapan data biner audio latar belakang untuk remuxing FFmpeg / MediaMuxer
        let bgAudioData = options.wallpaperAudioData
        if (!bgAudioData && options.wallpaperAudioUrl) {
            try {
                bgAudioData = await mediaUrlToBytes(options.wallpaperAudioUrl)
            } catch (err) {
                console.warn('[MediaExportService] Gagal memuat audio wallpaper dari URL:', err)
            }
        } else if (!bgAudioData && activeVideo) {
            const vSrc = activeVideo.currentSrc || activeVideo.src
            if (vSrc) {
                try {
                    bgAudioData = await mediaUrlToBytes(vSrc)
                } catch (err) {
                    console.warn('[MediaExportService] Gagal memuat audio wallpaper dari elemen video:', err)
                }
            }
        }

        // 3.2 Remuxing / Transcode via backend Rust (FFmpeg di Desktop, MediaMuxer di Android)
        if (typeof window !== 'undefined' && window.api?.remuxVideoMp4) {
            try {
                const arrayBuffer = await videoResult.blob.arrayBuffer()
                const remuxRes = await window.api.remuxVideoMp4(new Uint8Array(arrayBuffer), bgAudioData)
                if (remuxRes?.ok && remuxRes.data && remuxRes.data.length > 0) {
                    // Jika sumbernya WebM, pastikan backend benar-benar mengubahnya ke MP4 (header 'ftyp')
                    const bytes = remuxRes.data
                    const looksLikeMp4 =
                        bytes.length >= 8 &&
                        bytes[4] === 0x66 &&
                        bytes[5] === 0x74 &&
                        bytes[6] === 0x79 &&
                        bytes[7] === 0x70
                    if (videoResult.extension === 'mp4' || looksLikeMp4) {
                        finalBlob = new Blob([bytes as unknown as BlobPart], { type: 'video/mp4' })
                        finalExt = 'mp4'
                    }
                } else if (remuxRes && !remuxRes.ok) {
                    logSharePnlError(
                        SharePnlErrorCode.BACKEND_REMUX_FAILED,
                        `Remuxing backend gagal: ${remuxRes.error || 'Unknown error'}`,
                        remuxRes,
                        'WARN'
                    )
                }
            } catch (remuxErr) {
                logSharePnlError(
                    SharePnlErrorCode.BACKEND_REMUX_FAILED,
                    'Remuxing video gagal di backend, beralih menggunakan rekaman asli',
                    remuxErr,
                    'WARN'
                )
            }
        }

        if (finalExt === 'webm' && finalFilename.toLowerCase().endsWith('.mp4')) {
            finalFilename = finalFilename.slice(0, -4) + '.webm'
        }

        // 3.3 Simpan berkas melalui folder default, dialog native, atau SAF Android
        const savedFilePath = await saveMediaFile(finalFilename, finalBlob, options.saveMode)
        options.onProgress?.(100)

        return {
            blob: finalBlob,
            filename: finalFilename,
            savedFilePath,
            extension: finalExt
        }
    } finally {
        // Kembalikan status pemutaran live preview agar tidak macet di UI
        if (activeVideo) {
            try {
                if (wasPlaying) {
                    void activeVideo.play().catch(() => {})
                }
            } catch {
                // Abaikan kesalahan pemutaran
            }
        }
    }
}

/**
 * Antarmuka terpadu MediaExportService untuk seluruh operasi ekspor media Nitirekso.
 * Mengarahkan seluruh pemanggilan secara langsung ke fungsi utama `exportCardMedia` dan `saveMediaFile`.
 */
export class MediaExportService {
    /**
     * Eksekusi ekspor media (PNG, MP4, atau GIF).
     */
    static export = exportCardMedia

    /**
     * Simpan ulang data media biner menggunakan dialog native atau browser download.
     */
    static saveMedia = saveMediaFile

    /**
     * Susun nama berkas deterministik sesuai opsi ekspor.
     */
    static resolveFilename = resolveFilename
}

/**
 * Menyalin gambar PNG ke clipboard sistem:
 * - Android: menggunakan native ClipboardManager + FileProvider URI via `window.api.copyMediaImage`
 * - Desktop: menggunakan Web Clipboard API (`navigator.clipboard.write`)
 */
export async function copyImageBlobToClipboard(blob: Blob, fileName = 'nitirekso-card.png'): Promise<boolean> {
    if (typeof window !== 'undefined' && isAndroidApp() && window.api?.copyMediaImage) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const res = await window.api.copyMediaImage(fileName, blob.type || 'image/png', bytes)
        if (!res?.ok) {
            throw new Error(res?.error || 'Gagal menyalin gambar ke clipboard Android')
        }
        return true
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })])
        return true
    }
    throw new Error('Clipboard gambar tidak didukung pada lingkungan ini')
}
