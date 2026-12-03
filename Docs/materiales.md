# Módulo: Materiales — FAS (Frutera Agrosan Sistema)

> **Spec de módulo para desarrollo autónomo con Claude Code.**
> Extiende `CLAUDE.md` (contrato global del repo). No repite reglas globales; solo el slice vertical de este módulo.
>
> | | |
> |---|---|
> | **Etapa** | 1 — Operación core |
> | **Key user** | Bernardo (Materiales) |
> | **Backend** | `fas-api` · Fastify 5 + Prisma + PostgreSQL 17 |
> | **Frontend** | `fas-web` · Next.js 15 (App Router) + shadcn/ui |
> | **Depende de** | Compras (`Proveedor`), Gestión Productores, Ventas (`Cliente`), Auth |
> | **Alimenta a** | Finanzas/Costos, Liquidaciones |
> | **Reutilizable por** | Módulo Fruta (mantenedor de tipos de movimiento es transversal) |
> | **Estado** | Listo para desarrollo (decisiones cerradas con default) |

---


> **Supersesión (2026-11-16) — Temporada en cabeceras.** Ver `00-entorno-general.md` §6 (E3, supersesión 2026-11-16), que manda sobre lo de esta sección: la temporada del selector superior viaja en la cabecera `X-Temporada-Id`, **no es un campo de formulario ni del body**, se fija al crear (hijos ← padre) y **no se cambia**; todos los listados filtran por la temporada activa. Movimiento (← cabecera; el inverso ← original), OC de Materiales (← cabecera) y Proforma de Materiales (← Movimiento) tienen `temporadaId` NOT NULL. Filtran los listados de Movimientos, OC y Proformas; Kardex/PMP y saldos de bodega NO (son continuos entre temporadas).

## 0. Contexto para Claude Code

El módulo de Materiales administra el **maestro de artículos** de embalaje (embalajes, envases, materiales de embalaje y servicios), sus **recetas** de producción, el **registro de movimientos** (entradas/salidas/traslados) sobre un **mantenedor dinámico de tipos de movimiento**, y un **analizador de stock por receta**. El consumo valorizado alimenta la matriz de costos y la liquidación al productor.

Código backend en `fas-api/src/modules/materiales/`, frontend en `fas-web/app/(app)/materiales/`. Capas: `schema (zod) → repository → service → routes (Fastify plugin)`.

---

## 1. Objetivo

Permitir a Bernardo: (a) mantener el catálogo de artículos con su costeo y stock crítico, (b) definir recetas por embalaje, (c) registrar movimientos de stock con tipos configurables, y (d) consultar, dada una producción de embalajes, si hay stock de los componentes por bodega, con estados accionables.

---

## 2. Alcance

**Construye (4 sub-módulos):**

1. **Maestro de artículos** — CRUD con tipo, costeo, stock crítico y documentos adjuntos.
2. **Maestro de recetas** — recetas por embalaje con detalle de componentes consumidos.
3. **Movimientos** — mantenedor de tipos de movimiento + pantalla completa de Movimiento (cabecera `BORRADOR` con líneas editables/agregables/eliminables + acción explícita "Confirmar", ver R1 reescrita 2026-08-29).
4. **Consulta de stock por receta** — analizador con estados OK / Stock Crítico / Sin Stock / Trasladar.

**NO construye (fuera de alcance):**
- Timbrado real de la Guía de Despacho ante el SII (folio CAF, XML timbrado, PDF con timbre PDF417) — proveedor elegido: **LibreDTE** (`fas-api/src/modules/finanzas/facturacion/`, ver R26). Fase 1 (2026-09-21) solo llega hasta crear el **documento temporal** en LibreDTE (borrador, no consume folio) — el timbrado real (`generarReal()`, folio, XML, PDF) queda para la Fase 2, bloqueada hoy por falta de firma electrónica cargada en la cuenta LibreDTE de Agrosan. El PDF interno vía Motor de Documentos (`documentos.md`/Etapa 4, endpoint `movimiento-guia-despacho`) sigue existiendo en el backend pero ya no es la acción por defecto del botón "Emitir Guía de Despacho" (ver rutas).
- Lectura por IA de guías/facturas (Etapa 2).
- Edición o borrado de un movimiento ya `CONFIRMADO` (ver R1) — mientras está `BORRADOR` sí se edita/borra libremente.
- Generación automática de OC por reorden.

---

## 3. Decisiones cerradas (defaults — modificar aquí si cambia el criterio)

| # | Decisión | Default adoptado |
|---|---|---|
| D1 | Tipos de artículo | `EMBALAJE`, `ENVASE`, `MATERIAL_EMBALAJE`, `SERVICIO`, `GRANEL` **(nuevo, 2026-10-23 — `GRANEL` = fruta por kilos; solo se usa en OC granel, ver §4 enum y `compras.md` §4.2/§4.3)**. |
| D2 | Costeo y stock | `ESTANDAR` ⇒ exige `valorEstandar` y **no controla stock**. `PROMEDIO_PONDERADO` ⇒ controla stock con PMP móvil. |
| D3 | Servicios | `SERVICIO` es siempre `ESTANDAR` (no controla stock). |
| D4 | Componentes de receta | Solo `MATERIAL_EMBALAJE` y `SERVICIO`. (Envase no se incluye por ahora.) |
| D5 | Demanda de componente | `cantidadAConsumir × (cantidadProducir / receta.cantidadAProducir)` (admite decimales). |
| D6 | Multi-bodega | `Bodega` es canónica en Configuración (mantenedores-generales.md); Materiales solo la referencia. Seed inicial bodega `PRINCIPAL`. |
| D7 | Stock crítico (motivo CRITICO) | Se evalúa sobre el **stock total** (suma de todas las bodegas) tras descontar la demanda. |
| D8 | DTE | Tipo de movimiento marca `emiteDTE`; el formulario captura datos de transporte; emisión real vía LibreDTE (R26) — Fase 1 solo temporal. |
| D9 | Entidad relacionada | FK a `Entidad` (entidades.md). La función exigida se expresa con `TipoEntidad?` y se valida contra `Entidad.tipos`. |
| D10 | Documentos adjuntos | Se guarda metadata + ruta en storage; backend de storage (local/S3) se define en infra. |
| D11 | Tipo de movimiento | Es transversal: un tipo declara a qué `modulos` aplica (`MATERIALES`, `FRUTA`). |
| D12 | Motivo de traslado SII | `TipoMovimiento.indTrasladoSii` (catálogo SII 1-9, ver R26) — requerido solo si `emiteDTE = true`, configurable por tipo (no fijo) porque distintos tipos de movimiento pueden tener motivos distintos (traslado interno vs. entrega sin venta, etc.). |

---

## 4. Modelo de datos (Prisma)

