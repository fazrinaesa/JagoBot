-- Penyesuaian alur chatbot: percakapan multi-turn + penanda kualitas jawaban.
--
-- Sifat perubahan: ADITIF. Tidak ada tabel/kolom yang dihapus, tidak ada data
-- yang diubah. Baris ChatLog lama tetap valid karena semua kolom baru nullable.

-- ─── 1. Percakapan multi-turn ────────────────────────────────────────────────
CREATE TABLE "Conversation" (
    "id" SERIAL NOT NULL,
    "botId" INTEGER NOT NULL,
    "sessionKey" TEXT NOT NULL,
    "customerName" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'widget',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Conversation_botId_sessionKey_idx" ON "Conversation"("botId", "sessionKey");
CREATE INDEX "Conversation_botId_lastMessageAt_idx" ON "Conversation"("botId", "lastMessageAt");

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── 2. Penanda kualitas jawaban pada ChatLog ────────────────────────────────
ALTER TABLE "ChatLog" ADD COLUMN "answerSource" TEXT;
ALTER TABLE "ChatLog" ADD COLUMN "answered" BOOLEAN;
ALTER TABLE "ChatLog" ADD COLUMN "failReason" TEXT;
ALTER TABLE "ChatLog" ADD COLUMN "matchedKnowledgeId" INTEGER;
ALTER TABLE "ChatLog" ADD COLUMN "matchedKnowledgeTitle" TEXT;
ALTER TABLE "ChatLog" ADD COLUMN "matchScore" INTEGER;
ALTER TABLE "ChatLog" ADD COLUMN "conversationId" INTEGER;
ALTER TABLE "ChatLog" ADD COLUMN "channel" TEXT;

CREATE INDEX "ChatLog_botId_answered_createdAt_idx" ON "ChatLog"("botId", "answered", "createdAt");
CREATE INDEX "ChatLog_conversationId_idx" ON "ChatLog"("conversationId");

ALTER TABLE "ChatLog" ADD CONSTRAINT "ChatLog_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
