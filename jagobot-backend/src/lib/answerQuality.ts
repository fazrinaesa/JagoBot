/**
 * Guard kualitas jawaban chatbot.
 *
 * Kenapa ini ada: sebelumnya JagoBot menyerahkan segalanya ke LLM. Kalau LLM
 * menjawab ngawur atau mengarang, tidak ada yang menghalangi. Tiga pemeriksaan
 * di sini murah dan deterministik (tanpa panggilan LLM tambahan):
 *
 *   1. `isAnswerRelevant`  — jawaban memuat topik pertanyaan?
 *   2. `looksLikeGarbage`  — keluarannya rusak (loop, bocor proses berpikir)?
 *   3. `looksLikeNotFound` — jawaban mengaku tidak punya informasinya?
 *
 * Semua fungsi murni: tidak menyentuh DB, mudah diuji.
 */

/**
 * Kata fungsi yang diabaikan saat mengambil kata kunci pertanyaan.
 * Tanpa ini, "berapa harga kaos?" akan dianggap cocok dengan jawaban apa pun
 * yang kebetulan memuat kata "berapa" atau "harga".
 */
const STOPWORDS = new Set([
    'yang', 'untuk', 'dengan', 'dari', 'pada', 'adalah', 'akan', 'atau', 'juga',
    'dalam', 'ini', 'itu', 'saya', 'kami', 'kita', 'anda', 'bisa', 'dapat',
    'boleh', 'apakah', 'bagaimana', 'gimana', 'berapa', 'kapan', 'dimana',
    'mana', 'apa', 'ada', 'tidak', 'belum', 'sudah', 'masih', 'mohon', 'tolong',
    'mau', 'ingin', 'perlu', 'harus', 'kalau', 'jika', 'bila', 'oleh', 'sebagai',
    'agar', 'supaya', 'karena', 'tetapi', 'tapi', 'namun', 'serta', 'para',
    'nya', 'pun', 'sih', 'ya', 'kah', 'lah', 'min', 'admin', 'kak', 'pak', 'bu',
    'bapak', 'ibu', 'halo', 'hai', 'selamat', 'pagi', 'siang', 'sore', 'malam',
    'terima', 'kasih', 'thanks', 'saja', 'aja', 'dong', 'deh', 'yah', 'nih',
    'tuh', 'kok', 'yaa', 'gan', 'sis', 'bro', 'bang', 'mas', 'mbak', 'kak',
    'the', 'and', 'for', 'with', 'from', 'this', 'that', 'you', 'your', 'are',
    'was', 'were', 'have', 'has', 'can', 'could', 'would',
    // Kata pengisi percakapan: bukan topik, jadi tidak boleh dianggap kata
    // kunci yang wajib muncul di jawaban ("ada minuman apa saja disini?").
    'disini', 'sini', 'situ', 'sana', 'gitu', 'gini', 'begini', 'begitu',
    'euy', 'yuk', 'deh', 'gak', 'nggak', 'kalo', 'kalau', 'emang', 'memang',
    'banget', 'sekali', 'sama', 'ama', 'buat', 'tentang', 'soal', 'punya',
    'punyanya', 'adakah', 'kasih', 'tau', 'tahu', 'minta', 'tolongin',
]);

/** Ambil kata kunci bermakna (>= 4 huruf, bukan stopword). */
export function keywords(text: string): string[] {
    return (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 4 && !STOPWORDS.has(word));
}

/**
 * Pertanyaan yang menanyakan PROSEDUR, bukan daftar/definisi.
 *
 * Kasus nyata: pelanggan bertanya "bagaimana cara daftar?" lalu dijawab daftar
 * produk. Topiknya benar, tetapi maksudnya tidak terjawab.
 */
const PROCEDURE_QUESTION =
    /\b(cara|bagaimana|gimana|bgmn|langkah|langkahnya|prosedur|prosedurnya|alur|tahapan|syarat|persyaratan|ketentuan|registrasi|mendaftar|daftar)\b/i;

/**
 * Penanda bahwa jawaban benar-benar menjelaskan langkah.
 * Sengaja memuat kata kerja & benda khas layanan, bukan kata umum.
 */
const PROCEDURE_MARKERS =
    /\b(mendatangi|datang ke|datang langsung|membawa|bawalah|siapkan|menyiapkan|loket|pendaftaran|mendaftar|registrasi|antre|antrian|nomor antre|formulir|mengisi|ktp|kartu identitas|kartu keluarga|rujukan|aplikasi|online|jam pendaftaran|poli tujuan|petugas|verifikasi|pembayaran|bayar|konfirmasi|hubungi|whatsapp|telepon|transfer|kirim|unggah|upload|isi form|langkah pertama|pertama,|kedua,|ketiga,)\b/i;

