-- Eliminar saldo a favor (2026-12-14): soft delete con autor, como el resto.
ALTER TABLE "saldos_a_favor_cliente" ADD COLUMN "eliminadoPor" TEXT;
