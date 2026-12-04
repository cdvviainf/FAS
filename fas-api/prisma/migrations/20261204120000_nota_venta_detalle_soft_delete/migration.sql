-- Soft delete de líneas del Cierre Comercial: la línea ya no se borra
-- físicamente (las líneas de OC conservan la FK Restrict hacia ella).
ALTER TABLE "notas_venta_detalle" ADD COLUMN "eliminadoEn" TIMESTAMP(3);
ALTER TABLE "notas_venta_detalle" ADD COLUMN "eliminadoPor" TEXT;
