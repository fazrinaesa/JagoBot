import React, { useState, useEffect } from "react";
import { CreditCard, Upload, Clock, CheckCircle, AlertCircle, Zap, Sparkles, XCircle } from "lucide-react";
import { cn } from "../lib/utils";
import {
  getMySubscriptions,
  getMyPaymentProofs,
  submitPaymentProof,
} from "../lib/api";
import { Badge, Button, Card, Input, PageHeader, Modal } from "../components/ui";

const PRICING = [
  {
    id: "basic",
    name: "Web Widget",
    price: 349000,
    period: "sekali (setup)",
    tagline: "Mulai melayani pengunjung website",
    features: ["Chatbot di website", "Integrasi widget web", "Setup awal oleh tim", "2 minggu support"],
    recommended: false,
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    price: 139000,
    period: "/bulan",
    tagline: "Otomatisasi chat pelanggan via WhatsApp",
    features: ["Bot WhatsApp aktif", "Kuota 15.000 token/hari", "Auto-reply pelanggan", "Notifikasi chat masuk"],
    recommended: true,
  },
  {
    id: "telegram",
    name: "Telegram",
    price: 95999,
    period: "/bulan",
    tagline: "Layanan otomatis melalui Telegram",
    features: ["Bot Telegram aktif", "Kuota 10.000 token/hari", "Dukungan channel & grup"],
    recommended: false,
  },
  {
    id: "whatsapp+telegram",
    name: "WhatsApp + Telegram",
    price: 234999,
    period: "/bulan",
    tagline: "Jangkau pelanggan di dua kanal chat",
    features: ["Bot WhatsApp dan Telegram", "Kuota 20.000 token/hari", "Prioritas support", "Semua fitur add-on"],
    recommended: false,
  },
];

const STATUS_BADGE: Record<string, { variant: "warning" | "success" | "danger" | "neutral"; label: string }> = {
  pending: { variant: "warning", label: "Menunggu" },
  approved: { variant: "success", label: "Disetujui" },
  rejected: { variant: "danger", label: "Ditolak" },
};

