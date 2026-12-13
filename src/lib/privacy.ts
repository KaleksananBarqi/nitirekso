/**
 * Utilitas sanitasi privasi untuk mode Hide USD (`hidePnl`).
 *
 * Menyembunyikan seluruh kemunculan nominal mata uang berbasis USD/USDT
 * pada teks dinamis (seperti ringkasan AI) sambil menjaga metrik non-USD
 * seperti persentase (%), R-Multiple (R), dan rasio tetap utuh.
 */

export const PRIVACY_MASK = '••••'

/**
 * Menyamarkan angka nominal berformat mata uang USD/USDT/USDC/BUSD atau tanda `$`
 * dalam sebuah teks menjadi `••••`.
 */
export function maskUsdText(text: string): string {
    if (!text) return text

    let masked = text
    // 1. Pola bertanda mata uang di depan: +$1,234.56, -$50, $ 120.5, USD 100, USDT -45.2
    masked = masked.replace(
        /(?:[+-]\s*)?(?:\$|US\$|USDT|USDC|BUSD|USD)\s*[+-]?\d+(?:[.,]\d+)*(?:[kKmMbB]\b)?/gi,
        PRIVACY_MASK
    )
    // 2. Pola nominal diikuti satuan USD/USDT: +1,234.56 USDT, -45.20 USD, 100usd
    masked = masked.replace(
        /[+-]?\d+(?:[.,]\d+)*(?:[kKmMbB]\b)?\s*(?:USDT|USDC|BUSD|USD|\$)\b/gi,
        PRIVACY_MASK
    )
    // 3. Pola label PnL/Fee/Modal diikuti angka telanjang (tanpa satuan % atau R):
    //    mis. "P&L: +120.50" atau "fee 4.20"
    masked = masked.replace(
        /(\b(?:pnl|p&l|profit|rugi|loss|fee|funding|drawdown|saldo|ekuitas|equity|modal|margin|expectancy|balance)\b\s*[:=]?\s*)([+-]?\d+(?:[.,]\d+)*)(?!\s*(?:%|R\b|x\b|trade|trades|kali))/gi,
        `$1${PRIVACY_MASK}`
    )

    return masked
}
