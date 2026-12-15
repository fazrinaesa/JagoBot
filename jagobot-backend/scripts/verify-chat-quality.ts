/**
 * Uji perilaku inti tanpa database.
 * Jalankan: npx tsx scripts/verify-chat-quality.ts
 */
import {
    isAnswerRelevant,
    isGreetingOnly,
    looksLikeGarbage,
    looksLikeNonAnswer,
    looksLikeNotFound,
    stripNotFoundSentences,
} from '../src/lib/answerQuality';
import { findBestMatch, splitIntoEntries } from '../src/lib/knowledgeMatch';

let pass = 0;
let fail = 0;

function check(name: string, actual: any, expected: any) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) {
        pass += 1;
        console.log(`  PASS  ${name}`);
    } else {
        fail += 1;
        console.log(`  FAIL  ${name}\n        harap: ${JSON.stringify(expected)}\n        dapat: ${JSON.stringify(actual)}`);
    }
}

console.log('\n=== 1. Sapaan bukan pertanyaan (tidak boleh masuk celah) ===');
check('"halo"', isGreetingOnly('halo'), true);
check('"Halo kak!"', isGreetingOnly('Halo kak!'), true);
check('"makasih ya"', isGreetingOnly('makasih ya'), true);
check('"assalamualaikum"', isGreetingOnly('assalamualaikum'), true);
check('"halo, harga kaos berapa?"', isGreetingOnly('halo, harga kaos berapa?'), false);
check('"berapa harga kaos"', isGreetingOnly('berapa harga kaos'), false);

console.log('\n=== 2. Guard relevansi ===');
check(
    'jawaban nyambung',
    isAnswerRelevant('berapa harga kaos polos', 'Harga kaos polos kami Rp75.000 per pcs.'),
    true,
);
check(
    'jawaban meleset topik',
    isAnswerRelevant('berapa harga kaos polos', 'Kami buka setiap hari Senin sampai Sabtu.'),
    false,
);
check(
    'ditanya CARA, dijawab daftar',
    isAnswerRelevant('bagaimana cara memesan kaos', 'Kami punya kaos polos dan kaos sablon.'),
    false,
);
check(
    'ditanya CARA, dijawab langkah',
    isAnswerRelevant(
        'bagaimana cara memesan kaos',
        'Cara memesan kaos: pertama isi formulir, kedua transfer pembayaran, lalu kirim bukti.',
    ),
    true,
);

console.log('\n=== 3. Deteksi "tidak ditemukan" ===');
check(
    'mengaku belum punya info',
    looksLikeNotFound('Mohon maaf, informasi tersebut tidak ditemukan di data kami.'),
    true,
);
check(
    'jawaban normal',
    looksLikeNotFound('Harga kaos polos Rp75.000.'),
    false,
);

console.log('\n=== 4. Buang kalimat meta, isi tetap ===');
const mixed =
    'Harga kaos polos Rp75.000 dan tersedia 3 warna.\nInformasi tersebut tidak ditemukan pada dokumen kami.';
check(
    'isi dipertahankan, kalimat meta dibuang',
    stripNotFoundSentences(mixed),
    'Harga kaos polos Rp75.000 dan tersedia 3 warna.',
);

console.log('\n=== 5. Deteksi keluaran rusak ===');
check('kosong', looksLikeGarbage(''), true);
check('bocor proses berpikir', looksLikeGarbage('think> saya sedang berpikir'), true);
check(
    'baris berulang',
    looksLikeGarbage('Ini adalah baris panjang yang diulang terus menerus oleh model.\n'.repeat(4)),
    true,
);
check('jawaban wajar', looksLikeGarbage('Harga kaos polos Rp75.000.'), false);