```prisma
enum TipoArticulo {
  EMBALAJE
  ENVASE
  MATERIAL_EMBALAJE
  SERVICIO
  GRANEL   // (nuevo, 2026-10-23) — fruta comprada a granel (por kilos); ver nota abajo
}

// (nuevo, 2026-10-23) — Artículo tipo GRANEL: representa fruta comprada a
// granel (por kilos), NO producto terminado embalado. Reglas:
// - NO lleva etiqueta ni kg de envase (esos campos siguen siendo exclusivos
//   de EMBALAJE); puede llevar `especieId` (para filtrarlo en la OC granel).
// - Queda EXCLUIDO de recetas, stock, notas de venta, instructivo de embalaje y
//   cajas-por-pallet (todos esos siguen exigiendo EMBALAJE).
// - Único uso: líneas de Orden de Compra de fruta en modalidad GRANEL
//   (`compras.md` §4.2/§4.3, `OrdenCompra.modalidad = GRANEL`).
// - Form de Artículos: el campo Especie se muestra para EMBALAJE **o** GRANEL;
//   etiqueta/etiquetas adicionales/kg neto/kg bruto siguen solo para EMBALAJE.

// UnidadMedida y Bodega se definen en Configuración (mantenedores-generales.md).
// Aquí solo se referencian por FK (Int).

enum TipoCosteo {
  PROMEDIO_PONDERADO
  ESTANDAR
}

enum ModuloSistema {
  MATERIALES
  FRUTA
}

enum ClaseMovimiento {
  ENTRADA
  SALIDA
  TRASLADO
}

// EntidadRelacionada queda obsoleto: se usa TipoEntidad (entidades.md).
// La función esperada por un tipo de movimiento se expresa como TipoEntidad? (null = no exige entidad).

model Articulo {
  id                    Int        @id @default(autoincrement())
  tipo                  TipoArticulo
  codigo                String        @unique
  descripcion           String
  descripcionExtranjera String?
  unidadId              Int                                // FK a UnidadMedida (Configuración)
  unidad                UnidadMedida  @relation(fields: [unidadId], references: [id])
  tipoCosteo            TipoCosteo
  valorEstandar         Decimal?      @db.Decimal(14, 4) // requerido si ESTANDAR (R3)
  controlaStock         Boolean       @default(true)     // false si ESTANDAR (R3)
  stockCritico          Decimal?      @db.Decimal(14, 3)
  activo                Boolean       @default(true)

  documentos            DocumentoArticulo[]
  recetas               Receta[]            @relation("EmbalajeRecetas")
  comoComponente        RecetaDetalle[]     @relation("ComponenteRecetas")
  saldos                SaldoArticulo[]
  movimientosDetalle    MovimientoDetalle[]

  creadoEn              DateTime      @default(now())
  actualizadoEn         DateTime      @updatedAt

  @@index([tipo])
  @@index([activo])
}

model DocumentoArticulo {
  id          Int   @id @default(autoincrement())
  articuloId  Int
  articulo    Articulo @relation(fields: [articuloId], references: [id])
  nombre      String
  ruta        String                       // ruta/URL en storage
  mimeType    String?
  tamanoBytes Int?
  subidoPor   String
  creadoEn    DateTime @default(now())

  @@index([articuloId])
}

model Receta {
  id                Int          @id @default(autoincrement())
  embalajeId        Int                                   // FK a Articulo tipo EMBALAJE (R13)
  embalaje          Articulo        @relation("EmbalajeRecetas", fields: [embalajeId], references: [id])
  codigo            String          @unique
  descripcion       String
  cantidadAProducir Decimal         @db.Decimal(14, 3)
  activo            Boolean         @default(true)

  detalle           RecetaDetalle[]

  creadoEn          DateTime        @default(now())
  actualizadoEn     DateTime        @updatedAt

  @@index([embalajeId])
}

model RecetaDetalle {
  id                Int   @id @default(autoincrement())
  recetaId          Int
  receta            Receta   @relation(fields: [recetaId], references: [id], onDelete: Cascade)
  componenteId      Int                                   // FK a Articulo MATERIAL_EMBALAJE o SERVICIO (R13)
  componente        Articulo @relation("ComponenteRecetas", fields: [componenteId], references: [id])
  cantidadAConsumir Decimal  @db.Decimal(14, 4)              // admite decimales

  @@index([recetaId])
}

model TipoMovimiento {
  id                 Int              @id @default(autoincrement())
  codigo             String              @unique
  descripcion        String
  modulos            ModuloSistema[]                          // a qué módulos aplica (R14)
  clase              ClaseMovimiento
  requierePrecio     Boolean             @default(false)
  entidadRelacionada TipoEntidad?                            // función exigida; null = no exige entidad (entidades.md)
  emiteDTE           Boolean             @default(false)
  generaProforma     Boolean             @default(false)      // solo clase SALIDA (R25) — habilita generar Proforma de Venta desde un Movimiento de este tipo
  requiereOC         Boolean             @default(false)      // solo clase ENTRADA (R22, 2026-12-01) — no se confirma sin OC de Materiales
  activo             Boolean             @default(true)

  movimientos        Movimiento[]

  creadoEn           DateTime            @default(now())

  @@index([clase])
}

// Bodega es CANÓNICA en Configuración (mantenedores-generales.md). No se redefine aquí.
// Estas back-relations de Materiales se agregan al modelo Bodega de Configuración:
//   saldos     SaldoArticulo[]
//   movOrigen  Movimiento[]   @relation("MovOrigen")
//   movDestino Movimiento[]   @relation("MovDestino")
// Bodega.id es Int → las FKs de abajo son Int.

model SaldoArticulo {
  id            Int   @id @default(autoincrement())
  articuloId    Int
  articulo      Articulo @relation(fields: [articuloId], references: [id])
  bodegaId      Int
  bodega        Bodega   @relation(fields: [bodegaId], references: [id])
  cantidad      Decimal  @db.Decimal(14, 3) @default(0)
  costoPromedio Decimal  @db.Decimal(14, 4) @default(0)      // PMP vigente
  actualizadoEn DateTime @updatedAt

  @@unique([articuloId, bodegaId])
  @@index([articuloId])
}

model Movimiento {
  id                  Int              @id @default(autoincrement())
  tipoMovimientoId    Int
  tipoMovimiento      TipoMovimiento      @relation(fields: [tipoMovimientoId], references: [id])
  entidadId           Int?                                     // FK a Entidad (entidades.md); su función se valida contra tipos
  entidad             Entidad?            @relation("MovEntidad", fields: [entidadId], references: [id])
  fechaRegistro       DateTime            @default(now())
  fechaMovimiento     DateTime
  bodegaOrigenId      Int?
  bodegaOrigen        Bodega?             @relation("MovOrigen", fields: [bodegaOrigenId], references: [id])
  bodegaDestinoId     Int?
  bodegaDestino       Bodega?             @relation("MovDestino", fields: [bodegaDestinoId], references: [id])
  guiaReferencia      String?

  // Datos de transporte — requeridos si tipoMovimiento.emiteDTE = true (R10)
  transporteEntidadId Int?                                     // FK a Entidad con tipo EMPRESA_TRANSPORTE
  transporteEntidad   Entidad?            @relation("MovTransporte", fields: [transporteEntidadId], references: [id])
  choferRut           String?
  choferNombre        String?
  placaCamion         String?
  placaRemolque       String?
  horaSalida          DateTime?   // solo FECHA desde 2026-12-01 (se sugiere hoy); columna sin cambio
  horaEstimadaLlegada DateTime?   // ídem

  // BORRADOR: cabecera + líneas editables, sin efecto en SaldoArticulo.
  // CONFIRMADO: el motor de PMP/saldo ya se aplicó — inmutable (R1, reescrita 2026-08-29).
  estado              EstadoMovimiento    @default(BORRADOR)

  detalle             MovimientoDetalle[]
  usuarioId           String
  creadoEn            DateTime            @default(now())

  eliminadoEn         DateTime?           // soft delete — solo aplica a un BORRADOR
  eliminadoPor        String?

  @@index([tipoMovimientoId])
  @@index([fechaMovimiento])
  @@index([estado])
}

enum EstadoMovimiento {
  BORRADOR
  CONFIRMADO
}

model MovimientoDetalle {
  id             Int     @id @default(autoincrement())
  movimientoId   Int
  movimiento     Movimiento @relation(fields: [movimientoId], references: [id], onDelete: Cascade)
  articuloId     Int
  articulo       Articulo   @relation(fields: [articuloId], references: [id])
  cantidad       Decimal    @db.Decimal(14, 3)
  precioUnitario Decimal?   @db.Decimal(16, 6)               // requerido si tipoMovimiento.requierePrecio (R9); 6 decimales desde 2026-12-01

  @@index([movimientoId])
  @@index([articuloId])
}
```

---

### 4.8 Proforma de Venta de Materiales **(rediseñado, 2026-09-06 — supersede el borrador anterior)**

> **Reconciliación.** El diseño original de esta sección dependía de un módulo `cobranza.md` (Ventas Nacionales) para validar/emitir la Proforma — ese módulo **no está construido** (0 archivos). Además usaba `moneda` como texto libre, sin numeración, sin condición de pago, y el `Movimiento` de salida se generaba automáticamente **al confirmar** la Proforma. El diseño nuevo invierte la causalidad para poder construirse hoy, sin esperar `cobranza.md`: el `Movimiento` (clase SALIDA, con `tipoMovimiento.generaProforma = true`) se crea y confirma **primero** — eso ya descuenta stock (R1/R2/R6) y emite la Guía de Despacho interna si `tipoMovimiento.emiteDTE` — y la Proforma se genera **después**, a partir de ese Movimiento ya `CONFIRMADO`, agregando las condiciones comerciales (forma/condición de pago, moneda, precio de venta por línea). Ver R25.

Venta de materiales a un cliente nacional. Copia sus líneas (artículo/cantidad) 1:1 desde el `Movimiento` de origen — no editables, son lo que físicamente se despachó — y agrega el precio de venta por línea más las condiciones comerciales. Llega hasta `ENVIADA_VALIDACION`: la emisión de la factura real (DTE) y la transición a `FACTURADA` quedan para cuando exista `cobranza.md`.

```prisma
enum EstadoProformaMaterial {
  BORRADOR
  ENVIADA_VALIDACION
  FACTURADA   // reservado — sin endpoint hasta que exista cobranza.md
  ANULADA
}

model ProformaMaterial {
  id           Int    @id @default(autoincrement())
  numero       String                                           // PVM-{AAAA}-{NNNN}, correlativo por año (R25)

  movimientoId Int                                              // Movimiento SALIDA de origen, ya CONFIRMADO (R25)
  movimiento   Movimiento @relation(fields: [movimientoId], references: [id])

  entidadId    Int                                              // copiado desde Movimiento.entidadId al crear — Entidad tipo CLIENTE_NACIONAL (R17)
  entidad      Entidad    @relation("ProformaMaterialCliente", fields: [entidadId], references: [id])

  formaPagoId     Int?
  formaPago       FormaPago?             @relation(fields: [formaPagoId], references: [id])
  condicionPagoId Int?                                          // CondicionPago tipo=VENTA, solo cuotas PORCENTAJE (R25)
  condicionPago   CondicionPago?         @relation(fields: [condicionPagoId], references: [id])
  monedaId        Int
  moneda          Moneda                 @relation(fields: [monedaId], references: [id])
  observaciones   String?
  estado          EstadoProformaMaterial @default(BORRADOR)

  lineas       ProformaMaterialLinea[]
  cuotasPago   ProformaMaterialCuotaPago[]

  creadoEn       DateTime  @default(now())
  creadoPor      String
  actualizadoEn  DateTime? @updatedAt
  actualizadoPor String?

  @@index([movimientoId])
  @@index([entidadId])
  @@index([estado])
}

model ProformaMaterialLinea {
  id                 Int              @id @default(autoincrement())
  proformaMaterialId Int
  proformaMaterial   ProformaMaterial @relation(fields: [proformaMaterialId], references: [id], onDelete: Cascade)
  articuloId         Int
  articulo           Articulo         @relation(fields: [articuloId], references: [id])
  cantidad           Decimal          @db.Decimal(14, 3)         // copiada desde MovimientoDetalle al crear, no editable
  precioUnitario     Decimal          @db.Decimal(14, 4)
  monto              Decimal          @db.Decimal(14, 2)

  @@index([proformaMaterialId])
  @@index([articuloId])
}

// Snapshot inmutable de las cuotas al fijar condicionPagoId — mismo patrón
// que OrdenCompraMaterialCuotaPago (R21), tipo VENTA en vez de COMPRA.
model ProformaMaterialCuotaPago {
  id                 Int              @id @default(autoincrement())
  proformaMaterialId Int
  proformaMaterial   ProformaMaterial @relation(fields: [proformaMaterialId], references: [id], onDelete: Cascade)
  fechaReferencia    FechaReferenciaPago @default(FACTURA)
  plazoDias          Int
  porcentaje         Decimal          @db.Decimal(5, 2)
  descripcion        String?

  @@index([proformaMaterialId])
}
```

> Back-relations a agregar: `Movimiento` → `proformasMaterial` (arreglo, no 1:1 — ver nota de unicidad abajo); `Entidad` → `proformasMaterialCliente`; `FormaPago`/`CondicionPago`/`Moneda` → `proformasMaterial`; `Articulo` → `proformaMaterialLineas`.
>
> **Nota de unicidad (mismo patrón que `OrdenCompraMaterial.movimientos`, R22).** Prisma exige un campo único para modelar una relación 1:1, pero la unicidad real de negocio es "a lo más una Proforma **no ANULADA** por Movimiento" — una vez `ANULADA`, el Movimiento queda libre para una nueva Proforma. Eso no es representable como `@unique` de esquema (bloquearía para siempre tras la primera fila, anulada o no), así que la relación de vuelta en `Movimiento` es un arreglo y la unicidad condicional vive en un **índice parcial** hecho a mano en la migración: `CREATE UNIQUE INDEX ... ON proformas_material(empresa_id, movimiento_id) WHERE estado <> 'ANULADA'`.

