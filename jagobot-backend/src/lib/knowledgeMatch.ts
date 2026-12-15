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
    'tentang', 'apapun', 'mengenai',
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
    'info', 'informasi',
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
    // Kata 3 huruf (jam, jar) jangan difuzikan: beda 1 huruf = kata lain.
    if (Math.min(a.length, b.length) < 4) return false;
    const maxLength = Math.max(a.length, b.length);
    const tolerance = maxLength <= 8 ? 1 : maxLength <= 12 ? 2 : 3;
    return levenshtein(a, b) <= tolerance;
}

function matchesAny(queryToken: string, candidateTokens: string[]): boolean {
    return candidateTokens.some((token) => isFuzzyEqual(queryToken, token));
}

/**
 * Kata yang menandakan pertanyaan DAFTAR/OVERVIEW: "ada menu apa saja?",
 * "produknya apa aja?", "daftar layanan".
 *
 * Pertanyaan seperti ini tidak menyebut satu topik tertentu, sehingga
 * pencocokan per-entri selalu gagal (tidak ada entri berjudul "Menu").
 * Solusinya: gabungkan seluruh entri menjadi satu konteks daftar, lalu LLM
 * yang merangkum daftar itu. Kata kunci kelompok/item tetap ikut karena
 * judul tiap entri disertakan.
 */
const CATALOG_INTENT =
    /\b(menu|menunya|daftar|daftarnya|katalog|katalognya|produk|produknya|pilihan|pilihannya|jualan|dijual|jual|tersedia|macam|list)\b/;

/**
 * Pemicu LEMAH: "apa saja" / "apa aja".
 *
 * Tidak cukup sendirian. "pembayarannya apa saja?" juga cocok dengan pola ini,
 * tetapi yang ditanya metode pembayaran — bukan daftar menu. Karena itu pemicu
 * lemah hanya dipakai bila pertanyaannya memang menyebut topik yang ADA di
 * knowledge (mis. "ada minuman apa saja disini?").
 */
const WEAK_CATALOG_INTENT = /\bapa\s+(?:saja|aja)\b/;

/**
 * Sinonim lazim UMKM: pelanggan pakai kata Indonesia, dokumen sering pakai
 * kata Inggris. Hanya menambah token pencarian, bukan mengubah pertanyaan.
 */
const SYNONYMS: Record<string, string[]> = {
    permen: ['candy', 'gummy'],
    pesan: ['order', 'pemesanan'],
    kirim: ['delivery', 'pengiriman'],
    toko: ['shop'],
    alamat: ['lokasi'],
    lokasi: ['alamat'],
};