/** True bila pertanyaan meminta penjelasan langkah/prosedur. */
export function isProcedureQuestion(question: string): boolean {
    return PROCEDURE_QUESTION.test(question || '');
}

/** True bila jawaban memuat minimal satu penanda langkah/prosedur. */
export function hasProcedureSteps(answer: string): boolean {
    return PROCEDURE_MARKERS.test(answer || '');
}

/**
 * Kata tanya yang jawabannya wajar berupa ANGKA saja.
 * "kalau yang sablon berapa?" → "Rp95.000" adalah jawaban yang BENAR walau
 * tidak mengulang kata "kaos" atau "sablon".
 */
const QUANTITY_QUESTION = /\b(berapa|harga|harganya|biaya|tarif|ongkir|ongkos|diskon|promo|stok|sisa|ukuran|berat)\b/i;

/** Jawaban yang berisi nominal/angka — bukti kuat bahwa ia menjawab. */
const HAS_NUMBER = /(\d{2,}|rp\s?\d)/i;

/**
 * Apakah jawaban dianggap menjawab pertanyaan?
 *
 * Aturan:
 * - Kata kunci topik harus muncul di jawaban (minimal separuh, atau satu-satunya).
 * - Bila pertanyaan berbentuk "bagaimana cara…", jawaban WAJIB memuat penanda
 *   langkah. Daftar harga saja tidak dianggap menjawab.
 * - PENGECUALIAN PENTING: pertanyaan kuantitas ("berapa", "harga") yang dijawab
 *   dengan ANGKA dianggap relevan. Tanpa ini, jawaban benar seperti "Rp95.000"
 *   ikut terbuang dan pertanyaan yang sebenarnya terjawab malah tercatat sebagai
 *   celah pengetahuan (bug ini tertangkap uji E2E).
 *
 * Pertanyaan yang terlalu umum (tanpa kata kunci) selalu lolos — lebih baik
 * membiarkan jawaban lewat daripada memblokir sapaan.
 */
export function isAnswerRelevant(
    question: string,
    answer: string,
    groundTruth?: string,
): boolean {
    const q = keywords(question);
    if (q.length === 0) return true;

    const answerWords = keywords(answer);
    if (answerWords.length === 0) {
        // Jawaban bisa jadi hanya nominal ("Rp95.000") — tetap jawaban sah.
        return QUANTITY_QUESTION.test(question) && HAS_NUMBER.test(answer);
    }
    const set = new Set(answerWords);

    // Cocokkan juga bentuk berimbuhan: "poli" vs "poliklinik" dianggap sama.
    const isHit = (word: string): boolean =>
        set.has(word) ||
        answerWords.some((candidate) => candidate.startsWith(word) || word.startsWith(candidate));

    const hit = q.filter((word) => isHit(word)).length;
    const topicMatch = q.length === 1 ? hit === 1 : hit >= Math.ceil(q.length / 2);

    /**
     * Jawaban yang memakai kata-kata dari ENTRI KNOWLEDGE yang cocok tetap sah
     * walau pertanyaannya memakai kata lain.
     *
     * Kasus nyata: pelanggan bertanya "ada menu minuman apa di restoran ini?",
     * entri yang cocok berjudul "Minuman", dan jawaban benar berbunyi
     * "Es Cendol Rp22.000, Jus Jeruk…". Kata "menu"/"minuman"/"restoran" tidak
     * diulang, jadi guard lama membuang jawaban benar itu dan pelanggan
     * menerima pesan "belum punya informasi" padahal datanya ADA.
     * Kecocokan entri sudah dijamin findBestMatch, jadi jawaban yang bersumber
     * dari entri itu memang menjawab topiknya.
     */
    const groundWords = keywords(groundTruth || '');
    const sharedGroundWords = groundWords.filter((word) => set.has(word)).length;
    const groundedInKnowledge =
        sharedGroundWords > 0 && sharedGroundWords / answerWords.length >= 0.25;

    if (isProcedureQuestion(question)) {
        return (topicMatch || groundedInKnowledge) && hasProcedureSteps(answer);
    }

    // Pertanyaan kuantitas + jawaban bernominal → sah walau kata kuncinya tidak diulang.
    if (!topicMatch && QUANTITY_QUESTION.test(question) && HAS_NUMBER.test(answer)) {
        return true;
    }

    return topicMatch || groundedInKnowledge;
}

/**
 * Frasa yang menandakan bot TIDAK benar-benar punya jawabannya.
 *
 * Penting: pola ini dipakai untuk MENANDAI kegagalan, bukan untuk membuang
 * seluruh jawaban. Satu kalimat meta di akhir jawaban yang isinya berguna tidak
 * boleh menggugurkan jawaban itu — lihat `stripNotFoundSentences`.
 */
