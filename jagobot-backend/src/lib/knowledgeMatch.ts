/**
 * Pencocokan pengetahuan UMKM TANPA embedding.
 *
 * JagoBot berhenti memakai RAG (vector search). Penggantinya pencocokan kata
 * kunci dengan toleransi salah ketik ringan — murah, cepat, tidak butuh layanan
 * eksternal, dan hasilnya bisa dijelaskan ke UMKM ("cocok karena kata 'harga'
 * ada di judul entri ini").
 *
 * Batasan yang disadari: pencocokan berbasis kata TIDAK menangkap parafrase
 * ("biaya potong" vs "tarif cukur"). Karena itu setiap knowledge dipecah menjadi
 * entri berjudul — judul memberi sinyal kata kunci yang kuat — dan skor
 * kecocokan ikut dicatat supaya kegagalan bisa ditelusuri.
 */

export interface KnowledgeEntry {
    /** id KnowledgeBase (atau id chunk) — dipakai untuk penelusuran di dashboard. */
    id: number;
    title: string;
    content: string;
}

export interface MatchResult {
    entry: KnowledgeEntry;
    /** Skor mentah: 2 per kata kunci di judul, 1 per kata kunci di isi. */
    score: number;
    /** Skor ternormalisasi 0..100 agar mudah dibaca di dashboard. */
    confidence: number;
    /** Kata kunci pertanyaan yang benar-benar cocok. */
    matchedKeywords: string[];
}

/** Kata fungsi yang diabaikan agar tidak menimbulkan kecocokan palsu. */
const STOPWORDS = new Set([
    'yang', 'untuk', 'dengan', 'dari', 'dan', 'atau', 'apa', 'apakah', 'adalah',
    'itu', 'ini', 'saya', 'kami', 'kita', 'ada', 'tidak', 'bisa', 'kah', 'nya',
    'di', 'ke', 'berapa', 'mohon', 'tolong', 'dong', 'kak', 'min',
    'bang', 'pak', 'bu', 'kapan', 'dimana', 'mana', 'siapa', 'bagaimana',
    'kenapa', 'mengapa', 'gimana', 'halo', 'hai', 'selamat', 'terima', 'kasih',
    'saja', 'aja', 'deh', 'yah', 'nih', 'tuh', 'kok', 'yaa', 'gan', 'sis', 'bro',
    'mas', 'mbak', 'admin', 'mau', 'ingin', 'boleh', 'harus', 'perlu', 'juga',
    'sudah', 'belum', 'masih', 'kalau', 'jika', 'bila', 'sih', 'pun', 'lah',
]);

/**
 * Kata yang menunjukkan JENIS pertanyaan, bukan TOPIK.
 *
 * "berapa harga creambath?" → topiknya "creambath", bukan "harga".
 * Tanpa pemisahan ini, "berapa harga facial?" (facial tidak ada di knowledge)
 * akan tetap "cocok" ke entri berjudul "Harga Layanan" hanya karena kata
 * "harga" — lalu bot menjawab hal yang tidak ditanyakan.
 *
 * PENTING: kata seperti "jam", "buka", "lokasi", "alamat" TIDAK termasuk di
 * sini karena itu memang topik entri ("Jam Operasional", "Lokasi"). Kalau
 * dimasukkan, pertanyaan "lokasi salon di mana?" justru gagal padahal
 * jawabannya ada — regresi ini pernah terjadi dan tertangkap uji nyata.
 */
const GENERIC_WORDS = new Set([
    // Kata yang menyatakan JENIS pertanyaan, bukan topik.
    // "berapa harga facial?" → topiknya "facial"; "harga" hanya penanda.
    'harga', 'harganya', 'biaya', 'biayanya', 'tarif', 'ongkir', 'ongkos',
    'promo', 'diskon', 'potongan',
    'cara', 'prosedur', 'syarat', 'ketentuan',
    'layanan', 'service', 'servis',
]);

