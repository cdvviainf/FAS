-- Temporada del Asistente por usuario (2026-12-24, para pruebas). Null = la
-- predeterminada de la empresa (R5).
ALTER TABLE "usuarios" ADD COLUMN "asistenteTemporadaId" INTEGER;

ALTER TABLE "usuarios"
  ADD CONSTRAINT "usuarios_asistenteTemporadaId_fkey"
  FOREIGN KEY ("asistenteTemporadaId") REFERENCES "temporadas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
