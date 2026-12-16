-- Tingkat kreativitas gaya jawaban bot ("rendah" | "sedang" | "tinggi").
--
-- Sifat perubahan: ADITIF. Kolom baru punya DEFAULT sehingga baris lama
-- otomatis bernilai "sedang" (temperature 0.3 — sama dengan perilaku sekarang).

ALTER TABLE "Bot" ADD COLUMN "creativity" TEXT NOT NULL DEFAULT 'sedang';