---

### 4.9 OrdenCompraMaterial (Orden de Compra de Materiales) **(nuevo, 2026-09-03)**

Compromiso comercial de compra de materiales/insumos a un **proveedor**, previo al ingreso físico a stock. Mismo patrón que `OrdenCompra` de fruta (`compras.md` §4.2) — cabecera con condición de pago (cuotas snapshot) + líneas con cantidades y valores — pero simplificado: sin especie/variedad/categoría/calibre/pallet (eso es exclusivo de fruta), sin Solicitud de Inspección, sin Cierre Comercial.

> **Reconciliación con Materiales.** Hoy Materiales solo permite ingresar stock vía `Movimiento` directo (ENTRADA con `entidadRelacionada = PROVEEDOR` y `precioUnitario`, R9/R12) — sin ningún compromiso previo que autorizar. `OrdenCompraMaterial` agrega esa capa: primero se negocia/emite la OC (proveedor, artículos, cantidades, precios, condición de pago), y **después** el ingreso físico se registra con un `Movimiento` de clase `ENTRADA` que **referencia** la OC — mismo rol que cumple `Recepcion` para la OC de fruta, sin necesidad de un modelo `Recepcion`/`Pallet` propio (Materiales no tiene la noción de pallet indivisible).

```prisma
enum EstadoOrdenCompraMaterial {
  BORRADOR
  EMITIDA
  RECEPCIONADA
}

model OrdenCompraMaterial {
  id        Int    @id @default(autoincrement())
  numero    String // OCM-{AAAA}-{NNNN}, correlativo por año (mismo mecanismo que OrdenCompra — lock advisory propio, ver R23)

  entidadProveedorId Int      // FK -> Entidad tipo PROVEEDOR (R19)
  entidad            Entidad  @relation("OrdenCompraMaterialProveedor", fields: [entidadProveedorId], references: [id])

  fecha DateTime @default(now())

  formaPagoId     Int?
  formaPago       FormaPago?     @relation(fields: [formaPagoId], references: [id])
  condicionPagoId Int?           // CondicionPago tipo=COMPRA (mismo mantenedor que OrdenCompra de fruta — R21)
  condicionPago   CondicionPago? @relation(fields: [condicionPagoId], references: [id])
  monedaId        Int
  moneda          Moneda         @relation(fields: [monedaId], references: [id])

  observaciones String?
  estado        EstadoOrdenCompraMaterial @default(BORRADOR)

  lineas     OrdenCompraMaterialLinea[]
  cuotasPago OrdenCompraMaterialCuotaPago[]
  // Igual que OrdenCompra↔Recepcion (compras.md §4.7): array porque Prisma
  // exige @unique en la FK para 1:1, pero la unicidad real ("a lo más un
  // Movimiento CONFIRMADO por OC") es un índice parcial WHERE eliminadoEn IS
  // NULL sobre Movimiento.ordenCompraMaterialId (no representable en el DSL
  // de Prisma — mismo patrón ya usado en el schema, ver migración).
  movimientos Movimiento[]

  creadoEn       DateTime  @default(now())
  creadoPor      String
  actualizadoEn  DateTime? @updatedAt
  actualizadoPor String?
  eliminadoEn    DateTime?
  eliminadoPor   String?

  @@index([entidadProveedorId])
  @@index([condicionPagoId])
  @@map("ordenes_compra_material")
}

model OrdenCompraMaterialLinea {
  id                     Int                  @id @default(autoincrement())
  ordenCompraMaterialId  Int
  ordenCompraMaterial    OrdenCompraMaterial  @relation(fields: [ordenCompraMaterialId], references: [id], onDelete: Cascade)

  articuloId     Int
  articulo       Articulo @relation(fields: [articuloId], references: [id])
  cantidad       Decimal  @db.Decimal(14, 3)   // mismo tipo/precisión que MovimientoDetalle.cantidad
  precioUnitario Decimal  @db.Decimal(14, 4)   // mismo tipo/precisión que MovimientoDetalle.precioUnitario
  monto          Decimal  @db.Decimal(14, 2)   // cantidad × precioUnitario, calculado server-side al guardar

  @@index([ordenCompraMaterialId])
  @@index([articuloId])
  @@map("orden_compra_material_linea")
}

// Snapshot inmutable de las cuotas al fijar condicionPagoId — mismo patrón
// que OrdenCompraCuotaPago (compras.md §4.2.2), sin la variante MONTO_UNITARIO
// (R21: no aplica a Materiales).
model OrdenCompraMaterialCuotaPago {
  id                    Int                 @id @default(autoincrement())
  ordenCompraMaterialId Int
  ordenCompraMaterial   OrdenCompraMaterial @relation(fields: [ordenCompraMaterialId], references: [id], onDelete: Cascade)

  fechaReferencia FechaReferenciaPago @default(FACTURA) // enum ya definido en compras.md §4.2.1
  plazoDias       Int
  porcentaje      Decimal             @db.Decimal(5, 2)
  descripcion     String?

  @@index([ordenCompraMaterialId])
  @@map("orden_compra_material_cuota_pago")
}
```

> Back-relations a agregar: `Entidad` → `ordenesCompraMaterialProveedor`; `FormaPago` → `ordenesCompraMaterial`; `CondicionPago` → `ordenesCompraMaterial`; `Moneda` → `ordenesCompraMaterial`; `Articulo` → `lineasOrdenCompraMaterial`.

**`Movimiento` gana un campo nuevo** (materiales.md §4, `model Movimiento`):
```prisma
  ordenCompraMaterialId Int?
  ordenCompraMaterial   OrdenCompraMaterial? @relation(fields: [ordenCompraMaterialId], references: [id])
```
Solo aplicable a movimientos `clase = ENTRADA`. Ver R22.

**`Movimiento` gana un segundo campo (2026-09-04, R24)** — reverso de recepción:
```prisma
  movimientoInversoDeId Int?        @unique
  movimientoInversoDe   Movimiento? @relation("MovimientoReverso", fields: [movimientoInversoDeId], references: [id])
  movimientoReverso     Movimiento? @relation("MovimientoReverso")
```
Self-relation 1:1 — vive en el Movimiento `SALIDA` generado por "Anular recepción", apuntando al Movimiento `ENTRADA` original. `@unique` impide anular el mismo original dos veces. Ver R24.

---

## 5. Reglas de negocio / invariantes

- **R1 — Estado del movimiento (reescrita 2026-08-29, supersede la versión anterior).** Un `Movimiento` nace `BORRADOR`: cabecera y líneas (`MovimientoDetalle`) se editan, agregan y eliminan libremente, **sin efecto en `SaldoArticulo` todavía**. `tipoMovimientoId` queda fijo desde la creación (define bodegas/entidad/DTE de todo el movimiento) — si se eligió mal, se borra el borrador y se crea uno nuevo. La acción explícita `POST /movimientos/:id/confirmar` revalida todas las reglas (R2/R9/R10/R11/R12/R14) contra el estado persistido y recién ahí aplica el motor de PMP/saldo (antes disparado al crear) dentro de una transacción, dejando el movimiento `CONFIRMADO`. Un `CONFIRMADO` es inmutable — no se edita ni se borra, se corrige con un movimiento inverso (caso concreto para la recepción de una Orden de Compra de Materiales: R24).
- **R2 — Saldo no negativo.** `SALIDA`/`TRASLADO` no pueden dejar el saldo de la bodega de origen bajo cero → 422.
- **R3 — Costeo y stock.** `ESTANDAR` ⇒ `valorEstandar` requerido y `controlaStock = false`. `PROMEDIO_PONDERADO` ⇒ `controlaStock = true`.
- **R4 — Servicio sin stock.** `SERVICIO` debe ser `ESTANDAR`; no controla stock.
- **R5 — PMP en entrada.** En `ENTRADA` de artículo que controla stock con `requierePrecio`, `precioUnitario` es obligatorio y recalcula `costoPromedio` de (artículo, bodegaDestino): `nuevoPMP = (qSaldo*pmp + qEntrada*precio) / (qSaldo + qEntrada)`.
- **R6 — Valorización de salida.** `SALIDA` se valoriza al `costoPromedio` vigente; no lo modifica. En `TRASLADO`, el PMP viaja con la cantidad al destino.
- **R7 — Saldo derivado y transaccional.** `SaldoArticulo` se actualiza solo como efecto de movimientos, dentro de una transacción Prisma. Nunca edición directa.
- **R8 — Sin control de stock.** Artículos con `controlaStock = false` no generan saldos ni se validan por stock.
- **R9 — Requiere precio.** Si `tipoMovimiento.requierePrecio`, cada línea exige `precioUnitario`.
- **R10 — Emite DTE.** Si `tipoMovimiento.emiteDTE`, el movimiento exige empresa de transporte, RUT y nombre del chofer, **placa del camión** y **hora de salida**. Placa del remolque y hora estimada de llegada quedan opcionales (no todo transporte tiene remolque o ETA conocida) — decisión de implementación M5, `Docs/Hallazgos/materiales.md`. *(Redacción aclarada 2026-08-29, QA ronda 1 MOV-004: la versión anterior, "placas, horas" en plural, sugería ambigüamente que ambas placas/horas eran obligatorias.)*
- **R11 — Clase y bodegas.** `ENTRADA` exige `bodegaDestino`; `SALIDA` exige `bodegaOrigen`; `TRASLADO` exige ambas y genera el doble efecto (−origen, +destino) en una transacción.
- **R12 — Entidad relacionada.** Si `tipoMovimiento.entidadRelacionada` no es null, el movimiento exige una `Entidad` cuyos `tipos` incluyan esa función → 422 si falta o no corresponde.
- **R13 — Recetas.** Cabecera solo para artículos `EMBALAJE`; detalle solo de `MATERIAL_EMBALAJE` o `SERVICIO`.
- **R14 — Módulos del tipo.** Un `TipoMovimiento` solo puede usarse en módulos que declara en `modulos` (aquí `MATERIALES`).

### R15 — Estado de línea en la consulta de stock por receta

Para cada **componente** (expandido desde las recetas de los embalajes seleccionados y sus cantidades):