function expandTokens(tokens: string[]): string[] {
    const out = new Set(tokens);
    for (const token of tokens) {
        for (const synonym of SYNONYMS[token] ?? []) out.add(synonym);
    }
    return Array.from(out);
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
    const rawTokens = tokenize(question);
    if (rawTokens.length === 0 || entries.length === 0) return null;
    const queryTokens = expandTokens(rawTokens);

    const fullContext = (): string =>
        entries.map((entry) => `${entry.title}\n${entry.content}`).join('\n\n');

    // Pisahkan kata TOPIK dari kata GENERIK ("harga", "jam", "cara", …).
    const topicTokens = rawTokens.filter((token) => !GENERIC_WORDS.has(token));
    const genericTokens = rawTokens.filter((token) => GENERIC_WORDS.has(token));

    // Pertanyaan daftar/overview ("ada menu apa saja?") → seluruh isi
    // pengetahuan jadi satu konteks. Kata "menu" tidak selalu ada di teks,
    // jadi pencocokan per entri pasti gagal untuk pertanyaan seperti ini.
    const normalized = normalize(question);
    const catalogWord = normalized.match(CATALOG_INTENT)?.[1];
    if (catalogWord) {
        return {
            entry: { id: entries[0].id, title: 'Daftar lengkap', content: fullContext() },
            score: queryTokens.length * 2,
            confidence: 100,
            matchedKeywords: [catalogWord],
        };
    }

    /**
     * "apa saja" saja tidak cukup (lihat WEAK_CATALOG_INTENT). Hanya dianggap
     * pertanyaan daftar bila ada kata topik yang benar-benar dikenal knowledge,
     * mis. "ada minuman apa saja disini?" → "minuman" ada di judul entri.
     */
    if (WEAK_CATALOG_INTENT.test(normalized) && topicTokens.length > 0) {
        const allTokens = tokenize(fullContext());
        const topicHit = topicTokens.some((token) => matchesAny(token, allTokens));
        if (topicHit) {
            return {
                entry: { id: entries[0].id, title: 'Daftar lengkap', content: fullContext() },
                score: queryTokens.length * 2,
                confidence: 100,
                matchedKeywords: ['apa saja'],
            };
        }
    }

    let best: KnowledgeEntry | null = null;
    let bestScore = 0;
    let bestMatched: string[] = [];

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
        }
    }

    // Entri tunggal dipakai hanya bila skornya meyakinkan (>= separuh bobot
    // kata kunci). Kalau tidak, kirim SELURUH isi pengetahuan ke LLM seperti
    // perilaku lama saat dokumen masih satu entri utuh: pemecahan entri hanya
    // untuk penelusuran, bukan untuk mempersempit ingatan bot.
    const trusted =
        best !== null &&
        bestScore >= MIN_SCORE &&
        (entries.length === 1 || bestMatched.length * 2 >= rawTokens.length);
    if (trusted && best) {
        return {
            entry: best,
            score: bestScore,
            confidence: Math.min(100, Math.round((bestScore / (queryTokens.length * 2)) * 100)),
            matchedKeywords: Array.from(new Set(bestMatched)),
        };
    }

    const wholeTokens = tokenize(fullContext());
    const hits = queryTokens.filter((token) => matchesAny(token, wholeTokens));
    const nonGenericHits = hits.filter((token) => !GENERIC_WORDS.has(token));
    const genericOnly = topicTokens.length === 0;
    const usefulWhole = genericOnly
        ? genericTokens.length > 0 || hits.length > 0
        : nonGenericHits.length > 0 &&
          (genericTokens.length > 0 || hits.length * 3 >= queryTokens.length);
    if (!usefulWhole) return null;

    return {
        entry: { id: entries[0].id, title: 'Isi pengetahuan lengkap', content: fullContext() },
        score: Math.max(1, hits.length),
        confidence: Math.round((hits.length / queryTokens.length) * 100),
        matchedKeywords: hits,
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
/**
 * Baris pendek tanpa tanda baca akhir yang lazim jadi JUDUL di dokumen hasil
 * ekstraksi PDF/DOCX ("Minuman", "Jam Operasional", "Hidangan utama").
 *
 * Kenapa perlu: PDF sering kehilangan penanda judul, jadi baris heading datang
 * sebagai teks biasa tanpa `#` dan tanpa titik dua. Tanpa deteksi ini seluruh
 * dokumen jatuh menjadi SATU entri berjudul nama file, kata kunci judul tidak
 * pernah dipakai, dan pertanyaan seperti "menu minuman apa saja?" gagal walau
 * daftarnya ada di dokumen.
 *
 * Sengaja konservatif: mengandung angka (harga) atau tanda baca akhir kalimat
 * berarti baris ISI, bukan judul.
 */
function isPlainHeadingLine(line: string): boolean {
    if (line.length > 40) return false;
    if (/\d/.test(line)) return false;
    // Tanda baca di mana pun menandakan kalimat/daftar, bukan judul.
    if (/[.,;:!?"'()[\]]/.test(line)) return false;
    return line.split(/\s+/).length <= 5;
}

/**
 * PDF kadang menyimpan judul dengan huruf berjarak ("R E S T O R A N"), sehingga
 * tiap huruf menjadi token satu huruf yang dibuang oleh tokenizer. Akibatnya
 * baris itu hilang dari pencocokan dan menyisakan entri sampah.
 *
 * Spasi ganda dipakai sebagai batas kata; bila seluruh baris hanya huruf
 * tunggal berpemisah spasi tunggal, huruf digabung tanpa spasi.
 */
function collapseSpacedLetters(text: string): string {
    return text
        .split(/\r?\n/)
        .map((line) => {
            const groups = line.split(/\s{2,}|\t+/).filter(Boolean);
            const singleLetter = (part: string) => /^(?:[A-Za-z] )*[A-Za-z]$/.test(part);
            if (groups.length >= 2 && groups.every(singleLetter)) {
                return groups.map((part) => part.replace(/\s+/g, '')).join(' ');
            }
            const tokens = line.trim().split(/\s+/).filter(Boolean);
            if (tokens.length >= 4 && tokens.every((token) => token.length === 1)) {
                return tokens.join('');
            }
            return line;
        })
        .join('\n');
}

/**
 * PDF kadang menaruh huruf/ bullet sebagai awalan judul kelompok
 * ("n CLASSIC CANDY", "o GIFT BOX & PARTY PACK"). Awalan satu huruf kecil
 * diikuti baris HURUF KAPITAL dibuang supaya judul kelompoknya terbaca apa adanya.
 */
function stripBulletPrefix(line: string): string {
    const match = line.match(/^[a-z•●▪◦·–-]\s+(.+)$/);
    if (!match) return line;
    const rest = match[1].trim();
    return /^[A-Z0-9&\s]+$/.test(rest) ? rest : line;
}

export function splitIntoEntries(
    id: number,
    sourceName: string,
    text: string,
): KnowledgeEntry[] {
    const body = collapseSpacedLetters((text || '').trim());
    if (!body) return [];

    const lines = body.split(/\r?\n/);
    const entries: KnowledgeEntry[] = [];
    let currentTitle: string | null = null;
    let group: string | null = null;
    let buffer: string[] = [];

    const flush = () => {
        const content = buffer.join('\n').trim();
        if (currentTitle && content) {
            // Judul HURUF KAPITAL (mis. "DELIVERY & ORDER") adalah judul bagian
            // sendiri, bukan item di bawah kelompok sebelumnya.
            const isSectionTitle = /^[A-Z0-9&\s]+$/.test(currentTitle);
            const title =
                group && group !== currentTitle && !isSectionTitle
                    ? `${group}: ${currentTitle}`
                    : currentTitle;
            entries.push({ id, title, content });
        } else if (currentTitle) {
            // Judul tanpa isi = judul kelompok ("CLASSIC CANDY", "GIFT BOX & PARTY PACK").
            // Judul ini dipakai sebagai awalan judul item di bawahnya supaya kata
            // kunci kelompok ("classic candy") ikut cocok ke item-itemnya.
            group = currentTitle;
        }
        buffer = [];
    };

    for (const rawLine of lines) {
        const line = stripBulletPrefix(rawLine.trim());
        if (!line) {
            buffer.push('');
            continue;
        }

        // Judul markdown: "# Judul", "## Judul", dst.
        const heading = line.match(/^#{1,6}\s+(.+)$/);
        // Atau baris pendek yang diakhiri titik dua, mis. "Jam Operasional:"
        const colonHeading =
            !heading && line.length <= 60 && /:$/.test(line) && !/[.!?]$/.test(line) ? line : null;
        // Atau baris pendek biasa tanpa tanda baca — judul hasil ekstraksi PDF.
        const plainHeading =
            !heading && !colonHeading && isPlainHeadingLine(line) ? line : null;

        const title = heading
            ? heading[1].trim()
            : colonHeading
                ? line.replace(/:$/, '').trim()
                : plainHeading
                    ? line
                    : null;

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
