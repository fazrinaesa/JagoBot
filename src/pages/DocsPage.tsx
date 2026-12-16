import { ArrowLeft, BookOpen, MessageSquare, Database, Play, Send, Shield, Zap, Globe, HelpCircle } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Badge, Card, PageHeader } from "../components/ui";

/**
 * Halaman Dokumentasi JagoBot.
 *
 * Sebelumnya menu "Dokumentasi JagoBot" di Pusat Bantuan hanya membuka repo
 * GitHub — pengguna UMKM tidak mendapat panduan pemakaian. Halaman ini memuat
 * panduan ringkas berbahasa Indonesia yang bisa langsung diikuti.
 */

const SECTIONS = [
  {
    icon: MessageSquare,
    title: "1. Menyiapkan Bot",
    steps: [
      "Buka menu Profil Bot, lalu isi nama bot dan gaya bahasa yang diinginkan.",
      "Tambahkan instruksi khusus bila perlu, misalnya \"Panggil saya Kak Rina\".",
      "Gunakan tombol PROJECT di header untuk menambah atau berpindah bot.",
    ],
  },
  {
    icon: Database,
    title: "2. Mengisi Knowledge Base",
    steps: [
      "Buka menu Knowledge Base.",
      "Unggah dokumen PDF/DOCX (daftar menu, harga, jam buka, alamat) atau tulis manual.",
      "Tunggu status dokumen menjadi \"ready\" sebelum dipakai menjawab.",
      "Bot hanya menjawab berdasarkan isi Knowledge Base — makin lengkap, makin fleksibel.",
    ],
  },
  {
    icon: Play,
    title: "3. Menguji di Playground",
    steps: [
      "Buka menu Playground.",
      "Ketik pertanyaan seperti pelanggan sungguhan, termasuk pertanyaan lanjutan.",
      "Gunakan tombol Reset untuk memulai percakapan baru.",
      "Jawaban yang gagal tercatat di menu Celah Pengetahuan untuk dilengkapi.",
    ],
  },
  {
    icon: Globe,
    title: "4. Memasang di Situs & Kanal Lain",
    steps: [
      "Buka menu Integrasi untuk mendapatkan potongan kode widget web.",
      "Salin kode tersebut ke situs Anda sebelum tag penutup </body>.",
      "Hubungkan bot ke Telegram lewat menu Integrasi.",
      "Setiap kanal memakai mesin jawaban yang sama dengan Playground.",
    ],
  },
  {
    icon: Shield,
    title: "5. Kuota & Langganan",
    steps: [
      "Lihat pemakaian token harian di menu Pembayaran.",
      "Kuota dihitung per hari dan direset otomatis.",
      "Unggah bukti transfer untuk mengaktifkan paket berbayar.",
    ],
  },
];

export const DocsPage = () => {
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-10">
      <button
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-neutral-600 shadow-soft transition-all hover:bg-neutral-50 hover:text-neutral-900 focus-ring dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" />
        Kembali
      </button>

      <PageHeader
        title="Dokumentasi JagoBot"
        description="Panduan singkat menyiapkan bot, mengisi knowledge, dan memasangnya di situs Anda."
        actions={<Badge variant="info"><BookOpen className="mr-1 h-3 w-3" /> Panduan Pengguna</Badge>}
      />

      <Card className="p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/20">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
              Prinsip kerja singkat
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              JagoBot menjawab pertanyaan pelanggan berdasarkan <strong>seluruh isi Knowledge Base</strong> milik
              Anda. Bot tidak mengarang di luar data tersebut: bila informasinya belum ada, bot mengatakannya
              dengan sopan dan pertanyaan itu tercatat sebagai celah pengetahuan.
            </p>
          </div>
        </div>
      </Card>

      {SECTIONS.map((section) => (
        <Card key={section.title} className="p-6">
          <div className="mb-3 flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-violet/10 text-accent-violet ring-1 ring-inset ring-accent-violet/20">
              <section.icon className="h-4.5 w-4.5" />
            </div>
            <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
              {section.title}
            </h2>
          </div>
          <ol className="space-y-2 pl-1">
            {section.steps.map((step, index) => (
              <li key={index} className="flex gap-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[11px] font-bold text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </Card>
      ))}

      <Card className="p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-orange/10 text-accent-orange ring-1 ring-inset ring-accent-orange/20">
            <HelpCircle className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
              Masih butuh bantuan?
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              Buka ikon <strong>?</strong> di kanan atas dashboard → <strong>Kirim Tiket Bantuan</strong>, atau
              hubungi tim kami lewat <strong>Chat WhatsApp Support</strong>.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
};