```
demanda     = Σ ( detalle.cantidadAConsumir × cantidadProducir / receta.cantidadAProducir )   // por componente
stockTotal  = Σ saldo.cantidad sobre TODAS las bodegas
stockSel    = (filtro de bodegas no vacío) ? Σ saldo.cantidad sobre bodegas seleccionadas : stockTotal
critico     = articulo.stockCritico ?? 0

if !articulo.controlaStock:            estado = NA            // servicios / estándar: no se evalúa
else if stockTotal < demanda:          estado = DANGER  motivos = ["Sin Stock"]
else:
    motivos = []
    if (stockTotal - demanda) < critico:                 motivos.push("Stock Crítico")   // D7, sobre total
    if filtroBodegas no vacío && stockSel < demanda:     motivos.push("Trasladar")        // total cubre, selección no
    estado = motivos.length ? WARNING : OK
```

- La respuesta **siempre** muestra el stock desglosado por **cada** bodega (todas), aunque haya filtro.
- El filtro de bodegas solo afecta el motivo "Trasladar", no qué bodegas se muestran.
- Una línea puede tener `WARNING` con ambos motivos (`["Stock Crítico", "Trasladar"]`).

---

### R16 — El stock se descuenta al confirmar el Movimiento, no la Proforma **(reescrita 2026-09-06, supersede la versión anterior)**

A diferencia del diseño original (donde confirmar la Proforma generaba el Movimiento), acá el `Movimiento` de clase `SALIDA` ya existe y está `CONFIRMADO` **antes** de crear la Proforma — el stock ya se descontó al confirmarlo (R1/R2/R6 del motor de Movimientos), y si `tipoMovimiento.emiteDTE` ya se emitió la Guía de Despacho interna. La Proforma en sí, en ningún estado (`BORRADOR`, `ENVIADA_VALIDACION` ni `ANULADA`), vuelve a tocar `SaldoArticulo` — es puramente un documento comercial sobre un movimiento de stock ya consumado. Ver R25.

### R17 — Cliente nacional

`ProformaMaterial.entidadId` (copiado desde `Movimiento.entidadId` al crear) debe ser una entidad con `CLIENTE_NACIONAL` en `tipos` (`entidades.md` R8) → 422 si el Movimiento no tiene entidad o no corresponde. Un productor al que se le venden materiales debe estar marcado además como `CLIENTE_NACIONAL`.

### R18 — Edición

La proforma solo se edita en `BORRADOR` (cabecera, condición de pago y precio por línea) — ver R25 para el detalle de qué queda bloqueado en `ENVIADA_VALIDACION`. No existe una transición manual a `FACTURADA` en esta entrega (reservada para cuando exista `cobranza.md`); la única salida manual desde `BORRADOR` o `ENVIADA_VALIDACION` es anular (R25).

---

### R19 — Entidad Proveedor (OrdenCompraMaterial)

`entidadProveedorId` debe ser una `Entidad` con `PROVEEDOR` en `tipos` (`entidades.md` R8) → 422 si no corresponde o está inactiva.

### R20 — Estado y edición (OrdenCompraMaterial)

Nace `BORRADOR`: cabecera y líneas editables/eliminables libremente. La acción explícita pasa la OC a `EMITIDA` — **bloquea edición de cabecera y líneas** (a diferencia de la OC de fruta, que sigue editable hasta la Recepción — aquí se decidió bloquear antes, en `EMITIDA`, por ser el punto en que el compromiso se formaliza con el proveedor; decisión de negocio, 2026-09-03). Para corregir una OC `EMITIDA` sin Movimiento asociado: se anula (soft delete, `eliminadoEn`) y se crea una nueva — no hay estado `ANULADA` propio en v1. **Eliminar** (`DELETE /ordenes-compra/:id`) es más permisivo que editar: acepta `BORRADOR` **o** `EMITIDA` siempre que no tenga un Movimiento activo (`BORRADOR` o `CONFIRMADO`, no eliminado) vinculado → 422 si tiene uno. `RECEPCIONADA` no se puede eliminar directamente **pero ya no es terminal**: revierte a `EMITIDA` (y desde ahí sí es eliminable) si su Movimiento de recepción se anula — ver R24 (decisión de negocio, 2026-09-04, corrige la redacción original de esta regla que dejaba `RECEPCIONADA` sin ninguna salida).

### R21 — Condición de pago sin cuota por unidad

`OrdenCompraMaterial` reutiliza el mismo mantenedor `CondicionPago` (tipo `COMPRA`) que la OC de fruta, pero **solo acepta condiciones cuyas cuotas sean 100% `PORCENTAJE`** — la variante `MONTO_UNITARIO` (cargo por caja/kilo, `compras.md` §4.2.1) es específica del flujo de fruta y no generaliza a artículos con unidades de medida arbitrarias. Si `condicionPagoId` apunta a una `CondicionPago` con alguna cuota `MONTO_UNITARIO` → 422 al asignarla. Las cuotas se copian (snapshot) a `OrdenCompraMaterialCuotaPago` en el instante en que se fija `condicionPagoId`, igual que en la OC de fruta — cambios posteriores al maestro no afectan OCs ya creadas.

### R22 — Vínculo con Movimiento (ingreso a stock)

Un `Movimiento` clase `ENTRADA` puede referenciar una `OrdenCompraMaterial` vía `ordenCompraMaterialId` — solo si la OC está `EMITIDA` (no `BORRADOR` ni `RECEPCIONADA`) → 422 si no. Al **confirmar** ese Movimiento (`POST /movimientos/:id/confirmar`, R1):
- Cada línea del Movimiento (`articuloId`, `cantidad`) debe corresponder a una línea de la OC con el **mismo `articuloId`**, y `cantidad` no puede superar la `cantidad` de esa línea de OC → 422 si no calza (mismo espíritu que el motor de validación de Recepción en `compras.md` §7, sin el paso de advertencias — acá es bloqueo duro).
- `entidadId` del Movimiento, si viene informado, debe coincidir con `entidadProveedorId` de la OC → 422 si no. Si no viene informado, se **copia server-side** desde la OC al confirmar.
- Solo puede existir **un** Movimiento (`CONFIRMADO` o `BORRADOR` activo) por OC a la vez — índice parcial `WHERE eliminado_en IS NULL` sobre `Movimiento.ordenCompraMaterialId` (mismo patrón que `Recepcion.ordenCompraId`, `compras.md` §4.7) → 422 con mensaje explícito si ya existe uno, incluida la carrera concurrente (`P2002` traducido).
- **Sin recepción parcial (aclarado, ronda QA 1 — OCM-QA-003):** el Movimiento debe cubrir **todos** los artículos de la OC — se agrupan ambos conjuntos por `articuloId` (sumando cantidades si un artículo se repite en varias líneas) y se exige que cada `articuloId` de la OC esté presente en el Movimiento → 422 si falta alguno. La cantidad por artículo puede ser **menor o igual** a la de la OC (no tiene que ser exacta), pero ningún artículo puede omitirse por completo.
- Al confirmarse el Movimiento, la `OrdenCompraMaterial` pasa a `RECEPCIONADA` **en la misma transacción** — recepción parcial real (dejar la OC en un estado intermedio con saldo pendiente) queda para una iteración futura si el negocio lo requiere.
- Eliminar (soft delete) un Movimiento `BORRADOR` vinculado libera la OC para un nuevo intento (mismo patrón que `OrdenCompraSolicitudInspeccion`, `compras.md` §4.2).

> **Supersesión (2026-12-01) — recepciones parciales, tolerancia y OC obligatoria.** Reemplaza las viñetas anteriores donde contradigan:
> - **`TipoMovimiento.requiereOC`** (solo clase `ENTRADA` → 422 si no): un Movimiento de ese tipo no se confirma sin `ordenCompraMaterialId` → 422. Los tipos existentes quedan en `false`; se marcan a mano en el mantenedor.
> - **Recepción parcial permitida.** Una OC admite **varios** Movimientos `CONFIRMADOS`; el Movimiento puede traer solo algunos artículos de la OC (se elimina la regla "debe cubrir todos los artículos"). Sigue habiendo **un solo `BORRADOR` activo por OC** (índice parcial `movimientos_ordenCompraMaterialId_borrador_key` `WHERE eliminadoEn IS NULL AND estado = 'BORRADOR'`, reemplaza a `..._activa_key`).
> - **Tope por artículo con tolerancia.** Al confirmar, bajo el lock de la OC: `recibido (Movimientos CONFIRMADOS no anulados) + cantidad del Movimiento ≤ cantidad OC × (1 + Empresa.toleranciaRecepcionMaterialesPct / 100)` → 422 con el máximo disponible. La tolerancia es **por empresa** (Empresas › % tolerancia recepción de materiales, `Decimal(5,2)`, 0–100, default 0). Un artículo repetido en varias líneas de la OC se controla sumado.
> - **Estado de la OC.** Queda `EMITIDA` mientras algún artículo tenga recibido < cantidad OC; pasa a `RECEPCIONADA` al confirmar el Movimiento que deja **todos** los artículos completos, o con **"Cerrar recepción"** (`POST /ordenes-compra/:id/cerrar-recepcion`, `MATERIALES_OC` `TOTAL`): solo `EMITIDA`, con ≥1 recepción confirmada no anulada y sin Movimiento `BORRADOR` vinculado.
> - **Selección en el Movimiento.** En un Movimiento `ENTRADA` se elige la OC (combo de OCs `EMITIDAS` del proveedor) y se marcan sus artículos con cantidad sugerida = pendiente y precio de la OC, ambos editables (`POST /movimientos/:id/detalle/lote`). "Registrar ingreso" desde la OC ya no precarga todas las líneas: crea el borrador vinculado y abre esa selección.
> - **Precisión.** `MovimientoDetalle.precioUnitario`, `SaldoArticulo.costoPromedio` y `OrdenCompraMaterialLinea.precioUnitario` pasan a `Decimal(16,6)`.

### R23 — Numeración

`numero` se genera automáticamente al crear: `OCM-{AAAA}-{NNNN}`, correlativo por año (mismo mecanismo de `pg_advisory_xact_lock` que `OrdenCompra` de fruta — `compras.md` §4.2 — con un namespace de lock propio para no serializarse contra la numeración de OC de fruta).

