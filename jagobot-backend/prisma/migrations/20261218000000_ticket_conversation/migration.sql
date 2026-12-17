-- Percakapan dua arah untuk tiket bantuan (admin <-> pelanggan).
--
-- Sifat perubahan: ADITIF. SupportTicket mendapat kolom opsional (channel,
-- sessionKey, botId) agar admin tahu ke mana harus membalas; TicketMessage
-- menyimpan balasan admin dan pesan pelanggan.

ALTER TABLE "SupportTicket" ADD COLUMN "channel" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN "sessionKey" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN "botId" INTEGER;

CREATE TABLE "TicketMessage" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "sender" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketMessage_ticketId_createdAt_idx" ON "TicketMessage"("ticketId", "createdAt");

ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_ticketId_fkey"
    FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
