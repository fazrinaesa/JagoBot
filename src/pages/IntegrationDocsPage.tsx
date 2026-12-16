import {
  ArrowLeft,
  Globe,
  Send,
  MessageSquare,
  Code,
  ExternalLink,
  Shield,
  Zap,
  AlertTriangle,
  Database,
  Plug,
  ListChecks,
  Gauge,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Card, PageHeader } from "../components/ui";

/**
 * Dokumentasi Integrasi JagoBot.
 *
 * Tujuan halaman ini: menjawab "Butuh bantuan integrasi?" di halaman Integrasi
 * yang sebelumnya hanya mengarah ke `#` (tidak ke mana-mana). Isinya mengikuti
 * perilaku kode yang benar-benar ada: widget web lewat /widget/jagobot.js,
 * Telegram lewat webhook, dan syarat langganan/kuota.
 */

const CHANNELS = [
  {
    icon: Globe,
    name: "Website Widget",
    status: { variant: "success" as const, label: "Tersedia" },
    desc: "Tempel satu baris kode di situs Anda. Tombol chat bulat muncul di kanan bawah.",
  },
  {
    icon: Send,
    name: "Telegram Bot",
    status: { variant: "success" as const, label: "Tersedia (perlu paket)" },
    desc: "Hubungkan bot Telegram pribadi lewat token @BotFather.",
  },
  {
    icon: MessageSquare,
    name: "WhatsApp Business",
    status: { variant: "warning" as const, label: "Belum aktif" },
    desc: "Tombol Hubungkan WhatsApp belum terhubung ke backend — belum bisa dipakai.",
  },
  {
    icon: Plug,
    name: "Discord",
    status: { variant: "neutral" as const, label: "Segera hadir" },
    desc: "Masih dalam pengembangan.",
  },
];

const WIDGET_ATTRIBUTES = [
  {
    attr: "data-bot-id",
    required: true,
    desc: "ID bot yang melayani chat. Ambil dari halaman Integrasi (kotak \"Bot ID Teridentifikasi\").",
  },
  {
    attr: "data-api",
    required: false,
    desc: "Opsional. Menimpa alamat backend bila widget di-host terpisah, mis. https://jagobot.jagoai.dev",
  },
];

const TROUBLESHOOTING = [
  {
    problem: "Widget tidak muncul sama sekali",
    cause: "Atribut data-bot-id hilang, atau skrip tidak terpasang di halaman.",
    fix: "Buka Console browser (F12). Bila muncul \"Atribut data-bot-id tidak ditemukan\", perbaiki snippet dan pastikan skrip ada sebelum </body>.",
  },
  {
    problem: "Chat dibalas \"Langganan belum aktif\" (HTTP 402)",
    cause: "Akun belum punya paket berjalan, atau pembayaran masih menunggu verifikasi.",
    fix: "Selesaikan pembayaran di menu Pembayaran. Widget publik hanya melayani bila paket aktif.",
  },
  {
    problem: "Chat dibalas \"Kuota token harian telah habis\" (HTTP 429)",
    cause: "Pemakaian token hari ini sudah mencapai batas paket.",
    fix: "Tunggu reset otomatis besok, atau upgrade paket untuk kuota lebih besar.",
  },
  {
    problem: "Bot membalas \"Bot tidak ditemukan\" (HTTP 404)",
    cause: "data-bot-id bukan milik bot yang masih ada.",
    fix: "Salin ulang snippet dari halaman Integrasi agar ID-nya sesuai project aktif.",
  },
  {
    problem: "Jawaban di widget berbeda dari Playground",
    cause: "Keduanya memakai mesin yang sama (chatEngine), tetapi riwayat percakapan berbeda.",
    fix: "Widget menyimpan sesi per browser (localStorage). Tekan Reset di Playground agar riwayatnya sebanding.",
  },
];

