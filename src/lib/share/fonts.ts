/**
 * Pendaftaran dan konstanta font lokal (offline-first) untuk kartu Share PnL & Analytics.
 *
 * Memastikan pratinjau DOM dan hasil ekspor Canvas (PNG/MP4/WebM) merender
 * Plus Jakarta Sans dan JetBrains Mono secara identik tanpa panggilan CDN eksternal.
 */

import jakartaRegularUrl from '../../assets/fonts/PlusJakartaSans-Regular.woff2?url'
import jakartaSemiBoldUrl from '../../assets/fonts/PlusJakartaSans-SemiBold.woff2?url'
import jakartaBoldUrl from '../../assets/fonts/PlusJakartaSans-Bold.woff2?url'
import jetbrainsRegularUrl from '../../assets/fonts/JetBrainsMono-Regular.woff2?url'
import jetbrainsSemiBoldUrl from '../../assets/fonts/JetBrainsMono-SemiBold.woff2?url'
import jetbrainsBoldUrl from '../../assets/fonts/JetBrainsMono-Bold.woff2?url'

export const SHARE_FONT_SANS = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
export const SHARE_FONT_MONO = '"JetBrains Mono", ui-monospace, "Cascadia Mono", Consolas, monospace'

let fontsPromise: Promise<void> | null = null

/**
 * Memuat seluruh berkas .woff2 lokal ke document.fonts sebelum rendering kanvas ekspor.
 * Aman dipanggil berulang kali (cached) maupun di lingkungan Node/Vitest tanpa DOM.
 */
export function ensureShareFontsLoaded(): Promise<void> {
    if (fontsPromise) return fontsPromise

    if (typeof document === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) {
        fontsPromise = Promise.resolve()
        return fontsPromise
    }

    const descriptors: Array<{ family: string; url: string; weight: string }> = [
        { family: 'Plus Jakarta Sans', url: jakartaRegularUrl, weight: '400' },
        { family: 'Plus Jakarta Sans', url: jakartaSemiBoldUrl, weight: '600' },
        { family: 'Plus Jakarta Sans', url: jakartaBoldUrl, weight: '700' },
        { family: 'JetBrains Mono', url: jetbrainsRegularUrl, weight: '400' },
        { family: 'JetBrains Mono', url: jetbrainsSemiBoldUrl, weight: '600' },
        { family: 'JetBrains Mono', url: jetbrainsBoldUrl, weight: '700' },
    ]

    fontsPromise = Promise.all(
        descriptors.map(async ({ family, url, weight }) => {
            try {
                const face = new FontFace(family, `url(${url}) format("woff2")`, {
                    weight,
                    style: 'normal',
                })
                const loaded = await face.load()
                document.fonts.add(loaded)
            } catch {
                // Abaikan bila lingkungan test atau webview memblokir blob/asset URL tertentu
            }
        })
    )
        .then(() => document.fonts.ready.then(() => undefined))
        .catch(() => undefined)

    return fontsPromise
}
