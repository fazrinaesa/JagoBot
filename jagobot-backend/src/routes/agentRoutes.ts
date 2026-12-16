import { Router } from 'express';
import { verifyToken } from '../middleware/authMiddleware';
import { listOrders, updateOrderStatus, listAgentActions } from '../controllers/agentController';

const router = Router();

router.get('/orders', verifyToken, listOrders);
router.patch('/orders/:id', verifyToken, updateOrderStatus);
router.get('/actions', verifyToken, listAgentActions);

export default router;