const NOT_FOUND_PATTERNS: RegExp[] = [
    /\binformasi[^.\n]{0,60}tidak\s+(ditemukan|tersedia|ada)/i,
    /\btidak\s+(ditemukan|tersedia|ada|memiliki|memuat)\b[^.\n]{0,60}\b(informasi|info|konteks)\b/i,
    /\btidak\s+ada\s+dalam\b/i,
    /\btidak\s+ada\s+(info|informasi|sumber|data|dokumen|materi)\b/i,
    /\bbelum\s+(ada|memiliki|memuat|tersedia)\b[^.\n]{0,60}\b(informasi|info|data|dokumen|materi|konteks|basis)\b/i,
    /\bnot\s+found\b/i,
    /\bno\s+(relevant\s+)?(information|data|source)\b/i,
    /\bno\s+retrieved\s+source\b/i,
];

/** True bila jawaban mengaku tidak punya informasinya. */
export function looksLikeNotFound(answer: string): boolean {
    return NOT_FOUND_PATTERNS.some((pattern) => pattern.test(answer || ''));
}

/**
 * True bila "jawaban" cuma sapaan / balik bertanya tanpa isi.
 *
 * Kasus nyata 1: pertanyaan "ada menu apa saja?" dijawab
 * "Assalamualaikum. Apakah ada informasi mengenai menu yang ingin Anda
 * ketahui?" — lolos guard karena memuat kata "menu", tetapi pelanggan tidak
 * dapat informasi apa pun.
 *
 * Kasus nyata 2 (kebalikannya, penting): jawaban BENAR sering ditutup
 * pertanyaan ramah, mis. "Teh Rona buka setiap hari pukul 10.00 – 21.00 WIB.
 * Ada lagi yang bisa saya bantu?" Versi lama membuang jawaban itu hanya karena
 * kalimat terakhirnya bertanya. Karena itu kalimat tanya dibuang dulu, dan
 * jawaban dianggap berisi bila masih ada pernyataan bernominal atau beberapa
 * kata isi.
 */
export function looksLikeNonAnswer(answer: string): boolean {
    const text = (answer || '').trim();
    if (!text) return true;

    // Buang emoji/tanda baca di ujung supaya "…bantu? 😊" tetap terdeteksi "?".
    const trimEnd = (value: string): string => value.replace(/[^A-Za-z0-9?.!]+$/g, '').trim();

    /**
     * Kalimat "basa-basi": sapaan, tawaran bantuan, permintaan maaf pembuka.
     * Kalimat seperti ini TIDAK dihitung sebagai isi jawaban — kalau seluruh
     * balasan hanya berisi ini, pelanggan tidak mendapat informasi apa pun.
     */
    const SMALLTALK =
        /(^|\b)(halo|hai|assalamu'?alaikum|wa'?alaikum\s*salam|selamat\s+(datang|pagi|siang|sore|malam)|senang\s+(sekali\s+)?(bisa\s+)?(ngobrol|berbincang|membantu|melayani)|ada\s+(lagi\s+)?yang\s+bisa\s+.{0,40}\b(bantu|bantuannya)|terima\s+kasih|semoga\s+(membantu|bermanfaat)|silakan\s+(tanya|hubungi|sampaikan|kabari)|jangan\s+ragu)/i;

    const sentences = text
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => trimEnd(sentence))
        .filter(Boolean);

    const content = sentences.filter((sentence) => !sentence.endsWith('?') && !SMALLTALK.test(sentence));
    const contentWords = content
        .join(' ')
        .split(/\s+/)
        .filter((word) => word.length >= 3).length;
    const hasNumbers = /\d/.test(content.join(' '));

    // Ada pernyataan berisi (minimal 4 kata atau memuat angka) → ini jawaban.
    if (contentWords >= 4 || hasNumbers) return false;

    // Sisanya hanya sapaan / tawaran bantuan / balik bertanya.
    const stripped = trimEnd(
        text.replace(/^(assalamu'?alaikum|wa'?alaikum\s*salam|halo|hai|selamat\s+\w+)[\s.!]*/i, ''),
    );
    if (!stripped) return true;
    const wordCount = stripped.split(/\s+/).filter(Boolean).length;
    if (stripped.endsWith('?') && wordCount <= 25) return true;
    return /(apakah|adakah)\s+[^?]{0,60}\b(ingin\s+(anda\s+)?(ketahui|tanyakan)|yang\s+(ingin\s+)?anda\s+tanyakan)/i.test(text);
}