### R24 — Anular recepción (decisión de negocio, 2026-09-04)

`POST /movimientos/:id/anular-recepcion` anula la recepción de una Orden de Compra de Materiales, solo si el Movimiento es `CONFIRMADO` y está vinculado a una OC (`ordenCompraMaterialId` no nulo; clase `ENTRADA` por R22). No aplica a movimientos sin OC vinculada — la inmutabilidad de un `CONFIRMADO` cualquiera (R1) sigue siendo absoluta fuera de este caso.

- Genera un `Movimiento` nuevo, clase `SALIDA`, con el `TipoMovimiento` reservado `REVERSO_RECEPCION_OC` (uno por empresa, se crea automáticamente la primera vez que se usa — no requiere que el administrador lo cree a mano en el mantenedor de Tipos de Movimiento). Mismas líneas (`articuloId`/`cantidad`) que el Movimiento original, misma bodega (la `bodegaDestino` original pasa a ser la `bodegaOrigen` del reverso).
- El reverso nace **directamente `CONFIRMADO`** (no pasa por `BORRADOR` — es un reverso automático de sistema, no una edición manual) y aplica el efecto de saldo de inmediato, dentro de la misma transacción que revierte la OC (abajo). Respeta R2: si el material ya no tiene saldo suficiente (se consumió en una Receta o se trasladó después de recibido) → 422, no se anula nada.
- El Movimiento original **nunca se modifica ni se borra** (R1) — queda intacto para el kardex. Queda vinculado al reverso vía `Movimiento.movimientoInversoDeId` (único — un Movimiento no puede anularse dos veces).
- **(2026-12-01, recepciones parciales)** la OC puede estar `EMITIDA` (recepción parcial) o `RECEPCIONADA` al anular; en ambos casos queda `EMITIDA` y la cantidad anulada vuelve a quedar pendiente.
- En la misma transacción, la `OrdenCompraMaterial` vinculada vuelve de `RECEPCIONADA` a `EMITIDA` — **no** a `BORRADOR`: sigue bloqueada para editar (R20), pero ya es eliminable de nuevo (si no queda otro Movimiento activo vinculado).
- Permiso: mismo nivel que "Registrar ingreso" — `OPER_MATERIALES` `TOTAL`.

### R25 — Proforma de Venta de Materiales, generada desde un Movimiento (decisión de negocio, 2026-09-06)

**Flujo completo:** `Movimiento` (clase `SALIDA`, tipo con `generaProforma = true`) → confirmar (descuenta stock, emite Guía si `emiteDTE`) → crear la `ProformaMaterial` a partir de ese Movimiento → agregar condiciones comerciales y precio por línea → enviar a validación → (fuera de esta entrega) facturar en `cobranza.md`.

**`TipoMovimiento.generaProforma`.** Solo puede ser `true` si `clase = SALIDA` → 422 al crear/editar un Tipo de Movimiento si no corresponde. Marca qué Movimientos son candidatos para generar una Proforma — independiente de `entidadRelacionada` (un tipo puede tener `generaProforma = true` y aun así requerir validar el cliente vía R17 al momento de crear la Proforma, no al confirmar el Movimiento).

**Elegibilidad de un Movimiento para crear la Proforma** (`POST /materiales/proformas`, body `{ movimientoId, formaPagoId?, condicionPagoId?, monedaId, observaciones? }`):
- El Movimiento debe existir, estar `CONFIRMADO`, ser clase `SALIDA` con `tipoMovimiento.generaProforma = true` → 422 si no.
- Su `entidadId` debe corresponder a una Entidad tipo `CLIENTE_NACIONAL` (R17) → 422 si no.
- No debe tener ya una Proforma **no `ANULADA`** vinculada → 422 con mensaje explícito (incluida la carrera concurrente — advisory lock por `movimientoId`, mismo mecanismo que R22).
- Debe tener al menos una línea (`MovimientoDetalle`).

**Creación.** Las líneas de la Proforma se copian 1:1 desde `MovimientoDetalle` (mismo `articuloId`/`cantidad`, **no editables después**) con `precioUnitario = 0` inicial — el precio de venta se completa después vía `PATCH /materiales/proformas/:id/lineas/:lineaId` (`{ precioUnitario }`, solo mientras `BORRADOR`). `entidadId` se copia desde el Movimiento. La numeración es automática: `PVM-{AAAA}-{NNNN}`, correlativo por año (mismo mecanismo `pg_advisory_xact_lock` que `OrdenCompraMaterial`, namespace propio).

**Condición de pago.** Mismo criterio que R21: solo `CondicionPago` **tipo `VENTA`** (no `COMPRA`) con cuotas 100% `PORCENTAJE` (sin `MONTO_UNITARIO`) → 422 si no. Las cuotas se copian (snapshot) a `ProformaMaterialCuotaPago` al fijar `condicionPagoId`, igual que la OC — cambios posteriores al maestro no afectan Proformas ya creadas.

**Envío a validación.** `POST /materiales/proformas/:id/enviar-validacion` exige que **todas** las líneas tengan `precioUnitario > 0` → 422 si alguna quedó en 0. Pasa a `ENVIADA_VALIDACION`, que bloquea cabecera, condición de pago y precio por línea — igual de bloqueado que `FACTURADA`/`ANULADA` para esos campos, pero reversible vía anular.

**Anular.** `POST /materiales/proformas/:id/anular` — válido desde `BORRADOR` o `ENVIADA_VALIDACION` (no desde `FACTURADA`) → pasa a `ANULADA`. **No revierte el Movimiento** (el stock ya se descontó y esa parte es irreversible por este mecanismo — para revertir el Movimiento en sí, ver R24 si aplica a su Tipo). Como el índice de unicidad es parcial (`WHERE estado <> 'ANULADA'`, ver §4.8), anular libera el Movimiento para una nueva Proforma.

**Permisos.** Ítem de menú propio `MATERIALES_PROFORMA` (`LECTURA`/`TOTAL`), mismo patrón que `MATERIALES_OC`.

### R26 — Guía de Despacho electrónica vía LibreDTE — Fase 1: solo DTE temporal (decisión de negocio, 2026-09-21)

Reemplaza la nota de D8/"NO construye" original ("emisión real fuera de alcance"): se autorizó y construyó la integración real con **LibreDTE** (`fas-api/src/modules/finanzas/facturacion/libredte.adapter.ts`, probado contra la cuenta real de Agrosan, RUT 77089369-0) como proveedor DTE. El alcance de esta fase llega **solo hasta crear el documento temporal** (`emitirTemporal()` de LibreDTE) — el timbrado real (`generarReal()`: folio CAF, XML, PDF timbrado, envío al SII) es Fase 2, bloqueada hoy porque la cuenta LibreDTE de Agrosan no tiene firma electrónica cargada.

**Trigger.** Acción manual explícita — botón "Emitir Guía de Despacho" en el listado de Movimientos, habilitado solo si `tipoMovimiento.emiteDTE` y `estado = CONFIRMADO` (mismo gate de R10). No se dispara automáticamente al confirmar.

**Modelo `DocumentoDte`** (genérico por `origenTipo`/`origenId`, pensado para reutilizarse en Facturación de Ventas cuando exista `cobranza.md`): a lo más una fila por Movimiento (`@@unique([empresaId, origenTipo, origenId])`). Estados: `PENDIENTE` (transitorio) → `EMITIENDO` (un request "ganó" el turno de llamar a LibreDTE; otro request concurrente para el mismo origen ve este estado y NO vuelve a llamar a LibreDTE — advisory lock namespace `LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION`) → `TEMPORAL_CREADO` (con `libredteCodigoTemporal`) o `ERROR` (con `errorMensaje`, reintentable con el mismo botón).

**`TipoMovimiento.indTrasladoSii`** (D12) es requerido si `emiteDTE = true` — motivo de traslado del catálogo SII (1-9), validado al crear/editar el Tipo de Movimiento (no al confirmar el Movimiento).

**Receptor del DTE.** Si el Movimiento tiene `entidadId`, el receptor es esa Entidad (RUT = `identificador`). Si no (traslado interno bodega↔bodega sin tercero), el receptor es la propia Empresa (RUT emisor = RUT receptor) — patrón estándar SII para traslados internos.

**`DTE_PROVIDER` (env, valores `mock|chilesystems|simplefactura|libredte`).** Si no es `'libredte'` (default `'mock'`), NUNCA se llama al adapter real — se registra un `TEMPORAL_CREADO` simulado (código `MOCK-...`), mismo criterio que `AGL_PROVIDER` en Embarques. Evita que dev/staging con la config default dispare llamadas reales a LibreDTE.

**Contrato API** (bajo `/api/materiales`, ver §6): `POST /movimientos/:id/guia-despacho/emitir` (idempotente — reintenta si `ERROR`, no reemite si ya `TEMPORAL_CREADO`), `GET /movimientos/:id/guia-despacho` (estado actual, 404 si aún no se ha intentado). Mismo ítem de menú `OPER_MATERIALES` (`TOTAL` para emitir, `LECTURA` para consultar) — sin permiso separado en esta fase.

**Fuera de esta fase:** folio, XML, PDF timbrado (`getPdfEmitido` en el adapter), estado ante el SII, ruta `.pdf`, badge de estado persistente en el frontend (hoy el resultado se muestra por `toast`, sin descarga). El PDF interno vía Motor de Documentos (`movimiento-guia-despacho`, Etapa 4) sigue existiendo en el backend (`POST /api/documentos/movimiento-guia-despacho/:id/emitir`) pero el botón del listado ya no lo usa.

### R27 — Material en poder de terceros: bodega TERCEROS (decisión de negocio, 2026-12-01)

**Problema.** Los envases y materiales que se envían a productores (o plantas) salían de la bodega propia y no quedaban registrados en ninguna parte: no se podía saber cuánto material tenía cada productor.

**Decisión.** Se agrega el tipo de bodega `TERCEROS` (`TipoBodega`). Una bodega con ese tipo representa el material **fuera de la empresa**; su `SaldoArticulo` da el total en poder de terceros. Los envíos se registran como `TRASLADO` bodega propia → bodega TERCEROS y las devoluciones como `TRASLADO` inverso; el PMP viaja con la cantidad (R6), por lo que el saldo queda valorizado. No se crea una bodega por productor.

