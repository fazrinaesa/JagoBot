import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  HelpCircle,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
} from "lucide-react";
import {
  getKnowledgeGaps,
  adminGetKnowledgeGaps,
  type KnowledgeGapQuestion,
  type KnowledgeGapReport,
} from "../lib/api";
import { Badge, Button, Card, EmptyState, Input, LoadingState, PageHeader, StatCard } from "../components/ui";

/**
 * Celah Pengetahuan — pertanyaan yang GAGAL dijawab bot.
 *
 * Halaman ini menjawab satu pertanyaan UMKM: "informasi apa yang belum saya
 * punya?" Daftarnya berasal dari kolom eksplisit `ChatLog.answered = false`,
 * bukan dari menebak frasa jawaban LLM.
 *
 * Setiap baris bisa langsung ditindaklanjuti: tombol "Lengkapi" membawa
 * pertanyaannya ke halaman Knowledge Base supaya UMKM tinggal menulis
 * jawabannya.
 */

const RANGE_OPTIONS = [
  { days: 7, label: "7 hari" },
  { days: 30, label: "30 hari" },
  { days: 90, label: "90 hari" },
] as const;

const formatDateTime = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const relativeTime = (iso: string) => {
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return "—";
  const minutes = Math.round(diff / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)} menit lalu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  return `${Math.round(hours / 24)} hari lalu`;
};