console.log('\n=== 5b. Jawaban berisi + pertanyaan ramah di akhir (regresi nyata) ===');
check(
    'jawaban benar ditutup "Ada lagi yang bisa saya bantu?" tetap dianggap jawaban',
    looksLikeNonAnswer(
        'Halo Kak! Teh Rona buka setiap hari pukul 10.00 - 21.00 WIB. Ada lagi yang bisa saya bantu?',
    ),
    false,
);
check(
    'balasan yang isinya cuma sapaan ditolak',
    looksLikeNonAnswer(
        'Halo Kak! Senang sekali bisa ngobrol dengan Teh Esa. Ada yang bisa Asisten Teh Rona bantu hari ini?',
    ),
    true,
);
check(
    'balasan berisi daftar + pertanyaan penutup tetap dianggap jawaban',
    looksLikeNonAnswer(
        'Berikut daftar minuman: Teh Lemon Rp10.000, Teh Leci Rp12.000. Ada lagi yang bisa saya bantu?',
    ),
    false,
);

console.log('\n=== 6. Pecah knowledge jadi entri berjudul ===');
const doc = `# Jam Operasional
Kami buka Senin-Sabtu pukul 08.00-17.00.

# Harga Kaos
Kaos polos Rp75.000, kaos sablon Rp95.000.

# Pengiriman
Dikirim via JNE, estimasi 2-3 hari.`;
const entries = splitIntoEntries(1, 'Info Toko', doc);
check('jumlah entri', entries.length, 3);
check('judul entri pertama', entries[0].title, 'Jam Operasional');
check('judul entri kedua', entries[1].title, 'Harga Kaos');

console.log('\n=== 7. Pencocokan pertanyaan ===');
check(
    'cocok ke entri jam',
    findBestMatch('jam buka toko jam berapa?', entries)?.entry.title,
    'Jam Operasional',
);
check(
    'cocok ke entri harga',
    findBestMatch('harga kaos sablon berapa?', entries)?.entry.title,
    'Harga Kaos',
);
check(
    'toleran salah ketik (hrga)',
    findBestMatch('hrga kaos sablon berapa?', entries)?.entry.title,
    'Harga Kaos',
);
check(
    'tidak nyambung -> null',
    findBestMatch('apakah bisa kirim ke luar negeri antartika?', entries),
    null,
);
check(
    'knowledge kosong -> null',
    findBestMatch('harga kaos?', []),
    null,
);

console.log('\n=== 7b. Kata generik vs kata topik (regresi nyata) ===');
const salon = splitIntoEntries(
    3,
    'Info Bela Salon',
    `# Jam Operasional
Buka Senin-Sabtu 09.00-20.00.

# Harga Layanan
Potong rambut Rp50.000. Creambath Rp75.000.

# Lokasi
Jl. Sukajadi No. 12, Bandung.`,
);
check(
    'harga + topik ada -> cocok',
    findBestMatch('berapa harga creambath?', salon)?.entry.title,
    'Harga Layanan',
);
check(
    'harga + topik TIDAK ada -> null (bukan asal cocok ke Harga Layanan)',
    findBestMatch('berapa harga facial?', salon),
    null,
);
check(
    'lokasi salon tetap cocok (bukan kata generik)',
    findBestMatch('lokasi salon di mana?', salon)?.entry.title,
    'Lokasi',
);
check(
    'jam buka tetap cocok',
    findBestMatch('jam buka jam berapa?', salon)?.entry.title,
    'Jam Operasional',
);
check(
    'pertanyaan di luar topik -> null',
    findBestMatch('bisa bayar kartu kredit?', salon),
    null,
);

console.log('\n=== 8. Dokumen tanpa judul tetap jadi satu entri ===');
const plain = splitIntoEntries(2, 'Katalog', 'Kaos polos Rp75.000. Kaos sablon Rp95.000.');
check('satu entri', plain.length, 1);
check('judul = nama sumber', plain[0].title, 'Katalog');
check(
    'masih bisa dicocokkan',
    findBestMatch('harga kaos sablon', plain)?.entry.title,
    'Katalog',
);

console.log(`\n════════════════════════════════`);
console.log(`  LULUS: ${pass}   GAGAL: ${fail}`);
console.log(`════════════════════════════════\n`);
process.exit(fail === 0 ? 0 : 1);
