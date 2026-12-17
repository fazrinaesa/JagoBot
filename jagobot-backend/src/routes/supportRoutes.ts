import { Router } from 'express';
import { verifyToken } from '../middleware/authMiddleware';
import {
    createSupportTicket,
    listSupportTickets,
    replySupportTicket,
    updateSupportTicketStatus,
} from '../controllers/supportController';

const router = Router();

router.get('/tickets', verifyToken, listSupportTickets);
router.post('/tickets', verifyToken, createSupportTicket);
router.post('/tickets/:id/reply', verifyToken, replySupportTicket);
router.patch('/tickets/:id', verifyToken, updateSupportTicketStatus);

export default router;
