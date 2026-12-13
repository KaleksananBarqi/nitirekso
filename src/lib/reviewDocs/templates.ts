import type { ReviewPeriodType } from '@shared/ipc-contract'
import type { Locale } from '../i18n'

/**
 * Template terstruktur evaluasi mingguan dan bulanan untuk Dokumen Evaluasi Berkala.
 * Mendukung 3 bahasa (`jv`, `id`, `en`) tanpa karakter em dash.
 */
export function buildReviewTemplateMarkdown(
    periodType: ReviewPeriodType,
    locale: Locale
): string {
    if (locale === 'en') {
        if (periodType === 'monthly') {
            return [
                '## Monthly Highlights',
                '- What setups or market conditions worked best this month?',
                '',
                '## Recurring Mistakes & Leaks',
                '- Where did discipline slip (FOMO, moving stop loss, revenge trading)?',
                '',
                '## Process Grade vs Outcome',
                '- Did my A-grade setups receive proper sizing and patience?',
                '',
                '## Next Month Action Plan',
                '- [ ] Keep max risk per trade strictly capped',
                '- [ ] Review pre-trade checklist before every entry'
            ].join('\n\n')
        }
        return [
            '## Weekly Execution Highlights',
            '- Best executed trade and why it worked:',
            '',
            '## Discipline & Psychology Audit',
            '- Trigger emotions or deviations from playbook:',
            '',
            '## Action Items for Next Week',
            '- [ ] Focus only on A+ setups',
            '- [ ] Avoid chasing extended moves'
        ].join('\n\n')
    }

    if (locale === 'jv') {
        if (periodType === 'monthly') {
            return [
                '## Sorotan Sasi Iki',
                '- Setup utawa kondisi market opo sing paling cocok lan konsisten?',
                '',
                '## Kesalahan sing Bola-Bali Kedaden',
                '- Nang endi disiplin sempat kendor (FOMO, geser SL, revenge)?',
                '',
                '## Evaluasi Proses vs Hasil',
                '- Opo eksekusi Grade A wis oleh porsi sabar lan sizing sing pas?',
                '',
                '## Rencana Sasi Ngarep',
                '- [ ] Jaga batas risiko maksimal saben trade',
                '- [ ] Woco checklist playbook sakdurunge klik entry'
            ].join('\n\n')
        }
        return [
            '## Sorotan Eksekusi Minggu Iki',
            '- Trade paling rapi minggu iki lan alasane:',
            '',
            '## Audit Disiplin & Psikologi',
            '- Pemicu emosi utawa pelanggaran aturan sing perlu diendheg:',
            '',
            '## Fokus Minggu Ngarep',
            '- [ ] Mung njupuk setup sing mlebu kriteria playbook',
            '- [ ] Mandeg sementara yen rugi 2x beruntun'
        ].join('\n\n')
    }

    // Default Bahasa Indonesia
    if (periodType === 'monthly') {
        return [
            '## Sorotan Bulan Ini',
            '- Setup atau kondisi market apa yang paling bekerja baik bulan ini?',
            '',
            '## Kesalahan yang Berulang',
            '- Di bagian mana disiplin sempat meleset (FOMO, geser SL, revenge)?',
            '',
            '## Audit Proses vs Hasil',
            '- Apakah eksekusi Grade A sudah mendapat kesabaran dan ukuran posisi yang tepat?',
            '',
            '## Rencana Bulan Berikutnya',
            '- [ ] Kunci batas risiko maksimal per posisi',
            '- [ ] Patuhi checklist pre-trade sebelum entry'
        ].join('\n\n')
    }

    return [
        '## Sorotan Eksekusi Minggu Ini',
        '- Trade dengan eksekusi terbaik dan alasannya:',
        '',
        '## Audit Disiplin & Emosi',
        '- Pemicu emosi atau deviasi dari rencana yang perlu diperbaiki:',
        '',
        '## Target Aksi Minggu Depan',
        '- [ ] Hanya ambil setup sesuai playbook',
        '- [ ] Berhenti sesi jika terjadi 2 loss beruntun'
    ].join('\n\n')
}