export const IntegrationDocsPage = () => {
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
        title="Dokumentasi Integrasi"
        description="Panduan memasang JagoBot di website dan menghubungkan kanal chat."
        actions={
          <Badge variant="info">
            <Code className="mr-1 h-3 w-3" /> Panduan Teknis
          </Badge>
        }
      />

      <Card className="p-6">
        <div className="mb-4 flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/20">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
              Satu bot, banyak kanal
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              Playground, widget website, dan Telegram memakai mesin jawaban yang sama, jadi perilaku bot
              konsisten di semua kanal. Yang berbeda hanya cara pelanggan mengirim pesan.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {CHANNELS.map((channel) => (
            <div
              key={channel.name}
              className="flex items-start gap-3 rounded-2xl border border-border-subtle bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/40"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                <channel.icon className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-neutral-900 dark:text-white">{channel.name}</p>
                  <Badge variant={channel.status.variant}>{channel.status.label}</Badge>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  {channel.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* ── Widget Website ── */}
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/20">
            <Globe className="h-4.5 w-4.5" />
          </div>
          <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            1. Memasang Widget di Website
          </h2>
        </div>

        <ol className="space-y-2.5">
          {[
            "Buka menu Integrasi, lalu pilih project di dropdown PROJECT (kanan atas).",
            "Di kartu Website Widget, klik Ambil Kode Widget lalu salin snippet yang muncul.",
            "Tempel snippet tepat sebelum tag penutup </body> di file HTML utama situs Anda (index.html, template WordPress, atau layout aplikasi).",
            "Buka situs Anda, lalu klik tombol bulat di kanan bawah. Kotak chat akan terbuka.",
            "Kirim pertanyaan uji, mis. \"ada menu apa saja?\" — jawabannya harus sama dengan di Playground.",
          ].map((step, index) => (
            <li key={index} className="flex gap-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[11px] font-bold text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <div className="mt-5">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
            Bentuk snippet
          </p>
          <div className="overflow-x-auto rounded-xl border border-neutral-700 bg-neutral-950 p-4 font-mono text-[11px] leading-relaxed text-accent-blue-light">
            <pre className="whitespace-pre-wrap break-all">
{`<script
  src="https://jagobot.jagoai.dev/widget/jagobot.js"
  data-bot-id="<BOT_ID_ANDA>"></script>`}
            </pre>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
            Ganti <code className="font-mono text-accent-blue dark:text-accent-blue-light">&lt;BOT_ID_ANDA&gt;</code>{" "}
            dengan angka dari kotak &quot;Bot ID Teridentifikasi&quot;. Alamat <code className="font-mono">src</code>{" "}
            mengikuti domain backend yang menyajikan widget — bila Anda membuka dari lokal, alamatnya{" "}
            <code className="font-mono">http://localhost:5000/widget/jagobot.js</code>.
          </p>
        </div>

        <div className="mt-5">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
            Atribut yang dikenali
          </p>
          <div className="overflow-hidden rounded-2xl border border-border-subtle dark:border-neutral-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60">
                <tr>
                  <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Atribut</th>
                  <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Wajib</th>
                  <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {WIDGET_ATTRIBUTES.map((item) => (
                  <tr key={item.attr} className="border-t border-border-subtle dark:border-neutral-800">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-accent-blue dark:text-accent-blue-light">
                      {item.attr}
                    </td>
                    <td className="px-4 py-2.5">
                      {item.required ? (
                        <Badge variant="danger">Wajib</Badge>
                      ) : (
                        <Badge variant="neutral">Opsional</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {item.desc}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-accent-blue/20 bg-accent-blue/5 p-4">
          <Shield className="mt-0.5 h-4.5 w-4.5 shrink-0 text-accent-blue dark:text-accent-blue-light" />
          <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
            <strong>Keamanan:</strong> endpoint publik widget tidak memakai token pelanggan — ia hanya butuh{" "}
            <code className="font-mono">botId</code>. Jangan bagikan ID bot Anda ke pihak yang tidak
            berkepentingan, dan pastikan hanya domain Anda yang memasang snippet tersebut.
          </p>
        </div>
      </Card>

      {/* ── Telegram ── */}
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-teal/10 text-accent-teal ring-1 ring-inset ring-accent-teal/20">
            <Send className="h-4.5 w-4.5" />
          </div>
          <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            2. Menghubungkan Telegram Bot
          </h2>
        </div>

        <ol className="space-y-2.5">
          {[
            "Buka @BotFather di Telegram, kirim /newbot, ikuti langkahnya sampai mendapat token berbentuk 123456:ABC-DEF...",
            "Pastikan akun Anda punya paket yang memuat kanal Telegram (paket Telegram atau Combo WhatsApp + Telegram).",
            "Di menu Integrasi, tempel token pada kolom Token dari @BotFather, lalu klik Hubungkan Telegram.",
            "Setelah berhasil, kartu akan menampilkan @username bot dan tombol Putuskan Telegram.",
            "Kirim pesan ke bot Telegram Anda — balasannya berasal dari knowledge bot yang sama.",
          ].map((step, index) => (
            <li key={index} className="flex gap-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[11px] font-bold text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-accent-orange/20 bg-accent-orange/5 p-4">
          <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-accent-orange" />
          <div className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
            <p className="font-bold text-neutral-800 dark:text-neutral-100">Syarat yang sering terlewat</p>
            <ul className="mt-1.5 list-inside list-disc space-y-1">
              <li>
                Backend <strong>tidak wajib</strong> punya URL publik. Bila{" "}
                <code className="font-mono">TELEGRAM_WEBHOOK_BASE_URL</code> belum diset, bot otomatis memakai
                mode <strong>polling</strong> (<code className="font-mono">getUpdates</code>) — cara resmi
                Telegram untuk server tanpa domain publik. Bila URL HTTPS tersedia, sistem memakai webhook.
              </li>
              <li>
                Token disimpan terenkripsi dan tidak ditampilkan kembali. Untuk menggantinya, putuskan
                koneksi lalu hubungkan ulang.
              </li>
              <li>Telegram memakai jalur yang sama dengan widget, jadi kuota token harian ikut terpakai.</li>
              <li>
                Bila token salah, pesan error akan menyebut alasannya dari Telegram (mis.{" "}
                <code className="font-mono">Unauthorized</code>) — bukan lagi pesan webhook yang membingungkan.
              </li>
            </ul>
          </div>
        </div>
      </Card>

      {/* ── WhatsApp ── */}
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-green/10 text-accent-green ring-1 ring-inset ring-accent-green/20">
            <MessageSquare className="h-4.5 w-4.5" />
          </div>
          <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            3. WhatsApp Business
          </h2>
          <Badge variant="warning">Belum aktif</Badge>
        </div>

        <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          Integrasi WhatsApp <strong>belum tersedia</strong> pada versi ini: tombol{" "}
          <em>Hubungkan WhatsApp</em> di halaman Integrasi belum terhubung ke backend, sehingga menekannya
          belum melakukan apa pun. Paket WhatsApp memang sudah ada di halaman Pembayaran, tetapi kanal
          WhatsApp belum bisa menerima pesan.
        </p>

        <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          Untuk sementara, gunakan <strong>Website Widget</strong> atau <strong>Telegram Bot</strong>.
          Bila Anda butuh WhatsApp segera, kirim tiket lewat ikon <strong>?</strong> di kanan atas
          dashboard agar kebutuhan Anda tercatat.
        </p>
      </Card>

      {/* ── Kuota & langganan ── */}
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-violet/10 text-accent-violet ring-1 ring-inset ring-accent-violet/20">
            <Gauge className="h-4.5 w-4.5" />
          </div>
          <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            4. Syarat Langganan & Kuota
          </h2>
        </div>

        <p className="mb-4 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          Semua kanal publik digerbangi langganan aktif dan kuota token harian. Kanal yang terbuka
          mengikuti paket yang sedang berjalan:
        </p>

        <div className="overflow-hidden rounded-2xl border border-border-subtle dark:border-neutral-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/60">
              <tr>
                <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Paket</th>
                <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Kanal</th>
                <th className="px-4 py-2.5 font-bold text-neutral-700 dark:text-neutral-200">Kuota/hari</th>
              </tr>
            </thead>
            <tbody>
              {[
                { name: "Web Widget (setup)", channels: "Widget", quota: "5.000 token" },
                { name: "WhatsApp", channels: "Widget + WhatsApp*", quota: "15.000 token" },
                { name: "Telegram", channels: "Widget + Telegram", quota: "10.000 token" },
                { name: "WhatsApp + Telegram", channels: "Widget + Telegram*", quota: "20.000 token" },
              ].map((plan) => (
                <tr key={plan.name} className="border-t border-border-subtle dark:border-neutral-800">
                  <td className="px-4 py-2.5 font-semibold text-neutral-800 dark:text-neutral-100">
                    {plan.name}
                  </td>
                  <td className="px-4 py-2.5 text-neutral-600 dark:text-neutral-300">{plan.channels}</td>
                  <td className="px-4 py-2.5 text-neutral-600 dark:text-neutral-300">{plan.quota}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          * Kanal WhatsApp belum dapat menerima pesan pada versi ini (lihat bagian 3).
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { code: "402", title: "Langganan belum aktif", desc: "Selesaikan pembayaran lalu tunggu verifikasi." },
            { code: "429", title: "Kuota habis", desc: "Reset otomatis besok, atau upgrade paket." },
            { code: "400", title: "Token Telegram salah", desc: "Pesan error menyebut alasan dari Telegram, mis. Unauthorized." },
          ].map((item) => (
            <div
              key={item.code}
              className="rounded-2xl border border-border-subtle bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/40"
            >
              <p className="font-mono text-sm font-bold text-accent-pink dark:text-accent-pink-light">
                HTTP {item.code}
              </p>
              <p className="mt-1 text-xs font-bold text-neutral-800 dark:text-neutral-100">{item.title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* ── Troubleshooting ── */}
      <Card className="p-6">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-orange/10 text-accent-orange ring-1 ring-inset ring-accent-orange/20">
            <ListChecks className="h-4.5 w-4.5" />
          </div>
          <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            5. Mengatasi Masalah Umum
          </h2>
        </div>

        <div className="space-y-3">
          {TROUBLESHOOTING.map((item) => (
            <div
              key={item.problem}
              className="rounded-2xl border border-border-subtle bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/40"
            >
              <p className="text-sm font-bold text-neutral-900 dark:text-white">{item.problem}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                <strong>Penyebab:</strong> {item.cause}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                <strong>Solusi:</strong> {item.fix}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/20">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
                Masih tersangkut?
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                Kirim tiket lewat ikon <strong>?</strong> di kanan atas dashboard, atau chat WhatsApp
                support. Sertakan Bot ID dan pesan error dari Console browser bila ada.
              </p>
            </div>
          </div>
          <Link
            to="/dashboard/docs"
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border-subtle bg-white px-4 py-2 text-xs font-semibold text-accent-blue transition-all hover:gap-3 hover:underline dark:border-neutral-800 dark:bg-neutral-900 dark:text-accent-blue-light"
          >
            Dokumentasi Umum <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </Card>
    </div>
  );
};
