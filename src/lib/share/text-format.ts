/**
 * Utilitas pemformatan teks, warna grade, dan label emosi untuk kartu Share
 * agar tampilan pratinjau DOM (`PnlCard`) dan render ekspor kanvas (`card-canvas-engine`)
 * selalu konsisten dari satu sumber kebenaran.
 */

const EXECUTION_GRADE_COLORS: Record<string, string> = {
    A: '#34d399',
    B: '#38bdf8',
    C: '#fbbf24',
    D: '#f87171',
}

/**
 * Mengembalikan warna semantik konsisten untuk nilai `executionGrade` (A/B/C/D).
 */
export function getExecutionGradeColor(grade: string): string {
    return EXECUTION_GRADE_COLORS[grade.toUpperCase()] ?? '#38bdf8'
}

/**
 * Memformat label emosi dengan kapitalisasi huruf awal yang rapi.
 */
export function formatEmotionLabel(emotion: string): string {
    const trimmed = emotion.trim()
    if (!trimmed) return ''
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

/**
 * Merapikan spasi dan baris kosong berlebih pada mode ringkas (`showFullText === false`)
 * agar kartu tetap proporsional, sambil mempertahankan format asli saat `showFullText` aktif.
 */
export function formatShareNoteText(text: string, showFullText: boolean): string {
    const trimmed = text.trim()
    if (!trimmed) return ''
    if (showFullText) return trimmed

    return trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join(' · ')
}
