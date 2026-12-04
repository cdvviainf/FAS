# Plan — Eliminar todo borrado físico (dic-2026)

> **Regla (Christian, 2026-12-04):** por definición **nunca** debe haber DELETE físico en FAS. Todo es soft delete (`eliminadoEn` / `eliminadoPor`), incluidas líneas de detalle, relaciones N:M, adjuntos y snapshots.
> Disparador: error 23001 al eliminar una línea del Cierre cuya OC estaba eliminada → ya corregido (`NotaVentaDetalle` soft delete, migración `20261204120000`).

## Inventario (verificado 2026-12-04 sobre `fas-api/src`)

**69 borrados físicos** (`delete` / `deleteMany` directos + `relacion: { deleteMany }` anidados). Sin SQL crudo `DELETE`/`TRUNCATE`. El schema tiene además **78 `onDelete: Cascade`** (solo actúan si se borra físicamente el padre).

### Fase 1 — Eliminaciones explícitas del usuario (mismo bug que el Cierre) · prioridad ALTA

| Archivo:línea | Tabla | Acción |
|---|---|---|
| compras/ordenes-compra/ordenes-compra.repository.ts:587 | `OrdenCompraLinea` | Eliminar línea de OC (pierde la traza Cierre↔OC y Recepción) |
| materiales/ordenes-compra/ordenes-compra.repository.ts:260 | `OrdenCompraMaterialLinea` | Eliminar línea OC Materiales |
| materiales/movimientos/movimientos.repository.ts:242 | `MovimientoDetalle` | Eliminar línea de Movimiento |
| operaciones/stock/stock.repository.ts:223 | `PalletLinea` | Editar lote: borra líneas quitadas (**stock**) |
| ventas/cobranza/factura-exportacion.repository.ts:441 | `DocumentoDte` | Descarta borrador DTE al editar |
| ventas/cobranza/factura-nacional.repository.ts:627, 827 | `DocumentoDte` | Al editar / anular factura |
| ventas/embarques/embarques.repository.ts:561, 1782 | `DocumentoDte` | Anular despacho / re-preparar Guía |
| config/integraciones/integraciones.repository.ts:153 | `IntegracionParametro` | Eliminar parámetro |
| calidad/reclamos/reclamos.repository.ts:714 | `ReclamoDocumento` | Eliminar adjunto |
| calidad/solicitudes/solicitudes.repository.ts:678 | `SolicitudInspeccionAdjunto` | Eliminar adjunto |
| compras/recepciones/recepciones.repository.ts:806 | `RecepcionAdjunto` | Eliminar adjunto |
| materiales/articulos/articulos.repository.ts:247 | `DocumentoArticulo` | Eliminar documento |
| productores/contratos/contratos.repository.ts:140 | `ProductorContratoAdjunto` | Eliminar adjunto |
| config/empresas/empresas.repository.ts:428 | `EmpresaLogo` | Quitar logo |
| config/especies-imagen/especies-imagen.repository.ts:22 | `EspecieImagen` | Quitar imagen |
| config/usuarios/usuarios.repository.ts:229, 255 | `UsuarioAvatar`, `UsuarioFirma` | Quitar avatar / firma |

### Fase 2 — Reemplazo de líneas al editar un documento (`deleteMany` + `create`)

| Archivo:línea | Tabla |
|---|---|
| compras/instructivo-embalaje/instructivo-embalaje.repository.ts:169 | `InstructivoEmbalajeDetalle` |
| calidad/solicitudes/solicitudes.repository.ts:311 | `SolicitudInspeccionLinea` |
| calidad/reclamos/reclamos.repository.ts:417 | `ReclamoPalletLinea` |
| materiales/recetas/recetas.repository.ts:77 | `RecetaDetalle` |
| productores/contratos/contratos.repository.ts:87 | `ProductorContratoLinea` |
| productores/proformas/proformas.repository.ts:172 | `ProformaProductorLinea` |
| productores/solicitudes-pago/solicitudes-pago.repository.ts:294 | `SolicitudPagoLinea` |
| ventas/cobranza/factura-exportacion.repository.ts:422 | `FacturaExportacionLinea` |
| ventas/cobranza/factura-nacional.repository.ts:607 | `FacturaNacionalLinea` |
| finanzas/generador-dte/generador-dte.repository.ts:238, 256 | `DocumentoManualLinea`, `DocumentoManualReferencia` |
| ventas/embarques/embarques.repository.ts:1403 | `EmbarqueStackingRango` |
| config/templates-carga/templates-carga.repository.ts:42 | `TemplateCargaCampo` |
| config/config.repository.ts:675 | `BodegaContacto` |
| config/entidades/entidades.repository.ts:32 | `EntidadRelacionCliente` (Notify/Consignatario) |
| config/empresas/empresas.repository.ts:460 | `EmpresaClausulaOc` |

### Fase 3 — Relaciones N:M / multiselect