**Reglas (validadas al confirmar, dentro de la transacción — `validarBodegaTerceros`):**
- Todo Movimiento cuya bodega de origen o destino (según su clase) sea TERCEROS **exige `entidadId`** (entidad activa, cualquier tipo), aunque el `TipoMovimiento` no tenga `entidadRelacionada`. Si además la tiene, R12 sigue aplicando.
- No se admite `TRASLADO` TERCEROS → TERCEROS (devolver primero a una bodega propia).
- Un Movimiento vinculado a una OC de Materiales (R22) no puede usar una bodega TERCEROS.
- **Saldo por entidad no negativo:** si el Movimiento SALE de una bodega TERCEROS, por artículo, lo que la entidad tiene en esa bodega debe cubrir lo pedido → 422 con el detalle. Se serializa con `pg_advisory_xact_lock(LOCK_NAMESPACE_SALDO_TERCERO_ENTIDAD, entidadId)`. El saldo total de la bodega lo sigue validando R2.

**Saldo por entidad (derivado, sin tabla nueva).** Por bodega TERCEROS × entidad × artículo, sobre Movimientos `CONFIRMADO` no eliminados y artículos con `controlaStock` (R8): *enviado* = cantidades de ENTRADA/TRASLADO con destino en la bodega; *devuelto* = cantidades de SALIDA/TRASLADO con origen en ella; *saldo* = enviado − devuelto; *valor* = saldo × PMP del `SaldoArticulo` de la bodega. Los movimientos anteriores a esta regla sin entidad se agrupan como "Sin entidad asignada" para que la suma cuadre con el saldo de la bodega.

**Consulta de stock por receta (R15):** las bodegas TERCEROS no cuentan como stock disponible.

**Contrato API:** `GET /saldos-terceros?entidadId=` (ítem `REPORTES_STOCK_MATERIALES`, `LECTURA`). **Frontend:** Reportes → Stock de Materiales, pestaña "En poder de terceros"; en el Movimiento, el campo Entidad aparece y es obligatorio cuando una bodega elegida es TERCEROS.

---

## 6. Contratos API (Fastify, prefijo `/api/materiales`)

> Auth (Better Auth) + acceso por perfil al ítem de menú de Materiales (`LECTURA` lectura / `TOTAL` escritura). Validación con zod.

**Artículos**
| Método | Ruta | Notas |
|---|---|---|
| GET | `/articulos` | filtros `tipo?`, `q?`, `activo?`, paginado |
| GET | `/articulos/:id` | incluye saldos por bodega |
| POST | `/articulos` | valida R3/R4 |
| PATCH | `/articulos/:id` | no toca stock |
| GET | `/articulos/:id/documentos` | listar adjuntos |
| POST | `/articulos/:id/documentos` | subir adjunto (metadata + ruta) |
| DELETE | `/articulos/:id/documentos/:docId` | eliminar adjunto |

**Recetas**
| Método | Ruta | Notas |
|---|---|---|
| GET | `/recetas` | **listado global** paginado `?q=&page=&limit=` (busca por código/descripción propios o del embalaje); incluye embalaje + detalle. `LECTURA`. |
| GET | `/articulos/:id/recetas` | recetas del embalaje (se conserva) |
| POST | `/recetas` | `{ embalajeId, codigo, descripcion, cantidadAProducir, detalle:[{componenteId, cantidadAConsumir}] }` (R13) |
| GET | `/recetas/:id` | cabecera + detalle |
| PATCH | `/recetas/:id` | edita cabecera/detalle |

> **⚠️ Supersesión (2026-10-26) — pantalla de Recetas como mantenedor global.** Por decisión de Christian, la pantalla `Recetas` deja de usar el flujo "selector de embalaje → recetas de ese embalaje" (decisión M8) y pasa a ser un **mantenedor estándar**: tabla global de todas las recetas (código, embalaje, descripción, cantidad a producir, nº de componentes) con **búsqueda** y **paginación** server-side (`GET /recetas`), botón **Nueva Receta** (el embalaje se elige en el formulario) y **editar**. El **detalle** (grilla componente + cantidad consumida exigida por el spec) se consulta en una **vista de solo lectura** (acción "ver", disponible con nivel `LECTURA`), de modo que un usuario de solo lectura sigue viendo las cantidades por componente sin necesidad del formulario de edición (`TOTAL`).

**Carga masiva de Recetas** (ítem de menú `MATERIALES_CARGA_RECETAS`; implementado 2026-10-26)

Cargador dedicado para poblar recetas desde un Excel de **una sola hoja** `Recetas` (formato nuevo 2026-10-26): **una fila por componente**, con las columnas `Receta (código)` · `Embalaje (código)` · `Descripción` · `Cantidad a Producir` · `Componente (código)` · `Cantidad a Consumir`. Las columnas de cabecera (Embalaje, Descripción, Cantidad a Producir) **se repiten en cada fila** de la misma receta; el cargador **agrupa por `Receta (código)`** y exige que esos valores sean **consistentes** dentro del grupo (si difieren → error). Recetas y detalle **ya no forman parte del template general de Carga Masiva de Maestros**. El Embalaje (cabecera) y los Componentes **ya deben existir** como Artículos — este cargador **no crea artículos**. Reglas aplicadas (idénticas en dry-run y commit, reusando `recetaCreateSchema` + R13):

- Embalaje: artículo existente tipo `EMBALAJE`; Componentes: artículos existentes `MATERIAL_EMBALAJE`/`SERVICIO`; mínimo 1 componente.
- Código de receta **obligatorio** en cada fila; si ya existe en BD → error (la carga **crea, no actualiza**).
- **Cabecera consistente**: Embalaje / Descripción / Cantidad a Producir deben ser iguales en todas las filas de una misma receta (si difieren → error).
- Un componente no puede repetirse dentro de una misma receta → error.
- Cantidades `> 0`, descripción no vacía.
- **Éxito parcial por receta**: cada receta se procesa de forma independiente; las válidas se crean y las erróneas se reportan (mismo criterio que la Carga Masiva de Maestros). No es atómico por archivo.

**Template con referencia de Embalajes + ejemplo (2026-10-27).** El Excel descargado agrega una hoja de **SOLO REFERENCIA** `Embalajes` (pestaña gris, Código · Descripción) poblada con los artículos **tipo EMBALAJE** de la empresa activa, y la columna *Embalaje* de la hoja `Recetas` se emite como **desplegable** (dropdown) que apunta a esa hoja. `GET /carga-recetas/template?ejemplo=true` descarga además **filas de ejemplo** en la hoja `Recetas` (misma receta, hasta 2 componentes, para ilustrar la cabecera repetida) usando **códigos reales** de la empresa (primer embalaje + hasta 2 componentes; placeholders solo si aún no hay artículos). Notas de diseño:
- El dropdown es **ayuda visual**, no validación dura (Excel solo advierte si el valor no está en la lista); la validación real sigue en el cargador (existe + tipo `EMBALAJE`, R13).
- El **parseo del archivo subido NO exige la hoja `Embalajes`**: se usa un registro de generación aparte (con la hoja de referencia + la columna `fk`), mientras que el parseo sigue con el registro de una sola hoja. Así, reutilizar un template viejo o borrar la hoja de referencia **no rompe la carga**. Las FK `externo` no se validan contra el archivo; el embalaje se resuelve contra la BD como siempre.

| Método | Ruta | Notas |
|---|---|---|
| GET | `/carga-recetas/template` | descarga el Excel base: hoja `Recetas` + hoja de referencia `Embalajes` (dropdown en la columna Embalaje). `?ejemplo=true` agrega filas de ejemplo con códigos reales — nivel `LECTURA` |
| POST | `/carga-recetas/validar` | dry-run: valida sin escribir — nivel `LECTURA` |
| POST | `/carga-recetas` | carga a la base — nivel `TOTAL` |
| POST | `/carga-recetas/reporte` | Excel con el detalle de errores de una validación — nivel `LECTURA` |

**Tipos de movimiento (mantenedor)**
| Método | Ruta | Notas |
|---|---|---|
| GET | `/tipos-movimiento` | filtro `modulo?`, `clase?` |
| POST | `/tipos-movimiento` | `{ codigo, descripcion, modulos[], clase, requierePrecio, entidadRelacionada, emiteDTE, indTrasladoSii }` (D12/R26: `indTrasladoSii` requerido si `emiteDTE = true`) |
| PATCH | `/tipos-movimiento/:id` | |

**Movimientos** (R1 reescrita 2026-08-29 — cabecera primero, líneas después, confirmar al final; mismo patrón que `compras.md` Orden de Compra)
| Método | Ruta | Notas |
|---|---|---|
| GET | `/movimientos` | filtros tipo, **estado**, fecha, bodega, `elegibleProforma?` (R25: solo CONFIRMADO, clase SALIDA, tipo con `generaProforma`, sin Proforma vigente), paginado |
| GET | `/movimientos/:id` | cabecera + detalle |
| POST | `/movimientos` | solo cabecera (`tipoMovimientoId`, `fechaMovimiento`) — nace `BORRADOR`, sin líneas. Valida R14 |
| PATCH | `/movimientos/:id` | edita cabecera (entidad, bodegas, guía, datos de transporte) — solo mientras `BORRADOR` |
| DELETE | `/movimientos/:id` | soft delete — solo mientras `BORRADOR` |
| POST | `/movimientos/:id/detalle` | agrega línea — solo mientras `BORRADOR`, sin efecto en saldo todavía |
| PATCH | `/movimientos/:id/detalle/:detalleId` | edita línea — solo mientras `BORRADOR` |
| DELETE | `/movimientos/:id/detalle/:detalleId` | elimina línea — solo mientras `BORRADOR` |
| GET | `/movimientos/plantilla-detalle` | descarga el Excel base para importar líneas: hoja `Lineas` (Artículo código · Cantidad · Precio Unitario) + hoja de referencia `Articulos` (dropdown en la columna Artículo) — nivel `LECTURA`. Nombres de pestaña sin tilde (convención del motor, igual que `Paises`); los encabezados y títulos sí llevan tilde |
| POST | `/movimientos/:id/detalle/lote` | agrega varias líneas en una operación (`{ lineas: [{ articuloId, cantidad, precioUnitario? }] }`) — selección de artículos de la OC (R22, 2026-12-01). Solo `BORRADOR`, todo o nada — nivel `TOTAL` |
| GET | `/movimientos/ordenes-compra-recepcion` | OCs de Materiales `EMITIDAS` (cualquier temporada), `?entidadId` opcional — para el combo del Movimiento. `OPER_MATERIALES` `LECTURA` |
| GET | `/movimientos/ordenes-compra-recepcion/:id` | avance por artículo: `cantidadOc`, `recibido`, `pendiente`, `maximoRecibible` (con tolerancia), `precioUnitario` de la OC, `toleranciaPct` — `OPER_MATERIALES` `LECTURA` |
| POST | `/movimientos/:id/detalle/importar` | importa líneas desde Excel al detalle de un movimiento en `BORRADOR` (carga inicial de stock). Multipart. **Éxito parcial**: inserta las filas válidas y devuelve `{ importadas, total, errores[] }`. Resuelve el artículo **por código** (existe + activo), exige `cantidad > 0` y precio solo si `tipoMovimiento.requierePrecio` (R9). El usuario revisa en la grilla y confirma con el flujo normal — nivel `TOTAL` |