export const PaymentPage: React.FC = () => {
  const [subscriptions, setSubscriptions] = useState<any>({
    active: [],
    scheduled: [],
    pending: [],
    history: [],
    summary: null,
  });
  const [proofs, setProofs] = useState<any[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<string>("");
  const [transferAmount, setTransferAmount] = useState<string>("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);

  const fetchData = async () => {
    try {
      const [subsRes, proofsRes] = await Promise.all([
        getMySubscriptions(),
        getMyPaymentProofs(),
      ]);
      const data = subsRes.data?.data;
      setSubscriptions({
        active: data?.active || [],
        scheduled: data?.scheduled || [],
        pending: data?.pending || [],
        history: data?.history || [],
        summary: data?.summary || null,
      });
      setProofs(proofsRes.data?.data || []);
    } catch (err) {
      console.error("Payment page fetch error:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handlePlanSelect = (planId: string) => {
    const plan = PRICING.find((p) => p.id === planId);
    setSelectedPlan(planId);
    setTransferAmount(plan ? String(plan.price) : "");
    setShowModal(true);
  };

  const handleSubmitPayment = async () => {
    if (!selectedPlan || !transferAmount) {
      alert("Pilih paket dan isi jumlah transfer.");
      return;
    }

    if (proofFile && proofFile.size > 5 * 1024 * 1024) {
      alert("Ukuran bukti maksimal 5MB. Kompres atau pilih gambar lain.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("planType", selectedPlan);
      formData.append("amount", transferAmount);
      if (proofFile) {
        formData.append("proof", proofFile);
      }

      await submitPaymentProof(formData);
      alert("Bukti pembayaran berhasil dikirim! Menunggu konfirmasi admin.");
      setShowModal(false);
      setProofFile(null);
      setTransferAmount("");
      setSelectedPlan("");
      fetchData();
    } catch (err: any) {
      alert(err?.response?.data?.message || "Gagal mengirim bukti pembayaran.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-neutral-200 border-t-accent-blue dark:border-neutral-700 dark:border-t-accent-blue-light" />
      </div>
    );
  }

  const activePlans: any[] = subscriptions.active || [];
  const scheduledPlans: any[] = subscriptions.scheduled || [];
  const pendingPlans: any[] = subscriptions.pending || [];
  const historyPlans: any[] = subscriptions.history || [];
  const summary = subscriptions.summary;
  const isActive = activePlans.length > 0;
  const quota = summary?.hasActive ? summary : null;
  const quotaPercent =
    quota && quota.dailyTokenQuota
      ? Math.min((quota.tokensUsedToday / quota.dailyTokenQuota) * 100, 100)
      : 0;

  const planInfo = (planType: string) => PRICING.find((p) => p.id === planType);
  const planLabel = (plan: any) => plan?.planName || planInfo(plan?.planType)?.name || plan?.planType || "-";
  const CHANNEL_LABEL: Record<string, string> = {
    widget: "Widget Web",
    whatsapp: "WhatsApp",
    telegram: "Telegram",
  };
  const formatDate = (value?: string | null) =>
    value ? new Date(value).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "-";

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Pembayaran & Langganan"
        description="Kelola paket dan status langganan bot Anda."
      />

      {/* ── Banner status langganan ── */}
      {isActive ? (
        <div className="flex items-center gap-4 rounded-2xl border border-accent-green/20 bg-accent-green/5 p-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-green/10 text-accent-green ring-1 ring-inset ring-accent-green/25">
            <CheckCircle className="h-5.5 w-5.5" />
          </div>
          <div>
            <p className="font-semibold text-accent-green-dark dark:text-accent-green-light">
              Langganan Aktif{activePlans.length > 1 ? ` · ${activePlans.length} paket` : ""}
            </p>
            <p className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
              {activePlans.map((plan) => planLabel(plan)).join(" + ")} • Berakhir:{" "}
              {formatDate(summary?.endsAt)}
            </p>
          </div>
        </div>
      ) : pendingPlans.length > 0 ? (
        <div className="flex items-center gap-4 rounded-2xl border border-accent-orange/20 bg-accent-orange/5 p-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-orange/10 text-accent-orange ring-1 ring-inset ring-accent-orange/25">
            <Clock className="h-5.5 w-5.5" />
          </div>
          <div>
            <p className="font-semibold text-accent-orange-dark dark:text-accent-orange-light">
              Menunggu Konfirmasi
            </p>
            <p className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
              {pendingPlans.length} pembayaran sedang ditinjau oleh admin.
            </p>
          </div>
        </div>
      ) : scheduledPlans.length > 0 ? (
        <div className="flex items-center gap-4 rounded-2xl border border-accent-blue/20 bg-accent-blue/5 p-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/25">
            <Clock className="h-5.5 w-5.5" />
          </div>
          <div>
            <p className="font-semibold text-accent-blue-dark dark:text-accent-blue-light">
              Menunggu Jadwal
            </p>
            <p className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
              Paket berikutnya mulai {formatDate(scheduledPlans[0]?.startDate)}.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-4 rounded-2xl border border-border-subtle bg-white p-5 shadow-soft dark:border-neutral-800 dark:bg-neutral-900/60">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 ring-1 ring-inset ring-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700">
            <AlertCircle className="h-5.5 w-5.5" />
          </div>
          <div>
            <p className="font-semibold text-neutral-800 dark:text-neutral-100">Belum Ada Langganan</p>
            <p className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">Pilih paket di bawah untuk memulai.</p>
          </div>
        </div>
      )}

      {/* ── Kuota token (gabungan semua paket aktif) ── */}
      {quota && (
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-orange/10 text-accent-orange ring-1 ring-inset ring-accent-orange/25 dark:bg-accent-orange/15 dark:text-accent-orange-light">
                <Zap className="h-4.5 w-4.5" />
              </div>
              <div>
                <span className="block text-sm font-bold text-neutral-900 dark:text-white">Kuota Token Hari Ini</span>
                <span className="text-[11px] text-neutral-400">Reset otomatis setiap tengah malam</span>
              </div>
            </div>
            <Badge variant={quotaPercent > 85 ? "danger" : quotaPercent > 60 ? "warning" : "success"}>
              {quotaPercent.toFixed(0)}% terpakai
            </Badge>
          </div>
          <div className="mb-2 h-2.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                quotaPercent > 85
                  ? "bg-accent-pink"
                  : quotaPercent > 60
                    ? "bg-accent-orange"
                    : "bg-gradient-to-r from-accent-blue to-accent-violet"
              )}
              style={{ width: `${quotaPercent}%` }}
            />
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {quota.tokensUsedToday.toLocaleString()} / {quota.dailyTokenQuota.toLocaleString()} token terpakai · Sisa:{" "}
            <strong className="text-neutral-800 dark:text-neutral-200">{quota.remaining.toLocaleString()}</strong>
          </p>
        </Card>
      )}

      {/* ── Daftar langganan aktif: satu kartu per paket, tidak saling menimpa ── */}
      {activePlans.length > 0 && (
        <div>
          <div className="mb-4 flex items-center gap-2">
            <CheckCircle className="h-4 w-4 text-accent-green" />
            <h3 className="font-display text-sm font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
              Langganan Aktif
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {activePlans.map((plan: any) => {
              const usedPercent = plan.dailyTokenQuota
                ? Math.min(((plan.tokensUsedToday || 0) / plan.dailyTokenQuota) * 100, 100)
                : 0;
              return (
                <Card key={plan.id} className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-display text-sm font-bold text-neutral-900 dark:text-white">
                        {planLabel(plan)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-neutral-400">
                        Berakhir {formatDate(plan.endDate)}
                        {typeof plan.daysRemaining === "number" ? ` · sisa ${plan.daysRemaining} hari` : ""}
                      </p>
                    </div>
                    <Badge variant="success" dot>
                      Aktif
                    </Badge>
                  </div>

                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                      <span>Kuota paket ini</span>
                      <span className="tabular-nums">
                        {(plan.tokensUsedToday || 0).toLocaleString("id-ID")} /{" "}
                        {(plan.dailyTokenQuota || 0).toLocaleString("id-ID")}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
                      <div
                        className="h-full rounded-full bg-accent-green transition-all duration-500"
                        style={{ width: `${usedPercent}%` }}
                      />
                    </div>
                  </div>

                  {(plan.channels || []).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {(plan.channels || []).map((channel: string) => (
                        <span
                          key={channel}
                          className="rounded-full bg-accent-blue/10 px-2 py-0.5 text-[10px] font-semibold text-accent-blue dark:bg-accent-blue/15 dark:text-accent-blue-light"
                        >
                          {CHANNEL_LABEL[channel] || channel}
                        </span>
                      ))}
                    </div>
                  )}

                  <Button
                    variant="secondary"
                    className="mt-4 w-full"
                    onClick={() => handlePlanSelect(plan.planType)}
                  >
                    Perpanjang Paket Ini
                  </Button>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Paket terjadwal: pembelian paket yang sama saat masih aktif ── */}
      {scheduledPlans.length > 0 && (
        <div>
          <div className="mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-accent-blue" />
            <h3 className="font-display text-sm font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
              Terjadwal
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {scheduledPlans.map((plan: any) => (
              <Card key={plan.id} className="border-accent-blue/25 bg-accent-blue/[0.03] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-sm font-bold text-neutral-900 dark:text-white">
                      {planLabel(plan)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-neutral-400">
                      {formatDate(plan.startDate)} — {formatDate(plan.endDate)}
                    </p>
                  </div>
                  <Badge variant="neutral" dot>
                    Antrean
                  </Badge>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Mulai otomatis setelah paket yang sama berakhir. Paket lain yang sedang aktif tidak
                  terpengaruh.
                </p>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* ── Pricing plans ── */}
      <div>
        <div className="mb-4 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent-violet" />
          <h3 className="font-display text-sm font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
            Pilih Paket
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {PRICING.map((plan) => (
            <div key={plan.id} className="relative">
              {plan.recommended && (
                <div className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-accent-blue to-accent-violet px-3.5 py-1 text-[10px] font-bold uppercase tracking-widest text-white shadow-soft">
                  <Sparkles className="mr-1 inline h-3 w-3" /> Paling Populer
                </div>
              )}

              <div
                className={cn(
                  "flex h-full flex-col rounded-3xl border p-6 transition-all duration-300",
                  plan.recommended
                    ? "border-transparent bg-gradient-to-b from-accent-blue/[0.06] to-accent-violet/[0.04] shadow-card ring-2 ring-accent-blue/40 hover:-translate-y-1 hover:shadow-lift dark:from-accent-blue/15 dark:to-accent-violet/10"
                    : "border-border-subtle bg-white shadow-soft hover:-translate-y-0.5 hover:shadow-hover-blue dark:border-neutral-800 dark:bg-neutral-900/60"
                )}
              >
                <h4 className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
                  {plan.name}
                </h4>
                <p className="mt-0.5 text-[11px] font-medium text-neutral-400">{plan.tagline}</p>

                <div className="mb-5 mt-4">
                  <span className="font-display text-[26px] font-extrabold tracking-tight text-neutral-900 tabular-nums dark:text-white">
                    Rp{plan.price.toLocaleString("id-ID")}
                  </span>
                  <span className="ml-1 text-xs font-medium text-neutral-400">{plan.period}</span>
                </div>

                <ul className="mb-6 flex-1 space-y-2.5 border-t border-border-subtle pt-4 dark:border-neutral-800">
                  {plan.features.map((f) => (
                    <li
                      key={f}
                      className="flex items-start gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-300"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full",
                          plan.recommended
                            ? "bg-accent-blue/15 text-accent-blue dark:bg-accent-blue/20 dark:text-accent-blue-light"
                            : "bg-accent-green/10 text-accent-green"
                        )}
                      >
                        <CheckCircle className="h-2.5 w-2.5" strokeWidth={3} />
                      </span>
                      {f}
                    </li>
                  ))}
                </ul>

                <Button
                  variant={plan.recommended ? "primary" : "secondary"}
                  onClick={() => handlePlanSelect(plan.id)}
                  className="w-full"
                >
                  {plan.recommended ? "Pilih Paket Ini" : "Pilih Paket"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Riwayat pembayaran ── */}
      <Card className="p-5">
        <h3 className="mb-4 flex items-center gap-2.5 font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-blue/10 text-accent-blue ring-1 ring-inset ring-accent-blue/20 dark:bg-accent-blue/15 dark:text-accent-blue-light">
            <CreditCard className="h-4.5 w-4.5" />
          </span>
          Riwayat Pembayaran
        </h3>
        {proofs.length === 0 ? (
          <p className="py-4 text-center text-sm text-neutral-400">Belum ada riwayat pembayaran.</p>
        ) : (
          <div className="space-y-2.5">
            {proofs.map((p: any) => {
              const badge = STATUS_BADGE[p.status] || STATUS_BADGE.pending;
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-neutral-50/60 p-4 transition-all hover:bg-white hover:shadow-soft dark:border-neutral-800 dark:bg-neutral-800/40"
                >
                  <div>
                    <p className="font-display text-sm font-bold text-neutral-900 dark:text-white">
                      Rp{p.amount.toLocaleString("id-ID")}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-400">
                      {new Date(p.createdAt).toLocaleDateString("id-ID", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </p>
                  </div>
                  <Badge variant={badge.variant} dot>
                    {badge.label}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── Riwayat langganan (expired / ditolak) ── */}
      {historyPlans.length > 0 && (
        <Card className="p-5">
          <h3 className="mb-4 flex items-center gap-2.5 font-display text-base font-bold tracking-tight text-neutral-900 dark:text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 ring-1 ring-inset ring-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700">
              <Clock className="h-4.5 w-4.5" />
            </span>
            Riwayat Langganan
          </h3>
          <div className="space-y-2.5">
            {historyPlans.map((plan: any) => (
              <div
                key={plan.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-neutral-50/60 p-4 dark:border-neutral-800 dark:bg-neutral-800/40"
              >
                <div>
                  <p className="font-display text-sm font-bold text-neutral-900 dark:text-white">
                    {planLabel(plan)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-neutral-400">
                    {formatDate(plan.startDate)} — {formatDate(plan.endDate)}
                  </p>
                </div>
                <Badge variant={plan.status === "expired" ? "neutral" : "danger"} dot>
                  {plan.status === "expired"
                    ? "Kedaluwarsa"
                    : plan.status === "inactive"
                      ? "Ditolak / Nonaktif"
                      : plan.status}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ── Modal kirim bukti ── */}
      <Modal
        open={showModal}
        onClose={() => {
          setShowModal(false);
          setProofFile(null);
        }}
        title="Konfirmasi Pembayaran"
        description="Transfer ke rekening berikut, lalu upload bukti transfer."
        icon={CreditCard}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setShowModal(false);
                setProofFile(null);
              }}
            >
              Batal
            </Button>
            <Button onClick={handleSubmitPayment} disabled={submitting}>
              {submitting ? "Mengirim..." : "Kirim Bukti"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2 rounded-2xl border border-border-subtle bg-neutral-50/60 p-4 dark:border-neutral-800 dark:bg-neutral-800/40">
            <p className="font-bold text-neutral-900 dark:text-white">Bank BCA</p>
            <p className="font-mono text-sm text-neutral-600 dark:text-neutral-300">1234567890 a/n JagoBot</p>
            <p className="pt-1 font-display text-base font-bold text-accent-blue dark:text-accent-blue-light">
              Jumlah: Rp{Number(transferAmount).toLocaleString("id-ID")}
            </p>
          </div>

          {activePlans.some((plan: any) => plan.planType === selectedPlan) && (
            <p className="rounded-xl border border-accent-blue/20 bg-accent-blue/5 p-3 text-[11px] leading-relaxed text-accent-blue dark:text-accent-blue-light">
              Paket ini masih aktif. Pembelian ini akan masuk antrean dan mulai otomatis setelah paket
              yang sedang berjalan berakhir — paket lain tidak terpengaruh.
            </p>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">Jumlah Transfer</label>
            <Input
              type="number"
              value={transferAmount}
              onChange={(e) => setTransferAmount(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              Upload Bukti Transfer
            </label>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-neutral-200 bg-neutral-50/60 px-4 py-3.5 text-sm text-neutral-600 transition-all hover:bg-accent-blue/5 hover:shadow-hover-blue dark:border-neutral-700 dark:bg-neutral-800/40 dark:text-neutral-300">
              <Upload className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {proofFile
                  ? `${proofFile.name} (${(proofFile.size / 1024 / 1024).toFixed(1)}MB)`
                  : "Pilih file (JPG/PNG, maks 5MB)"}
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"

                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>
        </div>
      </Modal>
    </div>
  );
};