| Archivo:línea | Tabla |
|---|---|
| compras/ordenes-compra/ordenes-compra.repository.ts:575 | `OrdenCompraLineaCalibre` |
| ventas/notas-venta/notas-venta.repository.ts:536 | `NotaVentaDetalleCalibre` |
| compras/instructivo-embalaje/instructivo-embalaje.repository.ts:180 | calidades permitidas del Instructivo |
| compras/ordenes-compra/ordenes-compra.repository.ts:381, 389, 621, 623 | `OrdenCompraSolicitudInspeccion`, `OrdenCompraInstructivoEmbalaje` (incluye la "liberación" al eliminar la OC) |
| calidad/solicitudes/solicitudes.repository.ts:298, 304, 435 | `SolicitudInspeccionAsignado`, `SolicitudInspeccionPais` |
| calidad/solicitudes/solicitudes.repository.ts:441, 442, 612, 615 | `SolicitudInspeccionDefecto`, `SolicitudInspeccionMadurez` (cierre borrador / reabrir) |
| calidad/reclamos/reclamos.repository.ts:514 | `ReclamoDefecto` |
| config/config.repository.ts:341, 379, 401 | `MercadoPais`, `DefectoEspecie`, `CaracteristicaMadurezEspecie` |
| config/notas-calidad / notas-condicion repository.ts:60 | `NotaCalidadEspecie`, `NotaCondicionEspecie` |
| config/conceptos-liquidacion/conceptos-liquidacion.repository.ts:54 | `ConceptoLiquidacionEspecie` |
| materiales/articulos/articulos.repository.ts:192, 195 | `ArticuloCodigoEquivalente`, `ArticuloEtiqueta` |
| config/perfiles/perfiles.repository.ts:110 | `PerfilAcceso` (**permisos**: hoy no queda historia de quién tenía acceso) |
| config/usuarios/usuarios.repository.ts:187 | `UsuarioEmpresa` |

### Fase 4 — Snapshots de cuotas regenerados

| Archivo:línea | Tabla |
|---|---|
| compras/ordenes-compra/ordenes-compra.repository.ts:358 | `OrdenCompraCuotaPago` |
| materiales/ordenes-compra/ordenes-compra.repository.ts:181 | `OrdenCompraMaterialCuotaPago` |
| ventas/notas-venta/notas-venta.repository.ts:331, 905 | `NotaVentaCuotaPago` |
| materiales/proformas-venta/proformas-venta.repository.ts:235 | `ProformaMaterialCuotaPago` |
| productores/proformas/proformas.repository.ts:165 | `ProformaProductorCuotaPago` |
| ventas/cobranza/factura-exportacion.repository.ts:470 | `FacturaExportacionCuota` |
| ventas/cobranza/factura-nacional.repository.ts:669 | `FacturaNacionalCuota` |
| config/condiciones-pago/condiciones-pago.repository.ts:65 | `CondicionPagoCuota` |

### Fase 5 — Candado para que no vuelva a pasar

1. **Extensión Prisma global** (en `src/lib/prisma.ts`, junto a `prisma-tenancy`) que lanza error ante `delete`/`deleteMany` en cualquier modelo. Lista blanca **solo** para las tablas técnicas de Better Auth (`Session`, `Account`, `Verification`), que usan el mismo cliente vía `prismaAdapter`.
2. **`onDelete: Cascade` → `Restrict`** en las 78 relaciones (un borrado físico accidental falla en vez de arrastrar hijos).
3. **Test de guarda** que falla si aparece `.delete(` / `.deleteMany(` / `deleteMany:` en `src/` fuera de la lista blanca.

## Diseño común (todas las fases)

- Cada tabla: `eliminadoEn DateTime?` + `eliminadoPor String?`.
- `@@unique` → **índice único parcial** `WHERE "eliminadoEn" IS NULL` en la migración (mismo patrón que los mantenedores nuevos), para que una fila eliminada no impida volver a crearla.
- **Toda lectura** filtra `eliminadoEn: null`: consultas directas, `include`/`select` anidados, `_count`, filtros `some`/`none`, y las vistas `QA/vista_*.sql`. Verificar en runtime (tsc no detecta un include anidado sin filtro).
- **Fases 2 y 3: actualizar por diferencia**, no "eliminar todo y recrear": se conservan las filas sin cambios (mismo `id`), se marcan eliminadas las quitadas y se crean solo las nuevas. Así no crecen las tablas con cada guardado y se mantienen los `id` que otros registros referencian.
- **Fase 4:** las cuotas anteriores quedan eliminadas con fecha (historia del snapshot).
- Cada fase: migración + tests de integración + QA Codex, igual que el resto.

## Estado

- [x] `NotaVentaDetalle` (2026-12-04) — migración `20261204120000`.
- [x] **Fase 1** (2026-12-04) — migración `20261204130000_soft_delete_fase1` (15 tablas; únicos de `documentos_dte` e `integracion_parametros` → índices parciales). Logo/imagen/avatar/firma: al volver a subir se reactiva la misma fila (son 1:1 con su padre).
- [x] **Candado activo** (adelanto de Fase 5, 2026-12-04):
  - `fas-api/src/lib/prisma-sin-borrado.ts`: extensión Prisma (la más externa) que rechaza `delete`/`deleteMany` directos o anidados. Lista blanca = Better Auth (`Session`, `Account`, `Verification`) + `MODELOS_BORRADO_PENDIENTE` (fases 2–4). Cada fase **quita** sus modelos.
  - `fas-api/tests/sin-borrado-fisico.test.ts`: recorre `src/` y `prisma/` (delete, deleteMany, anidados, `DELETE FROM`/`TRUNCATE`) contra la lista `PENDIENTES`, que solo puede achicarse.
- [ ] Fase 2 · [ ] Fase 3 (+ `ItemMenu`/`PerfilAcceso` en `prisma/seed.ts`) · [ ] Fase 4 · [ ] Fase 5 restante (`onDelete: Cascade` → `Restrict`)
- [ ] **Decisión pendiente:** `prisma/wipe-prod.ts` y `prisma/wipe-transaccional.ts` (TRUNCATE de reinicio total) quedan como excepción explícita en el test; ¿retirarlos ahora que hay operación real?

### Despliegue (Coolify)
1. Migraciones `20261204120000_nota_venta_detalle_soft_delete` y `20261204130000_soft_delete_fase1`.
2. Recrear **después** de migrar (usan `eliminadoEn`): `vista_th_gc`, `vista_th_embarques`, `vista_embarques_ampliada`, `vista_th_stock_fruta`.
