import './src/lib/env';
import express from 'express';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import authRoutes from './src/routes/authRoutes';
import oauthRoutes from './src/routes/oauthRoutes';
import dotenv from 'dotenv';
import dashboardRoutes from './src/routes/dashboardRoutes';
import chatRoutes from './src/routes/chatRoutes'; // <-- TAMBAHKA
import knowledgeRoutes from './src/routes/knowledgeRoutes';
import botRoutes from './src/routes/botRoutes';
import userRoutes from './src/routes/userRoutes';
import integrasiRoutes from './src/routes/integrasiRoutes';
import paymentRoutes from './src/routes/paymentRoutes';
import sheetsRoutes from './src/routes/sheetsRoutes';
import telegramRoutes from './src/routes/telegramRoutes';
import adminRoutes from './src/routes/adminRoutes';
import supportRoutes from './src/routes/supportRoutes';
import agentRoutes from './src/routes/agentRoutes';
import { startSheetPolling } from './src/lib/googleSheets';
import { startTelegramPolling } from './src/controllers/telegramController';

console.log("DEBUG API KEY:", process.env.GEMINI_API_KEY ? "ADA ✅" : "KOSONG ❌");
console.log("DEBUG SUPABASE URL:", process.env.SUPABASE_URL ? "ADA ✅" : "KOSONG ❌");
console.log("Starting server..."); // Trigger restart
const app = express();

// =======================================================
// PENYESUAIAN LANGKAH 3: MENYAJIKAN FILE STATIS (PUBLIC)
// =======================================================
const backendDir = __dirname;
app.use(express.static(path.join(backendDir, 'public')));
// Anchor uploads to this backend, independent of the process working directory.
app.use('/uploads', express.static(path.join(backendDir, 'uploads')));

const allowedOrigins = [
    'http://localhost:5177',
    'http://localhost:5000',
    'https://jagobot.jagoai.dev',
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL.replace(/\/$/, '')] : []),
];

// Widget publik dipasang di website klien mana pun, jadi endpoint ini
// sengaja terbuka. Didaftarkan sebelum CORS global agar tidak tertimpa.
app.use('/api/public', cors({
    origin: '*',
    methods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type']
}));

app.use(cors({
    origin: (origin, callback) => {
        // Tanpa Origin (curl, health check, same-origin) selalu diizinkan.
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());

// Pintu utama API
app.use('/api/auth/oauth', oauthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/bot', botRoutes);
app.use('/api/user', userRoutes);
app.use('/api/public', integrasiRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/sheets', sheetsRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Untuk development local
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server JagoBot jalan di http://localhost:${PORT}`);
    // Start Telegram long polling when no public HTTPS webhook base is set.
    startTelegramPolling();
    // Start Google Sheets polling if GOOGLE_CLIENT_ID is configured
    if (process.env.GOOGLE_CLIENT_ID) {
        startSheetPolling();
    } else {
        console.log('[Sheets] Google Sheets integration disabled (GOOGLE_CLIENT_ID not set)');
    }
});

// Error handler: ubah kegagalan upload (multer) menjadi 4xx yang jelas,
// bukan 500 generik yang membingungkan pengguna.
app.use((err: any, _req: any, res: any, next: any) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ message: 'Ukuran file terlalu besar. Maksimal 5MB.' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ message: 'Field upload tidak sesuai. Gunakan field "proof".' });
    }
    if (typeof err.message === 'string' && err.message.includes('Format tidak didukung')) {
        return res.status(400).json({ message: err.message });
    }
    return next(err);
});

// Produksi: sajikan hasil build frontend dari folder dist di root repo (satu domain).
// Didaftarkan setelah API agar /api/* tidak tertangkap fallback SPA.
const frontendDist = path.join(__dirname, '../dist');
if (fs.existsSync(path.join(frontendDist, 'index.html'))) {
    app.use(
        express.static(frontendDist, {
            // index.html tidak boleh di-cache: kalau hash aset berubah, browser
            // harus mengambil HTML baru agar tidak meminta CSS/JS yang sudah hilang.
            setHeaders: (res, filePath) => {
                if (filePath.endsWith('index.html')) {
                    res.setHeader('Cache-Control', 'no-store, must-revalidate');
                }
            },
        })
    );
    app.get(/^\/(?!api\/).*/, (req, res) => {
        // Jangan kirim index.html untuk berkas statis yang tidak ada.
        // Kalau HTML dilayani sebagai .js, browser gagal parse dan halaman
        // jadi putih kosong tanpa pesan yang jelas.
        if (/\.[a-z0-9]+$/i.test(req.path)) {
            return res.status(404).type('text/plain').send('Aset tidak ditemukan');
        }
        res.sendFile(path.join(frontendDist, 'index.html'));
    });
    console.log(`[Static] Frontend disajikan dari ${frontendDist}`);
} else {
    console.log('[Static] dist frontend belum ada — jalankan "npm run build" di root repo.');
}

export default app;