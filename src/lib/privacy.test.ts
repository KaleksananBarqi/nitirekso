import { describe, expect, it } from 'vitest'
import { maskUsdText, PRIVACY_MASK } from './privacy'

describe('privacy.maskUsdText', () => {
    it('menyamarkan berbagai format nominal USD/USDT dan simbol dolar', () => {
        expect(maskUsdText('Total profit +$1,245.50 minggu ini')).toBe(`Total profit ${PRIVACY_MASK} minggu ini`)
        expect(maskUsdText('Loss -$85.20 dan fee 4.50 USDT')).toBe(`Loss ${PRIVACY_MASK} dan fee ${PRIVACY_MASK}`)
        expect(maskUsdText('Saldo saat ini USD 5000 serta +250.00 USD')).toBe(`Saldo saat ini ${PRIVACY_MASK} serta ${PRIVACY_MASK}`)
    })

    it('mempertahankan metrik non-USD seperti R-Multiple, persentase, dan jumlah trade', () => {
        const input = 'Win rate 62.5% dari 16 trade dengan Total +4.25R dan Profit Factor 2.15'
        expect(maskUsdText(input)).toBe(input)
    })

    it('menyamarkan angka telanjang setelah label finansial tanpa menyentuh nilai R atau %', () => {
        expect(maskUsdText('P&L: +340.20, Win Rate: 55%, Total R: +3.4R')).toBe(
            `P&L: ${PRIVACY_MASK}, Win Rate: 55%, Total R: +3.4R`
        )
    })
})
