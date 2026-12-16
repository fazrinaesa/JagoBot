-- Agentic AI: pesanan pelanggan + jejak audit pemanggilan tool.
--
-- Sifat perubahan: ADITIF. Tidak ada tabel/kolom yang dihapus atau diubah.
-- Bot.agenticEnabled default false sehingga perilaku bot lama tidak berubah.

-- ─── 1. Sakelar mode agen per bot ────────────────────────────────────────────
ALTER TABLE "Bot" ADD COLUMN "agenticEnabled" BOOLEAN NOT NULL DEFAULT false;

-- ─── 2. Pesanan ──────────────────────────────────────────────────────────────
CREATE TABLE "Order" (
    "id" SERIAL NOT NULL,
    "botId" INTEGER NOT NULL,
    "sessionKey" TEXT NOT NULL,
    "customerName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "total" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Order_botId_sessionKey_idx" ON "Order"("botId", "sessionKey");
CREATE INDEX "Order_botId_status_idx" ON "Order"("botId", "status");

ALTER TABLE "Order" ADD CONSTRAINT "Order_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OrderItem" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "product" TEXT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "unitPrice" INTEGER,
    "lineTotal" INTEGER,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── 3. Jejak audit tool agen ────────────────────────────────────────────────
CREATE TABLE "AgentAction" (
    "id" SERIAL NOT NULL,
    "botId" INTEGER NOT NULL,
    "chatLogId" INTEGER,
    "tool" TEXT NOT NULL,
    "arguments" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentAction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentAction_botId_createdAt_idx" ON "AgentAction"("botId", "createdAt");

ALTER TABLE "AgentAction" ADD CONSTRAINT "AgentAction_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
