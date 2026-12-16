import { Router } from 'express';
import { verifyToken } from '../middleware/authMiddleware';
import { createSupportTicket, listSupportTickets } from '../controllers/supportController';

const router = Router();

router.get('/tickets', verifyToken, listSupportTickets);
router.post('/tickets', verifyToken, createSupportTicket);

export default router;