> **Importación de líneas / carga inicial de stock (2026-10-27).** El botón "Importar desde Excel" en el detalle del Movimiento (solo `BORRADOR` + permiso) llena las líneas desde un Excel para revisar y confirmar; al confirmar, el motor PMP inicializa `SaldoArticulo` desde cero (caso `cantidadActual = 0` de la fórmula ENTRADA). El template usa el motor de carga masiva (`carga-maestros`) con el mismo criterio anti-ruptura que Recetas: el **parseo** usa un registro de una sola hoja (`Lineas`), así la hoja de referencia `Articulos` **no es obligatoria** al subir (reutilizar un template viejo o borrarla no rompe la importación). El dropdown apunta a un rango con nombre (`definedName`). La función es genérica para cualquier Movimiento en `BORRADOR`.
| POST | `/movimientos/:id/confirmar` | revalida R2/R9/R10/R11/R12/R14/R5/R6 contra lo persistido, aplica el motor de PMP/saldo en una transacción y pasa a `CONFIRMADO` (inmutable) |
| POST | `/movimientos/:id/anular-recepcion` | solo si `CONFIRMADO` y vinculado a una OC de Materiales (R24) — genera el Movimiento inverso `SALIDA`, revierte el saldo y la OC vuelve a `EMITIDA`. 422 si ya se anuló o no hay saldo suficiente |
| POST | `/movimientos/:id/guia-despacho/emitir` | Guía de Despacho electrónica vía LibreDTE (R26, Fase 1: solo DTE temporal) — solo si `tipoMovimiento.emiteDTE` y `estado = CONFIRMADO`. Idempotente: reintenta si el `DocumentoDte` quedó en `ERROR`, no reemite si ya está `TEMPORAL_CREADO` |
| GET | `/movimientos/:id/guia-despacho` | estado actual del `DocumentoDte` del Movimiento (R26) — 404 si aún no se ha intentado emitir |

> PDF del comprobante de Movimiento sigue vía Motor de Documentos genérico (Etapa 4), no por `/api/materiales`: `GET /api/documentos/movimiento/:id.pdf`. El PDF interno de Guía de Despacho (`POST /api/documentos/movimiento-guia-despacho/:id/emitir`, no válido como DTE) sigue existiendo en el backend pero el botón del listado ya no lo usa — ver R26.

**Saldos / Consulta**
| Método | Ruta | Notas |
|---|---|---|
| GET | `/saldos` | filtros `bodegaId?`, `tipo?`, `bajoCritico?` (Bodegas se listan en `/api/config/bodegas`) |
| GET | `/saldos-terceros` | R27: saldo por bodega TERCEROS × entidad × artículo (enviado, devuelto, saldo, valor PMP); filtro `entidadId?`. `REPORTES_STOCK_MATERIALES` `LECTURA` |
| POST | `/consulta-stock-receta` | body: `{ embalajes:[{articuloId, cantidad}], bodegaIds:[] }` → componentes con stock por bodega y `estado`/`motivos` (R15) |

---

**Proformas de venta de materiales** (ítem de menú propio `MATERIALES_PROFORMA`, R25)
| Método | Ruta | Notas |
|---|---|---|
| GET | `/proformas` | filtros `entidadId?`, `estado?`, paginado |
| GET | `/proformas/:id` | cabecera + líneas + cuotas + Movimiento de origen |
| POST | `/proformas` | `{ movimientoId, formaPagoId?, condicionPagoId?, monedaId, observaciones? }` — líneas se copian desde el Movimiento (R25) |
| PATCH | `/proformas/:id` | cabecera (forma/condición de pago, moneda, observaciones) — solo `BORRADOR` |
| PATCH | `/proformas/:id/lineas/:lineaId` | solo `{ precioUnitario }` — cantidad/artículo no editables — solo `BORRADOR` |
| POST | `/proformas/:id/enviar-validacion` | exige todas las líneas con precio > 0 → `ENVIADA_VALIDACION` |
| POST | `/proformas/:id/anular` | desde `BORRADOR` o `ENVIADA_VALIDACION` → `ANULADA`; libera el Movimiento para una nueva Proforma |

> La **emisión** de la factura real (DTE) y la transición a `FACTURADA` quedan para cuando exista `cobranza.md` — fuera de esta entrega.

---

**Órdenes de Compra de Materiales** (ítem de menú propio `MATERIALES_OC`, mismo patrón que `COMPRAS_OC`)
| Método | Ruta | Notas |
|---|---|---|
| GET | `/ordenes-compra` | filtros `entidadProveedorId?`, `estado?`, paginado |
| GET | `/ordenes-compra/:id` | cabecera + líneas + cuotas + `recepcion` (avance por artículo, R22 2026-12-01) |
| POST | `/ordenes-compra/:id/cerrar-recepcion` | `EMITIDA → RECEPCIONADA` con saldo pendiente (R22, 2026-12-01) — exige ≥1 recepción confirmada no anulada y ningún Movimiento `BORRADOR` vinculado |
| POST | `/ordenes-compra` | solo cabecera — nace `BORRADOR`, sin líneas (R19) |
| PATCH | `/ordenes-compra/:id` | edita cabecera — solo mientras `BORRADOR` (R20). Al fijar/cambiar `condicionPagoId` recalcula el snapshot de cuotas (R21) |
| DELETE | `/ordenes-compra/:id` | soft delete — solo mientras `BORRADOR` o `EMITIDA` sin Movimiento activo |
| POST | `/ordenes-compra/:id/lineas` | agrega línea (`articuloId`, `cantidad`, `precioUnitario`) — solo `BORRADOR` |
| PATCH | `/ordenes-compra/:id/lineas/:lineaId` | edita línea — solo `BORRADOR` |
| DELETE | `/ordenes-compra/:id/lineas/:lineaId` | elimina línea — solo `BORRADOR` |
| POST | `/ordenes-compra/:id/emitir` | `BORRADOR → EMITIDA` (R20); exige ≥1 línea |

> El ingreso a stock **no** es un endpoint de este submódulo: se hace con `POST /movimientos` + `/detalle` + `/confirmar` (arriba) pasando `ordenCompraMaterialId` en la cabecera del Movimiento (R22).

---

## 7. Frontend (Next.js 15, `fas-web/app/(app)/materiales/`)

| Ruta | Pantalla | Contenido |
|---|---|---|
| `/articulos` | Maestro de artículos | Tabla con filtro por tipo/estado, búsqueda. Alta/edición: tipo, código, descripción, descripción extranjera, unidad, **tipo de costeo** (al elegir `ESTANDAR` muestra campo valor y oculta control de stock), **stock crítico**, adjuntar documentos. |
| `/articulos/[id]` | Detalle | Datos, saldos por bodega, recetas (si es embalaje), documentos. |
| `/articulos/[id]/recetas` | Recetas del embalaje | Cabecera (código, descripción, cantidad a producir) + grilla de detalle (componente, cantidad a consumir decimal). |
| `/tipos-movimiento` | Mantenedor de tipos | Código, descripción, módulos (multiselect), clase, requiere precio, entidad relacionada, emite DTE. |
| `/movimientos/nuevo`, `/movimientos/:id` | **Materiales y envases** | Pantalla completa (reescrita 2026-08-29, mismo patrón que la Orden de Compra): `/nuevo` solo pide tipo de movimiento + fecha y crea la cabecera `BORRADOR`; `/:id` habilita cabecera editable (entidad, bodega origen/destino, guía/referencia, **bloque DTE** condicional si `emiteDTE`: transportista, RUT y nombre chofer, placas, hora salida/llegada) + tabla de líneas con agregar/editar/eliminar (mutaciones inmediatas contra el backend, sin efecto en saldo). Acciones: "Guardar cabecera", "Eliminar borrador", "Confirmar movimiento" (aplica el motor de PMP y bloquea edición), y en el menú de la fila del listado: "Descargar PDF" y "Emitir Guía de Despacho" (esta última solo si `emiteDTE` y `CONFIRMADO` — dispara el DTE temporal real vía LibreDTE, R26, no el PDF interno; el resultado se muestra por toast, sin diálogo ni descarga en esta fase). Si `CONFIRMADO` y vinculado a una OC de Materiales sin anular todavía: botón **"Anular recepción"** (R24) — genera el movimiento inverso y muestra el vínculo cruzado (badge "Reverso del Movimiento #X" en el inverso, link "ver movimiento inverso" en el original). |
| `/consulta-stock-receta` | Analizador de stock | Multiselect de embalajes + cantidad c/u, multiselect de bodegas. Resultado: por componente, stock en **cada** bodega + badge de estado: `OK` (verde), `Stock Crítico` (amarillo), `Sin Stock` (rojo), `Trasladar` (amarillo). |
| `/ordenes-compra/nuevo`, `/ordenes-compra/:id` | Orden de Compra de Materiales | Mismo patrón que la OC de fruta y que `/movimientos/:id`: `/nuevo` crea la cabecera `BORRADOR` (proveedor, forma/condición de pago, moneda); `/:id` habilita cabecera + tabla de líneas (artículo, cantidad, precio unitario, monto calculado) con agregar/editar/eliminar mientras `BORRADOR`. Acciones: "Guardar cabecera", "Eliminar borrador", "Emitir OC" (bloquea edición, R20). Desde una OC `EMITIDA`, botón "Registrar ingreso" que abre `/movimientos/nuevo?ordenCompraMaterialId=:id` precargando entidad y líneas sugeridas desde la OC. |

