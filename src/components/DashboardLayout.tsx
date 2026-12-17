import {
  LayoutDashboard,
  Database,
  MessageSquare,
  Settings,
  BarChart3,
  User,
  Bell,
  LogOut,
  Menu,
  CreditCard,
  X,
  Bot,
  Sun,
  Moon,
  RefreshCw,
  ChevronDown,
  Plus,
  HelpCircle,
  Cpu,
  Activity,
  MessageCircleQuestion,
  Users,
  MessageSquareWarning,
  ShoppingBag,
  ListChecks,
} from "lucide-react";
import { getUserBots, createProject, getChatLogs, adminGetPlatformNotifications, createSupportTicket, getSupportTickets, replySupportTicket, updateSupportTicketStatus, getAgentOrders } from "../lib/api";
import { readNotificationSettings, notificationSettingsEvent } from "../lib/notificationSettings";
import React, { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTheme } from "../hooks/useTheme";
import { cn } from "../lib/utils";
import { Logo } from "./Logo";
import { Badge, Button, Input, Modal } from "./ui";

/**
 * Nomor WhatsApp support resmi.
 *
 * Ditulis sebagai konstanta supaya nomor tidak lagi bergantung pada env yang
 * mungkin kosong (sebelumnya jatuh ke mailto dan pengguna tidak mendapat
 * kanal WhatsApp sama sekali). Format wa.me memakai kode negara tanpa "+".
 */
const SUPPORT_WHATSAPP = "6281998422630";

interface SidebarItemProps {
  icon: React.ElementType;
  label: string;
  href: string;
  active?: boolean;
  badge?: number;
}

const SidebarItem: React.FC<SidebarItemProps> = ({ icon: Icon, label, href, active, badge }) => (
  <Link
    to={href}
    className={cn(
      "group relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 transition-all duration-200 focus-ring",
      active
        ? "bg-accent-blue/[0.08] text-accent-blue dark:bg-accent-blue/15 dark:text-accent-blue-light"
        : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800/60 dark:hover:text-neutral-100"
    )}
  >
    {active && (
      <span className="absolute right-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-accent-blue dark:bg-accent-blue-light" />
    )}
    <Icon
      className={cn(
        "h-4.5 w-4.5 shrink-0 transition-colors",
        active ? "text-accent-blue dark:text-accent-blue-light" : "text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-300"
      )}
    />
    <span className={cn("text-xs font-semibold tracking-tight", active ? "text-accent-blue dark:text-accent-blue-light" : "text-neutral-500 group-hover:text-neutral-800 dark:text-neutral-400 dark:group-hover:text-neutral-100")}>
      {label}
    </span>
    {badge && badge > 0 ? (
      <span className="ml-auto rounded-full bg-accent-orange px-1.5 py-0.5 text-[9px] font-bold leading-none text-white">
        {badge > 99 ? "99+" : badge}
      </span>
    ) : null}
  </Link>
);

/* Background gradient full-bleed per halaman (diterapkan di <main>, dipisah batas sidebar & header) */
const pageBgRoutes: Record<string, string> = {
  "/dashboard": "page-bg-dashboard",
  "/dashboard/knowledge": "page-bg-knowledge",
  "/dashboard/personality": "page-bg-personality",
  "/dashboard/integration": "page-bg-integration",
  "/dashboard/analytics": "page-bg-analytics",
  "/dashboard/profile": "page-bg-settings",
  "/dashboard/notifications": "page-bg-minimal",
  "/dashboard/docs": "page-bg-minimal",
  "/dashboard/integration/docs": "page-bg-minimal",
  "/dashboard/orders": "page-bg-minimal",
  "/dashboard/payment": "page-bg-payment",
  "/dashboard/admin/payment": "page-bg-minimal",
  "/dashboard/playground": "page-bg-playground",
};