/** Unduh CSV dari data yang sedang terlihat — bahan laporan ke UMKM/dosen. */
function downloadCsv(rows: KnowledgeGapQuestion[], from: string, to: string) {
  const escape = (value: string) =>
    /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const header = ["pertanyaan", "jumlah", "alasan", "kanal", "terakhir_ditanya", "variasi"];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        escape(row.question),
        String(row.count),
        escape(row.reasons.map((reason) => reason.label).join(" / ")),
        escape(row.channels.join(" / ")),
        row.lastAskedAt,
        escape(row.variants.join(" | ")),
      ].join(","),
    );
  }
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `celah-pengetahuan-${from}-sd-${to}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const KnowledgeGapsPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [report, setReport] = useState<KnowledgeGapReport | null>(null);
  const [loading, setLoading] = useState(true);

  /**
   * Super Admin tidak punya bot sendiri — memakai endpoint UMKM membuat
   * halaman ini kosong (hanya menampilkan celah bot miliknya, biasanya nol)
   * padahal data lintas toko tersedia. Endpoint dipilih sesuai peran.
   */
  const isSuperAdmin =
    typeof window !== "undefined" && window.localStorage.getItem("role") === "SUPER_ADMIN";
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Debounce pencarian supaya tidak memanggil API tiap ketukan.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const res = isSuperAdmin
        ? await adminGetKnowledgeGaps({ days, search: query || undefined })
        : await getKnowledgeGaps({ days, search: query || undefined });
      setReport(res.data.data);
    } catch (e: any) {
      setError(e?.response?.data?.message || "Gagal memuat celah pengetahuan.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, query]);

  const questions = report?.questions ?? [];
  const totals = report?.totals;

  const maxDaily = useMemo(
    () => Math.max(1, ...(report?.byDay ?? []).map((row) => row.count)),
    [report],
  );

  return (
    <div>
      <PageHeader
        title={isSuperAdmin ? "Celah Pengetahuan — Semua Toko" : "Celah Pengetahuan"}
        description={
          isSuperAdmin
            ? "Gabungan pertanyaan yang gagal dijawab bot seluruh UMKM. Tindak lanjuti dengan memberi tahu pemilik toko."
            : "Pertanyaan yang belum bisa dijawab bot. Tambahkan informasinya agar pelanggan berikutnya langsung terjawab."
        }
        actions={
          <Button variant="secondary" onClick={() => void load(false)} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Muat ulang
          </Button>
        }
      />

      {/* Filter rentang + pencarian + ekspor */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {RANGE_OPTIONS.map((option) => (
          <button
            key={option.days}
            type="button"
            onClick={() => setDays(option.days)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              days === option.days
                ? "border-accent-violet bg-accent-violet text-white"
                : "border-border-subtle bg-white text-neutral-600 hover:bg-neutral-50 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            }`}
          >
            {option.label}
          </button>
        ))}

        <div className="relative ml-auto w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari pertanyaan…"
            className="pl-9"
            aria-label="Cari pertanyaan yang gagal dijawab"
          />
        </div>

        <Button
          variant="secondary"
          disabled={questions.length === 0}
          onClick={() => downloadCsv(questions, report?.range.from ?? "", report?.range.to ?? "")}
        >
          <Download className="h-4 w-4" />
          Unduh CSV
        </Button>
      </div>

      {error && (
        <Card className="mt-4 border-accent-pink/30 bg-accent-pink/5 p-4">
          <p className="text-sm text-accent-pink-dark dark:text-accent-pink-light">{error}</p>
        </Card>
      )}

      {loading && !report ? (
        <LoadingState label="Memuat celah pengetahuan…" />
      ) : (
        <>
          {/* Kartu ringkas */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Pertanyaan gagal"
              value={String(totals?.failed ?? 0)}
              icon={MessageSquareWarning}
              accentColor="orange"
            />
            <StatCard
              title="Topik unik"
              value={String(totals?.uniqueTopics ?? 0)}
              icon={HelpCircle}
              accentColor="violet"
            />
            <StatCard
              title="Topik berulang"
              value={String(totals?.repeatedTopics ?? 0)}
              icon={AlertTriangle}
              accentColor="pink"
            />
            <StatCard
              title="Rata-rata per hari"
              value={String(totals?.perDayAverage ?? 0)}
              icon={TrendingUp}
              accentColor="blue"
            />
          </div>

          {/* Tren harian */}
          {report && report.byDay.length > 1 && (
            <Card className="mt-4 p-4">
              <div className="mb-3 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-accent-violet" />
                <h3 className="font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Tren pertanyaan gagal
                </h3>
              </div>
              <div className="flex h-24 items-end gap-1">
                {report.byDay.map((row) => (
                  <div
                    key={row.date}
                    className="group relative flex-1 rounded-t bg-accent-violet/20 transition-colors hover:bg-accent-violet/40"
                    style={{ height: `${Math.max(4, (row.count / maxDaily) * 100)}%` }}
                    title={`${row.date}: ${row.count} pertanyaan`}
                  >
                    <span className="pointer-events-none absolute -top-6 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] text-white group-hover:block">
                      {row.count}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-1.5 flex justify-between text-[10px] text-neutral-400">
                <span>{report.byDay[0]?.date}</span>
                <span>{report.byDay[report.byDay.length - 1]?.date}</span>
              </div>
            </Card>
          )}

          {/* Sebaran alasan gagal */}
          {report && report.byReason.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                Penyebab:
              </span>
              {report.byReason.map((reason) => (
                <Badge key={reason.code} variant="warning">
                  {reason.label} · {reason.count}
                </Badge>
              ))}
            </div>
          )}

          {/* Daftar pertanyaan */}
          <Card className="mt-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Daftar pertanyaan
                </h3>
                <p className="text-[11px] text-neutral-400">
                  {report
                    ? `${report.totals.uniqueTopics} topik · ${report.range.from} → ${report.range.to}`
                    : "Memuat…"}
                </p>
              </div>
              {report && report.totals.repeatedTopics > 0 && (
                <Badge variant="info">
                  <AlertTriangle className="h-3 w-3" />
                  {report.totals.repeatedTopics} topik ditanya berulang
                </Badge>
              )}
            </div>

            {questions.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={HelpCircle}
                  title={query ? "Tidak ada pertanyaan yang cocok" : "Belum ada pertanyaan yang gagal dijawab"}
                  description={
                    query
                      ? "Coba kata kunci lain atau perluas rentang tanggal."
                      : "Semua pertanyaan pada rentang ini berhasil dijawab bot. Kerja bagus!"
                  }
                />
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {questions.map((row) => {
                  const isOpen = expanded === row.key;
                  return (
                    <div key={row.key} className={isOpen ? "bg-neutral-50/60 dark:bg-neutral-800/30" : ""}>
                      <div className="flex items-start gap-3 px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setExpanded(isOpen ? null : row.key)}
                          className="mt-0.5 shrink-0 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-expanded={isOpen}
                          aria-label={isOpen ? "Tutup detail" : "Buka detail"}
                        >
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>

                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                            {row.question}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-400">
                            <span>{row.count > 1 ? `Ditanya ${row.count}×` : "Ditanya 1×"}</span>
                            <span>·</span>
                            <span>{relativeTime(row.lastAskedAt)}</span>
                            {row.channels.length > 0 && (
                              <>
                                <span>·</span>
                                <span>{row.channels.join(", ")}</span>
                              </>
                            )}
                            {row.reasons.length > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-accent-orange-dark dark:text-accent-orange-light">
                                  {row.reasons.map((reason) => reason.label).join(", ")}
                                </span>
                              </>
                            )}
                            {/* Super Admin memantau banyak toko — tampilkan toko mana
                                yang perlu diberi tahu, bukan tombol "Lengkapi"
                                (itu tugas pemilik tokonya sendiri). */}
                            {isSuperAdmin && row.stores.length > 0 && (
                              <>
                                <span>·</span>
                                <span className="font-semibold text-accent-violet dark:text-accent-violet-light">
                                  {row.stores.slice(0, 2).join(", ")}
                                  {row.stores.length > 2 ? ` +${row.stores.length - 2}` : ""}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {isSuperAdmin ? (
                          <Badge variant="neutral" className="shrink-0">
                            {row.stores.length} toko
                          </Badge>
                        ) : (
                          <Link
                            to={`/dashboard/knowledge?addTitle=${encodeURIComponent(row.question)}`}
                            className="shrink-0"
                          >
                            <Button variant="secondary" className="!px-2.5 !py-1.5 !text-[11px]">
                              <Plus className="h-3.5 w-3.5" />
                              Lengkapi
                            </Button>
                          </Link>
                        )}
                      </div>

                      {isOpen && (
                        <div className="ml-11 space-y-2 px-4 pb-4">
                          {row.variants.length > 1 && (
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                                Variasi penulisan
                              </p>
                              <ul className="mt-1 space-y-0.5">
                                {row.variants.map((variant) => (
                                  <li key={variant} className="text-xs text-neutral-600 dark:text-neutral-300">
                                    • {variant}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <p className="text-[11px] text-neutral-400">
                            Pertama ditanya {formatDateTime(row.firstAskedAt)} · terakhir{" "}
                            {formatDateTime(row.lastAskedAt)}
                            {typeof row.avgMatchScore === "number" && row.avgMatchScore > 0
                              ? ` · skor kecocokan ${row.avgMatchScore}%`
                              : ""}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {questions.length > 0 && (
              <div className="border-t border-border-subtle bg-neutral-50/50 px-4 py-3 dark:bg-neutral-800/30">
                <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isSuperAdmin ? (
                      <>
                        Ini gabungan semua toko. Nama toko ditampilkan di setiap baris — gunakan{" "}
                        <strong>Unduh CSV</strong> untuk mengirim daftar celah kepada pemilik toko terkait.
                      </>
                    ) : (
                      <>
                        Klik <strong>Lengkapi</strong> untuk menambahkan jawaban ke Basis Pengetahuan.
                        Setelah ditambahkan, pertanyaan serupa akan terjawab otomatis.
                      </>
                    )}
                  </span>
                </p>
              </div>
            )}
          </Card>

          {questions.length > 0 && report && (
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-neutral-400">
              <MessageSquareWarning className="h-3.5 w-3.5" />
              Menampilkan {questions.length} dari {report.totals.uniqueTopics} topik.
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default KnowledgeGapsPage;