/**
 * Buang KALIMAT "…tidak ditemukan…" saja, bukan seluruh jawaban.
 *
 * Kasus nyata: jawaban lengkap dan benar, tetapi menyisipkan satu kalimat
 * penutup "informasi tersebut tidak ditemukan". Versi lama membuang seluruh
 * jawaban karena satu kalimat itu; sekarang hanya kalimat meta yang dibuang.
 */
export function stripNotFoundSentences(answer: string): string {
    return (answer || '')
        .split(/\r?\n/)
        .map((line) =>
            line
                .split(/(?<=[.!?])\s+/)
                .filter((sentence) => !NOT_FOUND_PATTERNS.some((pattern) => pattern.test(sentence)))
                .join(' ')
                .trim(),
        )
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** Jejak proses berpikir model yang bocor ke jawaban. */
const THINKING_LEAK = /(?:<\/?[a-z]*:think>|<mm:[a-z]*>|:think>|^\s*think>|<\/?think>)/im;

/**
 * Batas panjang "wajar" balasan bot.
 *
 * Jawaban sah bisa panjang (daftar harga, ketentuan), jadi batasnya longgar.
 * Jawaban rusak tetap tertangkap lewat `looksRepetitive`.
 */
const MAX_SANE_LENGTH = 6000;

/** Panjang minimum baris yang dihitung sebagai blok bermakna. */
const REPEAT_MIN_LINE_CHARS = 40;
/** Berapa kali baris identik boleh muncul sebelum dianggap loop. */
const REPEAT_MAX_LINE_OCCURRENCES = 3;

/** Jawaban yang mengulang blok identik menandakan model terjebak loop. */
function looksRepetitive(answer: string): boolean {
    const occurrences = new Map<string, number>();
    for (const rawLine of answer.split('\n')) {
        const line = rawLine.trim();
        if (line.length < REPEAT_MIN_LINE_CHARS) continue;
        const count = (occurrences.get(line) ?? 0) + 1;
        if (count >= REPEAT_MAX_LINE_OCCURRENCES) return true;
        occurrences.set(line, count);
    }

    const half = Math.floor(answer.length / 2);
    if (half < 200) return false;
    return answer.slice(0, half).trim() === answer.slice(half).trim();
}

/** True bila keluaran LLM rusak dan sebaiknya tidak ditampilkan. */
export function looksLikeGarbage(answer: string): boolean {
    if (!answer || !answer.trim()) return true;
    if (THINKING_LEAK.test(answer)) return true;
    return looksRepetitive(answer) || answer.length > MAX_SANE_LENGTH;
}

/**
 * Sapaan / ucapan terima kasih murni.
 *
 * Ini BUKAN pertanyaan, jadi tidak perlu dicocokkan dengan pengetahuan dan
 * tidak boleh dicatat sebagai "celah pengetahuan". Kalau dicatat, dashboard
 * akan penuh "halo", "makasih" yang bukan masalah sama sekali.
 */
const GREETING_PATTERN =
    /^(halo|hallo|hai|hi|hey|hei|selamat\s+(pagi|siang|sore|malam)|assalamu|salam|pagi|siang|sore|malam|tes|test|p|ping|min|kak|admin|permisi|makasih|terima\s*kasih|thanks|thank\s*you|thx|oke|ok|siap|baik|ya|iya|sip|mantap|wow|keren)[\s!.,?]*$/i;

/**
 * True bila pesan hanyalah sapaan/terima kasih tanpa pertanyaan.
 * Pesan seperti "halo, harga kaos berapa?" TIDAK termasuk (ada pertanyaan).
 */
export function isGreetingOnly(text: string): boolean {
    const trimmed = (text || '').trim();
    if (!trimmed) return true;
    if (GREETING_PATTERN.test(trimmed)) return true;

    // Sapaan berderet, mis. "halo kak", "hai min selamat pagi"
    const words = trimmed
        .toLowerCase()
        .replace(/[^a-z\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return true;
    const greetingWords = new Set([
        'halo', 'hallo', 'hai', 'hi', 'hey', 'hei', 'selamat', 'pagi', 'siang',
        'sore', 'malam', 'assalamualaikum', 'salam', 'tes', 'test', 'p', 'ping',
        'min', 'kak', 'admin', 'permisi', 'makasih', 'terima', 'kasih', 'thanks',
        'thank', 'you', 'thx', 'oke', 'ok', 'siap', 'baik', 'ya', 'iya', 'sip',
        'mantap', 'wow', 'keren', 'bang', 'mas', 'mbak', 'pak', 'bu', 'bapak', 'ibu',
    ]);
    return words.every((word) => greetingWords.has(word));
}