UI con shadcn/ui. Los campos condicionales (valor estándar, bloque DTE) se muestran/ocultan según selección.

---

## 8. Criterios de aceptación (Given / When / Then)

- **CA1 (R3):** Al crear artículo `ESTANDAR` sin `valorEstandar` → 422; al guardarlo, `controlaStock = false`.
- **CA2 (R4):** Al crear `SERVICIO` con costeo `PROMEDIO_PONDERADO` → 422.
- **CA3 (R5):** Saldo 10 a PMP 100; `ENTRADA` de 10 a precio 200 → saldo 20, PMP 150.
- **CA4 (R6):** Saldo 20 a PMP 150; `SALIDA` de 5 → saldo 15, PMP 150, consumo valorizado 750.
- **CA5 (R2):** Saldo 100; `SALIDA` de 120 → 422, saldo intacto.
- **CA6 (R9):** Tipo con `requierePrecio=true`; línea sin `precioUnitario` → 422.
- **CA7 (R10):** Tipo con `emiteDTE=true` sin datos de transporte → 422.
- **CA8 (R11):** `TRASLADO` mueve 10 de B1 a B2 → B1 −10, B2 +10, en una transacción.
- **CA9 (R13):** Receta con componente tipo `ENVASE` → 422; cabecera sobre artículo no `EMBALAJE` → 422.
- **CA10 (R14):** Movimiento de Materiales con tipo cuyo `modulos` no incluye `MATERIALES` → 422.
- **CA11 (R15-demanda):** Embalaje E con receta (producir 100; componente C consume 50). Consulta con cantidad 200 → demanda de C = 100.
- **CA12 (R15-OK):** Demanda 100, stockTotal 500, crítico 50, sin filtro → `OK`.
- **CA13 (R15-Crítico):** Demanda 100, stockTotal 120, crítico 40, sin filtro → `WARNING ["Stock Crítico"]` (120−100=20<40).
- **CA14 (R15-Sin Stock):** Demanda 100, stockTotal 80 → `DANGER ["Sin Stock"]`.
- **CA15 (R15-Trasladar):** Demanda 100, crítico 10, filtro [B1] con stock B1=60, total B1+B2=150 → `WARNING ["Trasladar"]`.
- **CA16 (R15-ambos):** Demanda 100, crítico 40, filtro [B1] con B1=60, total=120 → `WARNING ["Stock Crítico","Trasladar"]`.
- **CA17 (R15-desglose):** La respuesta lista el stock de C en TODAS las bodegas, aunque el filtro sea [B1].
- **CA18 (R15-NA):** Componente `SERVICIO` → estado `NA` (no se evalúa stock).
- **CA19 (R7):** Si falla la actualización de saldo, el movimiento hace rollback completo.
- **CA20 (R19):** `entidadProveedorId` sin `PROVEEDOR` en `tipos` → 422 al crear/editar la OC.
- **CA21 (R20):** OC `EMITIDA`; `PATCH` de cabecera o línea → 422 ("ya fue emitida y no puede editarse").
- **CA22 (R21):** `CondicionPago` con una cuota `MONTO_UNITARIO`; se intenta asignar a una OC de Materiales → 422.
- **CA23 (R21):** `CondicionPago` con cuotas 100% `PORCENTAJE` (30/70); se asigna a la OC → se crean 2 `OrdenCompraMaterialCuotaPago` snapshot.
- **CA24 (R22-articulo):** Movimiento con `ordenCompraMaterialId` y una línea de artículo que no está en la OC → 422 al confirmar.
- ~~**CA25–CA29**~~ **SUPERSEDED (2026-12-01)** por la supersesión de R22 (recepciones parciales + tolerancia) — reemplazados por CA25b–CA29b. Texto original: CA25 (10 en OC, 15 recibido → 422 sin tolerancia), CA26 (todo recepción cierra la OC), CA27 (un solo Movimiento por OC), CA28 (eliminar borrador libera la OC), CA29 (falta un artículo → 422 "no hay recepción parcial").
- **CA25b (R22-tope):** Empresa con tolerancia 10 %; línea de OC con `cantidad=10`; ya recibido 6 → Movimiento con 5 del mismo artículo se confirma (11 ≤ 11); con 6 → 422 indicando máximo 5. Con tolerancia 0, el tope es exactamente 10. Un artículo repetido en dos líneas de la OC (4 + 6) se controla sumado (10).
- **CA26b (R22-cierre):** OC con artículos A=10 y B=5. Movimiento confirma A=10 → OC sigue `EMITIDA`. Segundo Movimiento confirma B=5 → OC pasa a `RECEPCIONADA` en la misma transacción.
- **CA27b (R22-borrador-único):** OC con un Movimiento `BORRADOR` activo vinculado; vincular otro Movimiento a la misma OC → 422. Con Movimientos `CONFIRMADOS` previos (y ningún borrador) sí se puede vincular uno nuevo.
- **CA28b (R22-borrador):** eliminar (soft delete) el Movimiento `BORRADOR` vinculado libera la OC para un nuevo borrador.
- **CA29b (R22-parcial / requiereOC):** OC con A y B; Movimiento confirma solo A → se confirma, la OC sigue `EMITIDA` con B pendiente. Un tipo con `requiereOC=true` sin `ordenCompraMaterialId` → 422 al confirmar; marcar `requiereOC` en un tipo que no es `ENTRADA` → 422.
- **CA29c (R22-cerrar-recepción):** OC `EMITIDA` con una recepción confirmada y saldo pendiente → `POST /ordenes-compra/:id/cerrar-recepcion` la deja `RECEPCIONADA`. Sin recepción confirmada, con un `BORRADOR` vinculado, o en otro estado → 422. Una recepción anulada no cuenta como recibida.
- **CA30 (R20-eliminación, OCM-QA-002):** OC `EMITIDA` sin Movimiento → `DELETE` la elimina (soft delete). OC `EMITIDA` con un Movimiento `BORRADOR` o `CONFIRMADO` activo vinculado → `DELETE` → 422.
- **CA31 (R24-anular):** OC `RECEPCIONADA` con su Movimiento `CONFIRMADO` vinculado; `POST /movimientos/:id/anular-recepcion` → se crea el Movimiento `SALIDA` inverso `CONFIRMADO`, el saldo vuelve al valor previo a la recepción, la OC pasa a `EMITIDA`, y la OC ahora sí acepta `DELETE` (ya no tiene Movimiento activo).
- **CA32 (R24-doble-anulación):** Sobre el mismo Movimiento del CA31, se intenta `POST /movimientos/:id/anular-recepcion` una segunda vez → 422 ("ya fue anulado").
- **CA33 (R24-sin-saldo):** El material recibido se consumió después (ej. usado en una Receta) dejando saldo insuficiente; se intenta anular la recepción → 422 (`StockInsuficienteError`), no se crea el reverso, la OC permanece `RECEPCIONADA`.

- **CA34 (R27-saldo):** Bodega propia con 1.000; traslado de 300 a la bodega TERCEROS con Productor A, 200 con Productor B, devolución de 120 de A → `GET /saldos-terceros`: A enviado 300 / devuelto 120 / saldo 180; B saldo 200; la suma (380) es igual al saldo de la bodega TERCEROS.
- **CA35 (R27-entidad):** Traslado hacia una bodega TERCEROS sin entidad → 422 al confirmar.
- **CA36 (R27-saldo-entidad):** A tiene 50 y B 500 en la bodega TERCEROS; devolver 60 a nombre de A → 422 aunque la bodega tenga 550.
- **CA37 (R27-terceros-terceros):** Traslado entre dos bodegas TERCEROS → 422.
---

## 9. Plan de implementación (orden para Claude Code)

1. Schema Prisma + migración + seed (bodega `PRINCIPAL`, tipos de movimiento base de ejemplo).
2. Capa `schema (zod)`.
3. Maestro de artículos (repo + service R3/R4 + routes + documentos).
4. Recetas (repo + service R13 + routes).
5. Mantenedor de tipos de movimiento (repo + routes).
6. Movimientos: `POST /movimientos` transaccional con PMP y validaciones R2/R5/R6/R9/R10/R11/R12/R14.
7. `/saldos` y `POST /consulta-stock-receta` (lógica R15).
8. Tests CA1–CA19.
9. Frontend: artículos → recetas → tipos de movimiento → movimientos (form + bloque DTE) → consulta de stock.
10. Orden de Compra de Materiales: schema Prisma (`OrdenCompraMaterial`+`Linea`+`CuotaPago`, campo `ordenCompraMaterialId` en `Movimiento`) + migración; repo/service/routes con R19–R23; enganchar la validación/cierre (R22) dentro de `confirmarMovimientoTransaccional` existente; ítem de menú `MATERIALES_OC` en el seed; tests CA20–CA30; frontend `/ordenes-compra`.

---

## 10. Definition of Done

- [ ] Migración aplicada + seed.
- [ ] Endpoints de §6 implementados y validados con zod.
- [ ] Invariantes R1–R15 garantizadas por el service.
- [ ] Tests CA1–CA19 en verde.
- [ ] Pantallas de §7 navegables, con campos condicionales (valor estándar, bloque DTE) y badges de estado en la consulta.
- [ ] Schema incorporado al `CLAUDE.md` global.
- [ ] Orden de Compra de Materiales: invariantes R19–R23 garantizadas por el service, tests CA20–CA30 en verde, pantalla `/ordenes-compra` navegable.

> **Tipo de cambio en la Proforma de Venta de Materiales — 2026-11-09.** Igual que la Proforma de Servicios a Productor: `ProformaMaterial.tipoCambio Decimal(14,4)?` (CLP por 1 unidad), **obligatorio si la moneda no es CLP** (crear/editar/enviar a validación), normalizado a null en CLP; al cambiar la moneda se limpia. Botón "Obtener" (`GET /api/materiales/proformas/tipo-cambio?moneda=&fecha=`, LECTURA en `MATERIALES_PROFORMA`) con las fuentes configuradas en Integraciones (`TC_*`). La Factura Nacional ya no exige CLP para la Proforma de Materiales: convierte cada precio a CLP con ese tipo de cambio (precio original en `precioUnitarioOrigen`) y guarda el tipo de cambio en la factura.
