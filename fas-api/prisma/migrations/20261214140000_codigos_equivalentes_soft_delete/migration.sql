-- Códigos alternativos de Especie/Variedad/Categoría/Calibre pasan a soft delete
-- (2026-12-14): editar el maestro reemplazaba la lista con un deleteMany anidado,
-- rechazado por el candado sin-borrado-físico.
ALTER TABLE "especie_codigos_equivalentes"   ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "variedad_codigos_equivalentes"  ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "categoria_codigos_equivalentes" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "calibre_codigos_equivalentes"   ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
