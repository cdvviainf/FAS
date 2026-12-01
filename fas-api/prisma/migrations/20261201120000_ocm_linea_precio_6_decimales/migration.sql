-- Precio unitario de la OC de Materiales con 6 decimales (2026-12-01):
-- insumos de precio muy bajo (ej. 0,00234) se truncaban a 4 decimales.
-- 16,6 conserva los 10 dígitos enteros de 14,4: ampliar no pierde datos.
ALTER TABLE "orden_compra_material_linea" ALTER COLUMN "precioUnitario" TYPE DECIMAL(16,6);