function normalize(text: string): string {
    return (text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function tokenize(text: string): string[] {
    return normalize(text)
        .split(' ')
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/** Jarak edit Levenshtein — untuk toleransi salah ketik. */
function levenshtein(a: string, b: string): number {
    const rows = a.length + 1;
    const cols = b.length + 1;
    let prev = Array.from({ length: cols }, (_, index) => index);
    for (let i = 1; i < rows; i += 1) {
        const current = [i, ...Array<number>(cols - 1).fill(0)];
        for (let j = 1; j < cols; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(
                (prev[j] ?? 0) + 1,
                (current[j - 1] ?? 0) + 1,
                (prev[j - 1] ?? 0) + cost,
            );
        }
        prev = current;
    }
    return prev[cols - 1] ?? Math.max(a.length, b.length);
}

/**
 * Sama, atau beda maksimal 1 karakter untuk kata pendek–sedang (<= 8 huruf),
 * maksimal 2 untuk kata panjang. Sengaja ketat supaya kata berbeda makna
 * ("kapal" vs "kampas") tidak dianggap cocok.
 */
function isFuzzyEqual(a: string, b: string): boolean {
    if (a === b) return true;
    if (a.startsWith(b) || b.startsWith(a)) return true; // "poli" vs "poliklinik"
    const maxLength = Math.max(a.length, b.length);
    const tolerance = maxLength <= 8 ? 1 : maxLength <= 12 ? 2 : 3;
    return levenshtein(a, b) <= tolerance;
}

function matchesAny(queryToken: string, candidateTokens: string[]): boolean {
    return candidateTokens.some((token) => isFuzzyEqual(queryToken, token));
}

/**
 * Ambang skor minimum agar sebuah entri dianggap menjawab.
 * 2 = minimal satu kata kunci cocok di JUDUL, atau dua kata kunci di isi.
 */
const MIN_SCORE = 2;

/**
 * Cari entri pengetahuan paling relevan untuk sebuah pertanyaan.
 *
 * Aturan penilaian:
 *   - kata kunci di JUDUL  = 2 poin (sinyal kuat: judul = topik entri)
 *   - kata kunci di ISI    = 1 poin
 *
 * Aturan kelayakan (mencegah jawaban "asal nyambung"):
 *   - Bila pertanyaan punya kata TOPIK (mis. "creambath"), minimal satu kata
 *     topik WAJIB cocok. Tanpa ini, "berapa harga facial?" akan cocok ke entri
 *     "Harga Layanan" hanya karena kata "harga".
 *   - Bila pertanyaan hanya berisi kata generik (mis. "jam buka?"), minimal
 *     satu kata generik harus cocok.
 *
 * Mengembalikan `null` bila tidak ada yang layak — pemanggil yang memutuskan
 * apakah ini dihitung sebagai celah pengetahuan.
 */
export function findBestMatch(
    question: string,
    entries: KnowledgeEntry[],
): MatchResult | null {
    const queryTokens = tokenize(question);
    if (queryTokens.length === 0 || entries.length === 0) return null;

    // Pisahkan kata TOPIK dari kata GENERIK ("harga", "jam", "cara", …).
    const topicTokens = queryTokens.filter((token) => !GENERIC_WORDS.has(token));
    const genericTokens = queryTokens.filter((token) => GENERIC_WORDS.has(token));

    let best: KnowledgeEntry | null = null;
    let bestScore = 0;
    let bestMatched: string[] = [];
    let bestTopicHits = 0;
    let bestGenericHits = 0;

    for (const entry of entries) {
        const titleTokens = tokenize(entry.title);
        const contentTokens = tokenize(entry.content);
        let score = 0;
        const matched: string[] = [];
        let topicHits = 0;
        let genericHits = 0;

        for (const token of queryTokens) {
            const inTitle = matchesAny(token, titleTokens);
            const inContent = !inTitle && matchesAny(token, contentTokens);
            if (!inTitle && !inContent) continue;

            score += inTitle ? 2 : 1;
            matched.push(token);
            if (GENERIC_WORDS.has(token)) genericHits += 1;
            else topicHits += 1;
        }

        // Kelayakan: kata topik wajib cocok bila pertanyaannya punya topik.
        // Pertanyaan yang hanya berisi kata generik ("jam buka?") cukup
        // mencocokkan kata generiknya.
        const eligible =
            topicTokens.length > 0 ? topicHits >= 1 : genericHits >= 1;
        if (!eligible) continue;

        if (score > bestScore) {
            bestScore = score;
            best = entry;
            bestMatched = matched;
            bestTopicHits = topicHits;
            bestGenericHits = genericHits;
        }
    }

    if (!best || bestScore < MIN_SCORE) return null;

    // Skor maksimum teoretis = 2 × jumlah kata kunci (semua cocok di judul).
    const maxScore = queryTokens.length * 2;
    const confidence = Math.min(100, Math.round((bestScore / maxScore) * 100));

    return {
        entry: best,
        score: bestScore,
        confidence,
        matchedKeywords: Array.from(new Set(bestMatched)),
    };
}

/**
 * Pecah isi satu knowledge base menjadi entri berjudul.
 *
 * Strategi: kalau teks punya penanda judul (baris `# Judul`, `## Judul`,
 * atau baris yang diakhiri `:`), tiap bagian jadi satu entri. Kalau tidak,
 * seluruh dokumen jadi satu entri dengan judul = nama sumber.
 *
 * Ini yang membuat pencocokan kata kunci bekerja: judul memberi sinyal kuat
 * tentang topik, sehingga "jam buka" cocok ke entri berjudul "Jam Operasional"
 * walau isinya tidak memuat kata "buka".
 */
export function splitIntoEntries(
    id: number,
    sourceName: string,
    text: string,
): KnowledgeEntry[] {
    const body = (text || '').trim();
    if (!body) return [];

    const lines = body.split(/\r?\n/);
    const entries: KnowledgeEntry[] = [];
    let currentTitle: string | null = null;
    let buffer: string[] = [];

    const flush = () => {
        const content = buffer.join('\n').trim();
        if (currentTitle && content) {
            entries.push({ id, title: currentTitle, content });
        }
        buffer = [];
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            buffer.push('');
            continue;
        }

        // Judul markdown: "# Judul", "## Judul", dst.
        const heading = line.match(/^#{1,6}\s+(.+)$/);
        // Atau baris pendek yang diakhiri titik dua, mis. "Jam Operasional:"
        const colonHeading =
            !heading && line.length <= 60 && /:$/.test(line) && !/[.!?]$/.test(line) ? line : null;

        const title = heading ? heading[1].trim() : colonHeading ? line.replace(/:$/, '').trim() : null;

        if (title) {
            flush();
            currentTitle = title;
            continue;
        }

        if (!currentTitle) {
            // Teks sebelum judul pertama → jadikan bagian pembuka.
            currentTitle = sourceName || 'Informasi Umum';
        }
        buffer.push(rawLine);
    }
    flush();

    // Dokumen tanpa penanda judul sama sekali → satu entri utuh.
    if (entries.length === 0) {
        return [{ id, title: sourceName || 'Informasi Umum', content: body }];
    }

    return entries;
}
