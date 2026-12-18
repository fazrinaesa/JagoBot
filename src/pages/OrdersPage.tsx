import { ArrowLeft, Check, X, RefreshCw, ShoppingBag, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge, Button, Card, PageHeader } from "../components/ui";
import { getAgentOrders, updateAgentOrderStatus } from "../lib/api";

/**
 * Pesanan yang dicatat agen (Agentic AI).
 *
 * Admin toko mengonfirmasi / membatalkan pesanan di sini. Harga tidak bisa
 * diedit — dihitung server dari knowledge saat agen memanggil catat_pesanan.
 */

interface OrderItem {
    id: number;
    product: string;
    qty: number;
    unitPrice: number | null;
    lineTotal: number | null;
}

interface Order {
    id: number;
    sessionKey: string;
    customerName: string | null;
    status: "pending" | "confirmed" | "cancelled";
    total: number;
    note: string | null;
    createdAt: string;
    items: OrderItem[];
}

const STATUS_BADGE: Record<Order["status"], { variant: "warning" | "success" | "danger"; label: string }> = {
    pending: { variant: "warning", label: "Menunggu" },
    confirmed: { variant: "success", label: "Dikonfirmasi" },
    cancelled: { variant: "danger", label: "Dibatalkan" },
};

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

export const OrdersPage = () => {
    const navigate = useNavigate();
    const [orders, setOrders] = useState<Order[]>([]);
    const [pending, setPending] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [busyId, setBusyId] = useState<number | null>(null);
    const [message, setMessage] = useState("");

    const activeBotId = Number(localStorage.getItem("activeBotId"));

    const load = async () => {
        if (!Number.isInteger(activeBotId) || activeBotId <= 0) {
            setIsLoading(false);
            return;
        }
        try {
            const { data } = await getAgentOrders(activeBotId);
            setOrders(data.data || []);
            setPending(data.pending || 0);
        } catch (error: any) {
            setMessage(error?.response?.data?.message || "Gagal memuat pesanan.");
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeBotId]);

    const changeStatus = async (orderId: number, status: Order["status"]) => {
        setBusyId(orderId);
        setMessage("");
        try {
            const { data } = await updateAgentOrderStatus(orderId, status);
            setMessage(data.message || "Status diperbarui.");
            await load();
        } catch (error: any) {
            setMessage(error?.response?.data?.message || "Gagal mengubah status pesanan.");
            if (error?.response?.status === 409) await load();
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div className="mx-auto max-w-5xl space-y-5 pb-10">
            <button
                onClick={() => navigate(-1)}
                className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-neutral-600 shadow-soft transition-all hover:bg-neutral-50 hover:text-neutral-900 focus-ring dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
            >
                <ArrowLeft className="h-4 w-4" />
                Kembali
            </button>

            <PageHeader
                title="Pesanan"
                description="Pesanan yang dicatat agen dari percakapan pelanggan."
                actions={
                    <Badge variant={pending > 0 ? "warning" : "neutral"}>
                        <Clock className="mr-1 h-3 w-3" /> {pending} menunggu konfirmasi
                    </Badge>
                }
            />

            {message && (
                <div className="rounded-2xl border border-accent-blue/20 bg-accent-blue/5 px-4 py-3 text-xs font-semibold text-accent-blue-dark dark:text-accent-blue-light">
                    {message}
                </div>
            )}

            {isLoading ? (
                <div className="flex justify-center py-16">
                    <RefreshCw className="h-6 w-6 animate-spin text-accent-blue" />
                </div>
            ) : orders.length === 0 ? (
                <Card className="p-10 text-center">
                    <ShoppingBag className="mx-auto h-8 w-8 text-neutral-300" />
                    <p className="mt-3 text-sm font-semibold text-neutral-700 dark:text-neutral-200">
                        Belum ada pesanan
                    </p>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                        Aktifkan Mode Agen di halaman Profil Bot, lalu minta bot mencatat pesanan dari Playground.
                    </p>
                </Card>
            ) : (
                <div className="space-y-3">
                    {orders.map((order) => (
                        <Card key={order.id} className="p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <p className="font-display text-sm font-bold text-neutral-900 dark:text-white">
                                            Pesanan #{order.id}
                                        </p>
                                        <Badge variant={STATUS_BADGE[order.status].variant}>
                                            {STATUS_BADGE[order.status].label}
                                        </Badge>
                                    </div>
                                    <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                                        {order.customerName || "Pelanggan"} · {new Date(order.createdAt).toLocaleString("id-ID")}
                                    </p>
                                </div>
                                <p className="font-display text-base font-bold tabular-nums text-accent-blue dark:text-accent-blue-light">
                                    {rupiah(order.total)}
                                </p>
                            </div>

                            <div className="mt-3 space-y-1 border-t border-border-subtle pt-3 dark:border-neutral-800">
                                {order.items.map((item) => (
                                    <div key={item.id} className="flex justify-between text-xs">
                                        <span className="text-neutral-700 dark:text-neutral-200">
                                            {item.product} × {item.qty}
                                        </span>
                                        <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                                            {item.lineTotal != null ? rupiah(item.lineTotal) : "—"}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {order.note && (
                                <p className="mt-3 rounded-xl bg-neutral-50 px-3 py-2 text-[11px] text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
                                    Catatan: {order.note}
                                </p>
                            )}

                            {order.status !== "cancelled" && (
                                <div className="mt-4 flex gap-2">
                                    {order.status === "pending" && (
                                        <Button
                                            className="flex-1 py-2 text-xs"
                                            disabled={busyId === order.id}
                                            onClick={() => changeStatus(order.id, "confirmed")}
                                        >
                                            <Check className="h-3.5 w-3.5" /> Konfirmasi
                                        </Button>
                                    )}
                                    <Button
                                        variant="secondary"
                                        className="flex-1 py-2 text-xs"
                                        disabled={busyId === order.id}
                                        onClick={() => {
                                            if (order.status === "confirmed" && !window.confirm(`Batalkan pesanan #${order.id} yang sudah dikonfirmasi?`)) return;
                                            void changeStatus(order.id, "cancelled");
                                        }}
                                    >
                                        <X className="h-3.5 w-3.5" /> Batalkan
                                    </Button>
                                </div>
                            )}
                        </Card>
                    ))}
                </div>
            )}
        </div>
    );
};
