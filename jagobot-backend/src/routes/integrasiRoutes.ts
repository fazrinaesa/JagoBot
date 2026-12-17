import { Router } from 'express';
import { handlePublicChat, getPublicTicketMessages } from '../controllers/integrasiController';
import { requireActiveBotSubscription } from '../middleware/subscriptionMiddleware';
import { enforceTokenQuota } from '../middleware/quotaMiddleware';

const router = Router();

// Jalur ini TIDAK menggunakan middleware authenticateToken agar bisa diakses oleh widget dari luar
router.post('/chat', requireActiveBotSubscription, enforceTokenQuota, handlePublicChat);
// Polling balasan admin — tanpa auth (pelanggan toko tidak punya akun JagoBot).
router.get('/ticket/messages', getPublicTicketMessages);

export default router;
