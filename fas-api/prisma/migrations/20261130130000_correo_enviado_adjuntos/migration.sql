-- Correos con archivos adjuntos de un documento (2026-11-30): el correo de
-- cierre de la Solicitud de Inspección adjunta los archivos del cierre. Se
-- guarda el descriptor { tipo, id, ids[] }; el worker lee los binarios de la BD
-- al enviar o reintentar.

-- AlterTable
ALTER TABLE "correos_enviados" ADD COLUMN "adjuntos" JSONB;