export const DashboardLayout = ({ children }: { children: React.ReactNode }) => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [chatNotifications, setChatNotifications] = useState<any[]>([]);
  const [hasUnreadChats, setHasUnreadChats] = useState(false);
  const [pendingOrders, setPendingOrders] = useState(0);
  const [notificationSettings, setNotificationSettings] = useState(readNotificationSettings);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isTicketOpen, setIsTicketOpen] = useState(false);
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketCategory, setTicketCategory] = useState("umum");
  const [isTicketSending, setIsTicketSending] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isTicketsOpen, setIsTicketsOpen] = useState(false);
  const [myTickets, setMyTickets] = useState<any[]>([]);
  const [isTicketsLoading, setIsTicketsLoading] = useState(false);
  const [activeTicketId, setActiveTicketId] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyFeedback, setReplyFeedback] = useState("");
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [userBots, setUserBots] = useState<any[]>([]);
  const [activeBotId, setActiveBotId] = useState<string | null>(localStorage.getItem('activeBotId'));
  const [isSwitching, setIsSwitching] = useState(false);
  const [profile, setProfile] = useState<{ nama: string; toko: string }>({ nama: "Admin", toko: "Toko JagoBot" });
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newBotName, setNewBotName] = useState("");
  const [isCreatingBot, setIsCreatingBot] = useState(false);

  useEffect(() => {
    const fetchProfile = () => {
      try {
        const savedStore = localStorage.getItem('nama_toko');
        const rawUser = localStorage.getItem('user');
        const userData = rawUser && rawUser !== "undefined" ? JSON.parse(rawUser) : {};

        setProfile({
          nama: userData.nama || "Admin",
          toko: savedStore || "Toko JagoBot"
        });
      } catch (error) {
        console.error("Error loading profile:", error);
        setProfile({ nama: "Admin", toko: "Toko JagoBot" });
      }
    };

    const fetchBots = async () => {
      if (localStorage.getItem("role") === "SUPER_ADMIN") return;
      try {
        const bots = await getUserBots();
        const normalizedBots = Array.isArray(bots) ? bots : [];
        setUserBots(normalizedBots);

        const storedId = localStorage.getItem('activeBotId');

        if (normalizedBots.length > 0) {
          // Validasi: pastikan activeBotId yang tersimpan benar-benar ada di list bot user ini
          const isStoredIdValid = storedId && normalizedBots.some(b => b.id.toString() === storedId);

          if (!isStoredIdValid) {
            // activeBotId tidak valid (sisa sesi lama / user berbeda) → reset ke bot pertama
            const firstBotId = normalizedBots[0].id.toString();
            localStorage.setItem('activeBotId', firstBotId);
            setActiveBotId(firstBotId);
          } else {
            setActiveBotId(storedId);
          }
        }
      } catch (error) {
        console.error("🔴 [FetchBots] Gagal mengambil daftar bot:", error);
      }
    };

    fetchProfile();
    fetchBots();
    window.addEventListener('storage', fetchProfile);
    return () => window.removeEventListener('storage', fetchProfile);
  }, []);

  useEffect(() => {
    const syncSettings = () => setNotificationSettings(readNotificationSettings());
    window.addEventListener(notificationSettingsEvent, syncSettings);
    return () => window.removeEventListener(notificationSettingsEvent, syncSettings);
  }, []);

  // Jumlah pesanan menunggu konfirmasi — badge di menu "Pesanan" + notifikasi.
  useEffect(() => {
    if (localStorage.getItem("role") === "SUPER_ADMIN") { setPendingOrders(0); return; }
    const botIds = userBots.map((bot) => Number(bot.id)).filter(Boolean);
    if (!botIds.length) { setPendingOrders(0); return; }
    let active = true;
    const refresh = async () => {
      try {
        const rows = await Promise.all(botIds.map((botId) => getAgentOrders(botId, "pending")));
        if (!active) return;
        setPendingOrders(rows.reduce((sum, result) => sum + Number(result.data?.pending || 0), 0));
      } catch {
        /* badge bersifat tambahan — kegagalan tidak boleh mengganggu dashboard */
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userBots]);

  useEffect(() => {
    let active = true;
    const fetchChatNotifications = async () => {
      if (!notificationSettings.enabled) { setChatNotifications([]); setHasUnreadChats(false); return; }
      const isSuperAdmin = localStorage.getItem("role") === "SUPER_ADMIN";
      if (isSuperAdmin) {
        try {
          const response = await adminGetPlatformNotifications(notificationSettings.limit);
          if (!active) return;
          const chats = response.data.data ?? [];
          setChatNotifications(chats);
          const lastSeen = Number(localStorage.getItem("platformNotificationsSeen") || 0);
          setHasUnreadChats(chats.some((chat: any) => chat.id > lastSeen));
        } catch (error) {
          console.warn("Gagal memuat notifikasi platform", error);
        }
        return;
      }
      const botIds = notificationSettings.botId === "all"
        ? userBots.map((bot) => Number(bot.id)).filter(Boolean)
        : [Number(notificationSettings.botId === "active" ? activeBotId : notificationSettings.botId)].filter(Boolean);
      if (!botIds.length) { setChatNotifications([]); return; }
      try {
        const responses = await Promise.all(botIds.map((botId) => getChatLogs(botId)));
        if (!active) return;
        const chats = responses.flatMap((response, index) =>
          (response.data.data ?? []).map((chat: any) => ({ ...chat, botId: botIds[index] }))
        ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id);
        const visibleChats = chats.slice(0, notificationSettings.limit);
        setChatNotifications(visibleChats);
        setHasUnreadChats(visibleChats.some((chat: any) => chat.id > Number(localStorage.getItem(`chatNotificationsSeen:${chat.botId}`) || 0)));
      } catch (error) {
        console.warn("Gagal memuat notifikasi chat", error);
      }
    };
    void fetchChatNotifications();
    if (!notificationSettings.enabled) return () => { active = false; };
    const timer = window.setInterval(() => void fetchChatNotifications(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeBotId, userBots, notificationSettings]);

  const openMyTickets = async () => {
    setIsHelpOpen(false);
    setIsTicketsOpen(true);
    setIsTicketsLoading(true);
    setReplyFeedback("");
    try {
      const { data } = await getSupportTickets();
      setMyTickets(Array.isArray(data?.data) ? data.data : []);
    } catch {
      setMyTickets([]);
    } finally {
      setIsTicketsLoading(false);
    }
  };

  const sendTicketReply = async (ticketId: number) => {
    const body = replyBody.trim();
    if (!body) return;
    setReplyBusy(true);
    setReplyFeedback("");
    try {
      const { data } = await replySupportTicket(ticketId, body);
      setReplyFeedback(data?.message || "Balasan terkirim.");
      setReplyBody("");
      await openMyTickets();
      setIsTicketsOpen(true);
    } catch (error: any) {
      setReplyFeedback(error?.response?.data?.message || "Gagal mengirim balasan.");
    } finally {
      setReplyBusy(false);
    }
  };

  const toggleTicketStatus = async (ticketId: number, status: "open" | "closed") => {
    setReplyBusy(true);
    setReplyFeedback("");
    try {
      const { data } = await updateSupportTicketStatus(ticketId, status);
      setReplyFeedback(data?.message || "Status diperbarui.");
      await openMyTickets();
      setIsTicketsOpen(true);
    } catch (error: any) {
      setReplyFeedback(error?.response?.data?.message || "Gagal mengubah status tiket.");
    } finally {
      setReplyBusy(false);
    }
  };

  const openNotifications = () => {
    setIsNotificationsOpen((open) => !open);
    if (!isNotificationsOpen) {
      if (localStorage.getItem("role") === "SUPER_ADMIN") {
        const newestId = Math.max(0, ...chatNotifications.map((chat) => Number(chat.id) || 0));
        if (newestId) localStorage.setItem("platformNotificationsSeen", String(newestId));
      } else {
        for (const chat of chatNotifications) {
          const key = `chatNotificationsSeen:${chat.botId}`;
          const seen = Number(localStorage.getItem(key) || 0);
          if (Number(chat.id) > seen) localStorage.setItem(key, String(chat.id));
        }
      }
      setHasUnreadChats(false);
    }
  };

  const handleProjectSwitch = (newId: string) => {
    setIsSwitching(true);
    localStorage.setItem('activeBotId', newId);
    setActiveBotId(newId);

    setTimeout(() => {
      window.location.reload();
    }, 800);
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newBotName.trim()) {
      alert("Nama project tidak boleh kosong");
      return;
    }

    setIsCreatingBot(true);
    try {
      const response = await createProject(newBotName);

      // Struktur respons bisa: { data: { bot: { id } } } atau { bot: { id } } atau { id }
      const newBotId = (response.data.data?.bot?.id || response.data.bot?.id || response.data.id).toString();

      localStorage.setItem('activeBotId', newBotId);
      setActiveBotId(newBotId);
      setIsModalOpen(false);
      setNewBotName("");

      setTimeout(() => {
        window.location.reload();
      }, 500);
    } catch (error: any) {
      console.error("🔴 [CreateBot] Error:", error);
      alert(error.response?.data?.message || "Gagal membuat project baru. Silakan coba lagi.");
    } finally {
      setIsCreatingBot(false);
    }
  };

  const role = (() => {
    try {
      const cached = localStorage.getItem("role");
      if (cached) return cached;
      const token = localStorage.getItem("token");
      if (!token) return "USER";
      return JSON.parse(atob(token.split(".")[1] || "")).role || "USER";
    } catch {
      return "USER";
    }
  })();

  const menuItems = role === "SUPER_ADMIN"
    ? [
        { icon: LayoutDashboard, label: "Ringkasan Platform", href: "/dashboard" },
        { icon: CreditCard, label: "Pembayaran & Langganan", href: "/dashboard/admin/payment" },
        { icon: Users, label: "Manajemen Pengguna", href: "/dashboard/admin/users" },
        { icon: Cpu, label: "Konfigurasi AI", href: "/dashboard/admin/ai-config" },
        { icon: Activity, label: "Monitoring API", href: "/dashboard/admin/api-usage" },
        { icon: MessageCircleQuestion, label: "Analitik Global", href: "/dashboard/admin/questions" },
        { icon: MessageSquareWarning, label: "Celah Pengetahuan", href: "/dashboard/gaps" },
      ]
    : [
        { icon: LayoutDashboard, label: "Dashboard", href: "/dashboard" },
        { icon: Database, label: "Knowledge Base", href: "/dashboard/knowledge" },
        { icon: MessageSquareWarning, label: "Celah Pengetahuan", href: "/dashboard/gaps" },
        { icon: Bot, label: "Profil Bot", href: "/dashboard/personality" },
        { icon: MessageSquare, label: "Playground", href: "/dashboard/playground" },
        { icon: ShoppingBag, label: "Pesanan", href: "/dashboard/orders" },
        { icon: Settings, label: "Integrasi", href: "/dashboard/integration" },
        { icon: CreditCard, label: "Pembayaran", href: "/dashboard/payment" },
      ];

  const allMenuItems = menuItems;

  // Judul + subjudul header per halaman
  const pageMeta: Record<string, { title: string; subtitle: string }> = {
    "/dashboard": { title: role === "SUPER_ADMIN" ? "Ringkasan Platform" : "Dashboard", subtitle: role === "SUPER_ADMIN" ? "Operasional global JagoBot" : "Kelola chatbot bisnis Anda" },
    "/dashboard/knowledge": { title: "Knowledge Base", subtitle: "Latih bot dengan pengetahuan toko Anda" },
    "/dashboard/personality": { title: "Profil Bot", subtitle: "Atur gaya bicara & kepribadian bot" },
    "/dashboard/playground": { title: "Playground", subtitle: "Uji coba respon bot Anda" },
    "/dashboard/integration": { title: "Integrasi", subtitle: "Hubungkan channel komunikasi bisnis" },
    "/dashboard/orders": { title: "Pesanan", subtitle: "Pesanan yang dicatat agen dari percakapan" },
    "/dashboard/api": { title: "Manajemen API", subtitle: "Kelola kunci API untuk integrasi eksternal" },
    "/dashboard/analytics": { title: "Analitik", subtitle: "Pantau performa chatbot Anda" },
    "/dashboard/payment": { title: "Pembayaran", subtitle: "Kelola paket & langganan Anda" },
    "/dashboard/gaps": { title: "Celah Pengetahuan", subtitle: "Pertanyaan yang belum bisa dijawab bot" },
  };
  const currentMeta = pageMeta[location.pathname] || {
    title: allMenuItems.find((item) => item.href === location.pathname)?.label || "Dashboard",
    subtitle: "Kelola chatbot bisnis Anda",
  };

  return (
    <div className="flex min-h-screen overflow-hidden bg-surface transition-colors duration-300 dark:bg-surface-dark">
      {/* ── Sidebar ─────────────────────────────────────────── */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-border-subtle bg-white text-neutral-800 transition-transform duration-300 ease-out dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 lg:translate-x-0",
          isSidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center px-6 pb-6 pt-8">
          <Logo iconSize={38} />
        </div>

        <nav className="custom-scrollbar flex-1 space-y-1 overflow-y-auto px-4">
          <p className="mb-3 ml-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-400">
            Menu Utama
          </p>
          {allMenuItems.map((item) => (
            <SidebarItem
              key={item.href}
              icon={item.icon}
              label={item.label}
              href={item.href}
              active={location.pathname === item.href}
              badge={item.href === "/dashboard/orders" ? pendingOrders : undefined}
            />
          ))}
        </nav>

        <div className="mt-auto" />
      </aside>

      {/* ── Area konten ─────────────────────────────────────── */}
      <div className="flex h-screen flex-1 flex-col overflow-hidden lg:ml-64">
        <header className="sticky top-0 z-40 flex shrink-0 items-center justify-between border-b border-border-subtle bg-white/80 px-4 py-3 backdrop-blur-md transition-colors dark:border-neutral-800 dark:bg-surface-dark/80 lg:px-6">
          <button
            className="mr-2 rounded-lg p-2 text-neutral-600 transition-colors hover:bg-neutral-100 focus-ring dark:text-neutral-300 dark:hover:bg-neutral-800 lg:hidden"
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
          >
            {isSidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>

          <div className="hidden flex-1 items-center gap-4 lg:flex">
            <div>
              <h1 className="font-display text-sm font-bold tracking-tight text-neutral-900 dark:text-white">
                {currentMeta.title}
              </h1>
              <p className="text-[11px] font-medium text-neutral-400">{currentMeta.subtitle}</p>
            </div>

            {role !== "SUPER_ADMIN" && <div className="ml-2 flex items-center gap-2 border-l border-border-subtle pl-4 dark:border-neutral-800">
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                Project
              </span>
              <div className="relative">
                <select
                  value={activeBotId || ''}
                  onChange={(e) => {
                    const selectedValue = e.target.value;
                    if (selectedValue === 'new_project') {
                      setIsModalOpen(true);
                      return;
                    }
                    handleProjectSwitch(selectedValue);
                  }}
                  className="min-w-[180px] cursor-pointer appearance-none rounded-xl border border-neutral-200 bg-white py-2 pl-3 pr-9 text-xs font-semibold text-neutral-800 shadow-soft outline-none transition-all hover:shadow-hover-blue focus-ring dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                >
                  {userBots.length === 0 && (
                    <option value="" disabled>
                      Belum ada project
                    </option>
                  )}
                  {userBots.map((bot) => (
                    <option key={bot.id} value={bot.id.toString()}>
                      {bot.nama_bot}
                    </option>
                  ))}
                  <option value="new_project" className="font-semibold text-accent-blue">
                    + Tambah Project Baru
                  </option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              </div>
              <button
                onClick={() => setIsModalOpen(true)}
                className="flex items-center gap-1.5 rounded-xl border border-accent-blue/25 bg-accent-blue/5 p-2 text-accent-blue shadow-soft transition-colors hover:bg-accent-blue/10 focus-ring dark:border-accent-blue/30 dark:bg-accent-blue/15 dark:text-accent-blue-light"
                title="Tambah Project Baru"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Status online */}
            <Badge variant="success" dot pulseDot className="mr-1 hidden md:inline-flex">
              Online
            </Badge>

            {/* Pusat Bantuan */}
            <div className="relative">
              <button
                onClick={() => setIsHelpOpen(!isHelpOpen)}
                className="rounded-xl border border-transparent p-2 text-neutral-500 transition-all hover:bg-neutral-50 hover:text-neutral-800 hover:shadow-soft focus-ring dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                title="Help Center"
              >
                <HelpCircle size={18} />
              </button>

              {isHelpOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setIsHelpOpen(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-64 overflow-hidden rounded-2xl border border-border-subtle bg-white py-2 shadow-pop animate-pop-in dark:border-neutral-800 dark:bg-neutral-900">
                    <div className="mb-2 border-b border-border-subtle px-4 py-3 dark:border-neutral-800">
                      <h3 className="text-xs font-bold uppercase tracking-widest text-neutral-900 dark:text-white">Pusat Bantuan</h3>
                      <p className="mt-0.5 text-[11px] text-neutral-400">Kami siap membantu Anda</p>
                    </div>

                    <a
                      href={`https://wa.me/${SUPPORT_WHATSAPP}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-neutral-600 transition-all hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60 dark:hover:text-white"
                    >
                      <MessageSquare size={14} className="text-accent-green" />
                      Chat WhatsApp Support
                    </a>

                    <Link
                      to="/dashboard/docs"
                      onClick={() => setIsHelpOpen(false)}
                      className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-neutral-600 transition-all hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60 dark:hover:text-white"
                    >
                      <Database size={14} className="text-accent-blue" />
                      Dokumentasi JagoBot
                    </Link>

                    <button
                      type="button"
                      onClick={() => {
                        setIsHelpOpen(false);
                        setIsTicketOpen(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-neutral-600 transition-all hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60 dark:hover:text-white"
                    >
                      <RefreshCw size={14} className="text-accent-orange" />
                      Kirim Tiket Bantuan
                    </button>

                    <button
                      type="button"
                      onClick={openMyTickets}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-neutral-600 transition-all hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60 dark:hover:text-white"
                    >
                      <ListChecks size={14} className="text-accent-violet" />
                      Tiket Saya
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Notifikasi */}
            <div className="relative">
              <button
                onClick={openNotifications}
                className="relative rounded-xl border border-transparent p-2 text-neutral-500 transition-all hover:bg-neutral-50 hover:text-neutral-800 hover:shadow-soft focus-ring dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              >
                <Bell size={18} />
                {(hasUnreadChats || pendingOrders > 0) && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full border-2 border-white bg-accent-pink dark:border-surface-dark" />}
              </button>

              {isNotificationsOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setIsNotificationsOpen(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-80 overflow-hidden rounded-2xl border border-border-subtle bg-white shadow-pop animate-pop-in dark:border-neutral-800 dark:bg-neutral-900">
                    <div className="flex items-center justify-between border-b border-border-subtle p-4 dark:border-neutral-800">
                      <h3 className="text-xs font-bold uppercase tracking-widest text-neutral-900 dark:text-white">Notifikasi Masuk</h3>
                      <Link to="/dashboard/notifications?tab=settings" onClick={() => setIsNotificationsOpen(false)} className="text-[11px] font-semibold text-accent-blue hover:underline">
                        Pengaturan
                      </Link>
                    </div>
                    <div className="max-h-64 overflow-y-auto custom-scrollbar">
                      {pendingOrders > 0 && (
                        <Link to="/dashboard/orders" onClick={() => setIsNotificationsOpen(false)} className="block border-b border-border-subtle/60 bg-accent-orange/5 p-4 transition-colors hover:bg-accent-orange/10 dark:border-neutral-800/60">
                          <p className="mb-0.5 text-xs font-semibold text-accent-orange-dark dark:text-accent-orange-light">
                            {pendingOrders} pesanan menunggu konfirmasi
                          </p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                            Pesanan dari agen belum diproses. Klik untuk memeriksa.
                          </p>
                        </Link>
                      )}
                      {chatNotifications.length === 0 && pendingOrders === 0 ? (
                        <p className="p-4 text-xs text-neutral-500">Belum ada chat terbaru.</p>
                      ) : chatNotifications.map((chat) => (
                        <Link key={chat.id} to="/dashboard/chat-logs" onClick={() => setIsNotificationsOpen(false)} className="block border-b border-border-subtle/60 p-4 transition-colors last:border-b-0 hover:bg-neutral-50 dark:border-neutral-800/60 dark:hover:bg-neutral-800/40">
                          <p className="mb-0.5 text-xs font-semibold text-neutral-800 dark:text-neutral-100">
                            {localStorage.getItem("role") === "SUPER_ADMIN"
                              ? `Chat baru · ${[chat.storeName, chat.botName].filter(Boolean).join(" · ") || chat.platform}`
                              : `Pesan baru · ${chat.platform}`}
                          </p>
                          <p className="line-clamp-1 text-[11px] text-neutral-500 dark:text-neutral-400">{chat.userMessage}</p>
                          <p className="mt-1.5 text-[10px] font-medium text-neutral-400">{new Date(chat.createdAt).toLocaleString("id-ID")}</p>
                        </Link>
                      ))}
                    </div>
                    <Link
                      to="/dashboard/notifications"
                      onClick={() => setIsNotificationsOpen(false)}
                      className="block border-t border-border-subtle p-3 text-center text-[11px] font-bold uppercase tracking-widest text-accent-blue transition-colors hover:bg-accent-blue/5 hover:text-accent-blue-dark dark:border-neutral-800 dark:text-accent-blue-light dark:hover:bg-neutral-800/40"
                    >
                      Lihat Semua Notifikasi
                    </Link>
                  </div>
                </>
              )}
            </div>

            {/* Tema */}
            <button
              onClick={toggleTheme}
              className="rounded-xl border border-transparent p-2 text-neutral-500 transition-all hover:bg-neutral-50 hover:text-neutral-800 hover:shadow-soft focus-ring dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              title={theme === "light" ? "Mode Gelap" : "Mode Terang"}
            >
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>

            {/* Profil */}
            <div className="relative ml-1">
              <button
                onClick={() => setIsProfileOpen(!isProfileOpen)}
                className="flex items-center gap-3 rounded-xl py-1 pl-3 transition-colors hover:bg-neutral-50 focus-ring dark:hover:bg-neutral-800/60"
              >
                <div className="hidden text-right sm:block">
                  <p className="text-xs font-bold leading-tight text-neutral-900 dark:text-white">
                    {role === "SUPER_ADMIN" ? "JagoBot Platform" : profile.toko}
                  </p>
                  <p className="text-[10px] font-medium leading-tight text-neutral-400">
                    {role === "SUPER_ADMIN" ? "Super Admin" : profile.nama}
                  </p>
                </div>

                <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent-blue to-accent-violet text-[11px] font-bold uppercase text-white shadow-soft">
                  {role === "SUPER_ADMIN" ? "SA" : profile.toko && profile.toko.trim() !== ""
                    ? profile.toko.split(' ').map(n => n[0]).join('').substring(0, 2)
                    : "JB"}
                  <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-accent-green dark:border-surface-dark" />
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
              </button>

              {isProfileOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setIsProfileOpen(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-56 overflow-hidden rounded-2xl border border-border-subtle bg-white py-2 shadow-pop animate-pop-in dark:border-neutral-800 dark:bg-neutral-900">
                    <div className="mb-2 border-b border-border-subtle px-4 py-3 dark:border-neutral-800">
                      <p className="truncate text-xs font-bold text-neutral-900 dark:text-white">{role === "SUPER_ADMIN" ? "JagoBot Platform" : profile.toko}</p>
                                            <p className="truncate text-[11px] font-medium text-neutral-400">{role === "SUPER_ADMIN" ? "Super Admin" : profile.nama}</p>
                    </div>

                    <Link
                      to="/dashboard/profile"
                      onClick={() => setIsProfileOpen(false)}
                      className="flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-neutral-600 transition-all hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60 dark:hover:text-white"
                    >
                      <User size={14} />
                      Profil Saya
                    </Link>

                    <div className="mx-2 my-1 h-px bg-border-subtle dark:bg-neutral-800" />

                    <button
                      onClick={() => {
                        localStorage.clear();
                        navigate("/");
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-medium text-accent-pink transition-all hover:bg-accent-pink/10"
                    >
                      <LogOut size={14} />
                      Logout / Keluar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className={cn(
          "flex-1 custom-scrollbar",
          pageBgRoutes[location.pathname] || "page-bg-minimal",
          location.pathname === "/dashboard/playground" ? "overflow-hidden p-0" : "overflow-y-auto p-4 lg:p-8"
        )}>
          <div className={cn("mx-auto", location.pathname === "/dashboard/playground" ? "flex h-full max-w-none items-center justify-center p-5" : "max-w-7xl")}>
            {children}
          </div>
        </main>
      </div>

      {isSidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-neutral-950/50 backdrop-blur-sm lg:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Overlay berpindah project */}
      {isSwitching && (
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-brand-navy/80 backdrop-blur-md transition-all duration-500">
          <div className="relative">
            <div className="h-16 w-16 animate-spin rounded-full border-4 border-white/15 border-t-accent-blue-light"></div>
            <RefreshCw className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 animate-pulse text-accent-blue-light" />
          </div>
          <p className="mt-6 animate-pulse text-sm font-bold uppercase tracking-[0.3em] text-white">Berpindah Project...</p>
          <p className="mt-2 text-xs font-medium text-slate-400">Menyiapkan Knowledge Base & Statistik...</p>
        </div>
      )}

      {/* Modal buat project baru */}
      <Modal
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setNewBotName("");
        }}
        title="Buat Project Baru"
        description="Masukkan nama untuk project UMKM Anda yang baru"
        icon={Plus}
      >
        <form onSubmit={handleCreateBot} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400">Nama Project</label>
            <Input
              type="text"
              value={newBotName}
              onChange={(e) => setNewBotName(e.target.value)}
              placeholder="Misal: Toko Online Aku"
              disabled={isCreatingBot}
              autoFocus
            />
          </div>

          <div className="flex gap-2.5 pt-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setIsModalOpen(false);
                setNewBotName("");
              }}
              disabled={isCreatingBot}
            >
              Batal
            </Button>
            <Button type="submit" className="flex-1" disabled={isCreatingBot || !newBotName.trim()}>
              {isCreatingBot ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Membuat...
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  Buat Project
                </>
              )}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal kirim tiket bantuan */}
      <Modal
        open={isTicketOpen}
        onClose={() => {
          setIsTicketOpen(false);
          setTicketFeedback(null);
        }}
        title="Kirim Tiket Bantuan"
        description="Jelaskan kendala Anda, tim JagoBot akan menindaklanjuti."
        icon={HelpCircle}
      >
        {ticketFeedback ? (
          <div className="space-y-4">
            <div
              className={
                ticketFeedback.type === "success"
                  ? "rounded-2xl border border-accent-green/25 bg-accent-green/10 p-4 text-sm text-accent-green-dark dark:text-accent-green-light"
                  : "rounded-2xl border border-accent-pink/25 bg-accent-pink/10 p-4 text-sm text-accent-pink-dark dark:text-accent-pink-light"
              }
            >
              {ticketFeedback.text}
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setIsTicketOpen(false);
                setTicketFeedback(null);
              }}
            >
              Tutup
            </Button>
          </div>
        ) : (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setIsTicketSending(true);
              setTicketFeedback(null);
              try {
                await createSupportTicket({
                  subject: ticketSubject.trim(),
                  message: ticketMessage.trim(),
                  category: ticketCategory,
                });
                setTicketFeedback({
                  type: "success",
                  text: "Tiket berhasil dikirim. Tim kami akan menghubungi Anda lewat email terdaftar.",
                });
                setTicketSubject("");
                setTicketMessage("");
                setTicketCategory("umum");
              } catch (error: any) {
                setTicketFeedback({
                  type: "error",
                  text:
                    error?.response?.data?.message ||
                    "Gagal mengirim tiket. Coba lagi sebentar atau hubungi WhatsApp support.",
                });
              } finally {
                setIsTicketSending(false);
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                Kategori
              </label>
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value)}
                disabled={isTicketSending}
                className="w-full cursor-pointer rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800 outline-none transition-all focus:border-accent-blue focus-ring dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
              >
                <option value="umum">Umum</option>
                <option value="teknis">Teknis / Error</option>
                <option value="pembayaran">Pembayaran & Langganan</option>
                <option value="pengetahuan">Knowledge Base & Jawaban Bot</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                Judul Tiket
              </label>
              <Input
                type="text"
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Misal: Bot tidak menjawab pertanyaan menu"
                disabled={isTicketSending}
                maxLength={160}
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                Deskripsi Masalah
              </label>
              <textarea
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                placeholder="Ceritakan langkah yang Anda lakukan, apa yang diharapkan, dan apa yang terjadi."
                rows={5}
                disabled={isTicketSending}
                maxLength={4000}
                className="w-full resize-none rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800 outline-none transition-all focus:border-accent-blue focus-ring dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
              />
              <p className="text-[11px] text-neutral-400">
                {ticketMessage.trim().length}/4000 karakter
              </p>
            </div>

            <div className="flex gap-2.5 pt-1">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setIsTicketOpen(false);
                  setTicketFeedback(null);
                }}
                disabled={isTicketSending}
              >
                Batal
              </Button>
              <Button
                type="submit"
                className="flex-1"
                disabled={isTicketSending || ticketSubject.trim().length < 3 || ticketMessage.trim().length < 10}
              >
                {isTicketSending ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Mengirim...
                  </>
                ) : (
                  "Kirim Tiket"
                )}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal daftar tiket (termasuk eskalasi dari agen) */}
      <Modal
        open={isTicketsOpen}
        onClose={() => { setIsTicketsOpen(false); setActiveTicketId(null); setReplyFeedback(""); }}
        title="Tiket Saya"
        description="Tiket yang Anda kirim dan eskalasi dari agen bot."
        icon={ListChecks}
      >
        {isTicketsLoading ? (
          <div className="flex justify-center py-8">
            <RefreshCw className="h-5 w-5 animate-spin text-accent-blue" />
          </div>
        ) : myTickets.length === 0 ? (
          <p className="py-6 text-center text-xs text-neutral-500">Belum ada tiket.</p>
        ) : (
          <div className="max-h-[26rem] space-y-2.5 overflow-y-auto custom-scrollbar pr-1">
            {myTickets.map((ticket) => {
              const isOpen = activeTicketId === ticket.id;
              const messages = Array.isArray(ticket.messages) ? ticket.messages : [];
              return (
                <div key={ticket.id} className="rounded-2xl border border-border-subtle dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setActiveTicketId(isOpen ? null : ticket.id)}
                    className="flex w-full items-start justify-between gap-2 p-3.5 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-neutral-800 dark:text-neutral-100">
                        #{ticket.id} · {ticket.subject}
                      </p>
                      <p className="mt-1 text-[10px] font-medium text-neutral-400">
                        {ticket.category}
                        {ticket.channel ? ` · ${ticket.channel}` : ""} · {new Date(ticket.createdAt).toLocaleString("id-ID")}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide",
                        ticket.status === "open"
                          ? "bg-accent-orange/10 text-accent-orange"
                          : "bg-accent-green/10 text-accent-green"
                      )}
                    >
                      {ticket.status === "open" ? "Terbuka" : "Selesai"}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="space-y-3 border-t border-border-subtle p-3.5 dark:border-neutral-800">
                      <p className="whitespace-pre-line rounded-xl bg-neutral-50 px-3 py-2 text-[11px] leading-relaxed text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
                        {ticket.message}
                      </p>

                      {messages.length > 0 && (
                        <div className="space-y-1.5">
                          {messages.map((msg: any) => (
                            <div
                              key={msg.id}
                              className={cn(
                                "max-w-[85%] rounded-xl px-3 py-2 text-[11px] leading-relaxed",
                                msg.sender === "admin"
                                  ? "ml-auto bg-accent-blue/10 text-neutral-700 dark:text-neutral-200"
                                  : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                              )}
                            >
                              <p className="mb-0.5 text-[9px] font-bold uppercase tracking-wide text-neutral-400">
                                {msg.sender === "admin" ? "Admin" : "Pelanggan"}
                              </p>
                              <p className="whitespace-pre-line">{msg.body}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {ticket.status === "open" ? (
                        <div className="flex gap-2">
                          <textarea
                            value={replyBody}
                            onChange={(e) => setReplyBody(e.target.value)}
                            rows={2}
                            disabled={replyBusy}
                            placeholder="Tulis balasan untuk pelanggan..."
                            className="flex-1 resize-none rounded-xl border border-border-subtle bg-white px-3 py-2 text-[11px] text-neutral-800 outline-none focus:border-accent-blue focus-ring dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                          />
                          <Button
                            type="button"
                            className="self-end px-3 py-2 text-[11px]"
                            disabled={replyBusy || !replyBody.trim()}
                            onClick={() => sendTicketReply(ticket.id)}
                          >
                            {replyBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Kirim"}
                          </Button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={replyBusy}
                          onClick={() => toggleTicketStatus(ticket.id, "open")}
                          className="text-[11px] font-semibold text-accent-blue hover:underline"
                        >
                          Buka kembali tiket
                        </button>
                      )}

                      {ticket.status === "open" && (
                        <button
                          type="button"
                          disabled={replyBusy}
                          onClick={() => toggleTicketStatus(ticket.id, "closed")}
                          className="text-[11px] font-semibold text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                        >
                          Tutup tiket
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {replyFeedback && (
          <p className="mt-3 rounded-xl bg-accent-blue/5 px-3 py-2 text-[11px] font-semibold text-accent-blue-dark dark:text-accent-blue-light">
            {replyFeedback}
          </p>
        )}
      </Modal>
    </div>
  );
};
