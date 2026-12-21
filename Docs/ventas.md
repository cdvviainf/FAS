# Módulo Ventas — `ventas.md`

> **Estado:** BORRADOR DE CONTEXTO (definición en curso).
> **Q1 (Folio / número de instructivo): RESUELTA** — `Folio` = Número de Instructivo (mismo campo). **Supersesión (2026-08-13, R10):** pasa de manual a **automático** — `{prefijo del Tipo de Embarque}{folio de la NV}`. Ver §4.2, R6 / R10 / R11.
> **Refinamiento (cierre de `compras.md`):** el modelo Embarque → Instructivo se corrige a **padre** (el Embarque, identificado por `Folio`) + **hijos por punto de retiro** (`001A-1`, `001A-2`…). Reemplaza el modelo previo "1 instructivo = 1 contenedor plano". Ver §4.2 y R6 / R11.
> Este documento consolida lo definido en la narrativa de negocio + las pantallas del sistema legado (Nota de Venta y Orden de Embarque). Los `TODO` y la sección §10 marcan lo que falta cerrar.

---

## 1. Propósito y alcance

Sistematizar el ciclo comercial de exportación de Frutera Agrosan, desde el compromiso de venta con el cliente hasta la generación del **Instructivo de Embarque**, entidad ancla que gobierna toda la lógica del negocio aguas abajo.

**En alcance (Etapa 1):**

- **Nota de Venta** (Cierre de Negocio): encabezado + detalle de fruta comprometida.
- **Solicitud de Reserva de Espacios**: output hacia el Gestor Logístico y captura de su respuesta.
- **Instructivo / Orden de Embarque**: encabezado + contenedor + asignación de fruta, validado contra lo comprometido en la Nota de Venta.

**Fuera de alcance:**

- **Programa Comercial** (presupuesto de temporada por semana de embarque): en duda si se sistematiza. Parking lot, no se modela en Etapa 1.
- **Despacho de fruta / descuento de Stock**: se define en Operaciones/Stock. Este módulo solo deja el anclaje (FK a `Embarque`).
- **Proforma y Factura DTE**: definidas en Cobranza (`cobranza.md`). Ventas solo hereda el precio sugerido.
- **Determinación de precios definitiva** (Etapa 3).

---

## 2. Contexto y dependencias cross-módulo

- **El número de instructivo NACE en el Instructivo / Orden de Embarque.** Se **calcula automáticamente** al generar el Embarque (2026-08-13, R10: `{prefijo del Tipo de Embarque}{folio de la NV}`) y queda en el campo **`Folio`** del Embarque (`Folio` = Número de Instructivo, mismo dato; ej. `MAR0042`). Es el identificador de negocio ancla y la identidad del **instructivo padre**. Lo referencian por FK **al `Embarque`**: **Despacho, Compras (OC de fruta), Facturas, Reclamos, Liquidaciones, Precios.** El Embarque genera además **≥1 instructivos hijos** por punto de retiro, con código autogenerado `{folio}-{n}` (ej. `MAR0042-1`; ver R11).
- **Corrección a `reclamos.md`:** el campo `instructivo` (hoy texto libre, "pendiente de FK") pasa a **FK a `Embarque`** una vez cerrado este módulo. → *reconcile posterior.*
- **Compras:** el mismo número de instructivo se reutiliza en las Órdenes de Compra de fruta. La mecánica exacta (unicidad global vs. conciliación por valor) se resuelve en `compras.md`.
- **Cobranza:** el eje operacional de `cobranza.md` es el **Embarque**. El `Valor` de la asignación de contenedor (heredado desde la Nota de Venta) alimenta el precio **sugerido** de la Proforma, que es editable en esa instancia.
- **Entidades:** requiere tipos/roles de `Entidad`: Cliente, Comprador, Notify, Consignatario, Facturar a, Naviera, Embarcador, Agente Aduana, Transportista, **Gestor Logístico**.

---

## 3. Actores y permisos

| Perfil | Acceso |
|---|---|
| Ventas (Giovanni) | Total sobre Nota de Venta e Instructivo de Embarque. |
| — | (Definir niveles LECTURA/TOTAL por ítem de menú al cerrar el spec.) |

`TODO`: mapear a perfil + ítem de menú + nivel, según patrón de `usuarios-perfiles.md`.

---

## 4. Modelo de datos (Prisma)

> Convenciones FAS: `Int @id @default(autoincrement())` para entidades locales; `String` solo para referencias a `Usuario` (Better Auth). Auditoría + softdelete en entidades operativas.

### 4.1 Nota de Venta

> **⚠️ Supersesión (2026-07-27) — Cierre Comercial v1.** Por decisión de Christian, el contrato de esta sección se **reemplaza** en los siguientes puntos, ya implementados en `fas-api`/`fas-web`:
> - `formaPagoId` + `saldoPagoId` (sueltos) → **`condicionPagoId`** (FK a `CondicionPago`, mismo maestro cuotas % + plazoDias que usa Compras). Las cuotas se **snapshotean** en `NotaVentaCuotaPago` al guardar — no cambian retroactivamente si se edita la plantilla `CondicionPago` después (ver R12).
> - ~~`calibres NotaVentaDetalleCalibre[]` (multiselect) → `calibreInicioId`/`calibreFinId` (FK a `Calibre`, rango sobre el maestro ordenado por especie)~~ **Revertido en la supersesión de 2026-07-30 (ver abajo).**
> - `modalidadVentaId`, `clausulaVentaId` (Incoterm), `tipoFleteId` quedan como FK reales al catálogo genérico `Parametro` (antes eran `Int` suelto a la espera de que existieran sus `TipoParametro`; ya se dieron de alta vía seed: `MODALIDAD_VENTA`, `INCOTERM`, `TIPO_FLETE`).
> - **Fuera de esta implementación:** el bloque Embarque/Instructivo (§4.2) y Solicitud de Reserva (§4.3) siguen sin implementar, diferidos a una etapa posterior — no se tocan por esta supersesión.
> Ver `Docs/Hallazgos/notas-venta-instructivo-embalaje.md` para el detalle de la reconciliación QA.
>
> **⚠️ Supersesión (2026-07-30).** Por decisión de Christian, se **revierte** el punto de calibre de la supersesión anterior: `NotaVentaDetalle` vuelve a usar **multiselect** (`calibres NotaVentaDetalleCalibre[]`, tabla intermedia, mismo patrón que `SolicitudInspeccionCalibre`) en vez del rango `calibreInicioId`/`calibreFinId`. Válido: cada `calibreId` debe existir, no estar bloqueado, y pertenecer a la misma especie de la línea (ya no aplica la comparación de `orden` entre inicio/fin). Además, se implementa una **versión mínima** del bloque Embarque (§4.2): solo el encabezado ancla (`id`, `notaVentaId`, `numeroInstructivo`/Folio, auditoría), suficiente para la acción "Generar Embarque" desde el Cierre Comercial y para navegar a una página con las 4 pestañas del workflow (Solicitud de Espacio, Seleccionar Pallets, Generar Instructivos, Despachar) — **sin contenido ni lógica de negocio todavía**. Las tablas hijas del spec (`EmbarqueContenedor`, `AsignacionContenedor`, `InstructivoHijo`, `SolicitudReserva`) y la herencia de campos R4 se agregan cuando se implemente cada pestaña. R3 (bloquear borrado de NV con Embarque asociado) sí se implementó ya, dado que no depende de esos campos.
>
> **⚠️ Supersesión (2026-07-30, segunda decisión del día).** Por decisión de Christian: (a) `compradorId` (FK a `Entidad`, rol "Comprador" independiente) se **reemplaza** por `compradorContactoId` (FK a `EntidadContacto`) — el Comprador pasa a ser un contacto de la propia Entidad Cliente, mismo patrón que `SolicitudInspeccion.contactoId`; se elimina "Comprador" como rol/tipo de `Entidad` en la lista de roles (§2, línea 35) y de R4 (línea 349, ya no aplica herencia porque el contacto depende del cliente, no se hereda como Entidad suelta). No hay backfill posible (un id de Entidad no corresponde a ningún id de EntidadContacto): los Cierres Comerciales existentes pierden el Comprador asignado. (b) `clienteId` sigue siendo `Int` obligatorio, pero ahora existe una Entidad placeholder sembrada ("Cliente Sin Definir", código fijo `CLIENTE-SD`) que se preselecciona automáticamente al crear un Cierre Comercial nuevo cuando el cliente real todavía no se conoce — editable en cualquier momento, incluso después de guardado.
>
> **⚠️ Agregado (2026-10-06) — Tipo de Venta (Exportación / Nacional).** El Cierre Comercial gana `tipoVenta` (`enum TipoVenta { EXPORTACION NACIONAL }`, default `EXPORTACION`; migración con el DEFAULT backfilleando los existentes a EXPORTACION). Es un **select en la cabecera** del formulario. Hoy es **informativo + un guard**: como el sistema solo tiene facturación de exportación (DTE 110), si el Cierre es `NACIONAL` se **bloquea la generación de Factura de Exportación** (`factura-exportacion.service.crearBorradorDesdeProforma` lanza 422) — hasta que exista facturación nacional. No afecta ningún otro flujo.
>
> **⚠️ Supersesión (2026-09-30) — Cláusula de Venta (Incoterm) sale de `Parametro`.** Por decisión de Christian: `clausulaVentaId` deja de ser FK al catálogo genérico `Parametro` (`TipoParametro` `INCOTERM`) y pasa a ser FK al mantenedor dedicado **`ClausulaVenta`** (`config/clausulas-venta`, mismo patrón tenant-scoped que el resto de mantenedores, ver `Docs/mantenedores-generales.md`). Motivo: el catch-all `Parametro` no exponía `requiereFlete`/`requiereSeguro` en su listado — el mantenedor dedicado sí (columnas propias). Migración `clausula_venta_dedicada` (2026-09-30) preserva los `id` que las filas tenían como `Parametro` tipo `INCOTERM`, así que las FK existentes en `NotaVenta`/`OrdenCompra` no se reescriben. `modalidadVentaId`/`tipoFleteId` **no** se ven afectados — siguen siendo `Parametro` genérico.

```prisma
model NotaVenta {
  id               Int       @id @default(autoincrement())
  folio            Int       @unique              // correlativo autonumérico (ver §5 R1)
  fecha            DateTime
  tipoVenta        TipoVenta @default(EXPORTACION) // Exportación / Nacional (2026-10-06)

  // --- Partes / entidades ---
  clienteId        Int  // preselecciona placeholder "Cliente Sin Definir" al crear (ver supersesión)
  compradorContactoId Int?  // FK -> EntidadContacto, contacto del propio clienteId (ver supersesión)
  notifyId         Int?
  consignatarioId  Int?  // antes clienteFinalId (supersede 2026-08-13) — usa el rol CONSIGNATARIO de TipoEntidad, ya existía y no se usaba

  // --- Destino / logística comercial ---
  // paisDestinoId depende de mercadoId en el formulario (UI): un Mercado agrupa
  // varios Países (mantenedores-generales.md), así que el select de País Destino
  // se filtra por el Mercado elegido y se resetea si este cambia.
  tipoEmbarqueId   Int
  mercadoId        Int
  paisDestinoId    Int
  puertoDestinoId  Int?
  direccionId      Int?
  direccionDetalle String?

  // --- Condiciones de venta ---
  modalidadVentaId Int?      // FK → Parametro (TipoParametro MODALIDAD_VENTA)
  clausulaVentaId  Int?      // FK → ClausulaVenta (ver supersesión 2026-09-30, antes Parametro/INCOTERM)
  tipoFleteId      Int?      // FK → Parametro (TipoParametro TIPO_FLETE)
  condicionPagoId  Int?      // FK → CondicionPago ("Forma de Pago" en UI; snapshot en NotaVentaCuotaPago, ver R12)
  monedaId         Int

  observaciones    String?

  detalles         NotaVentaDetalle[]
  cuotasPago       NotaVentaCuotaPago[]             // snapshot inmutable de CondicionPago.cuotas al guardar (R12)
  embarques        Embarque[]

  creadoPorId      String                          // Usuario (Better Auth)
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt
  deletedAt        DateTime?

  @@index([clienteId])
  @@index([fecha])
}

model NotaVentaCuotaPago {
  id              Int              @id @default(autoincrement())
  notaVentaId     Int
  notaVenta       NotaVenta        @relation(fields: [notaVentaId], references: [id], onDelete: Cascade)

  fechaReferencia FechaReferenciaPago @default(FACTURA)  // FACTURA/ZARPE/ENVIO_DOCUMENTOS
  plazoDias       Int
  tipoValor       TipoValorCuota   @default(PORCENTAJE)  // PORCENTAJE/MONTO_UNITARIO
  porcentaje      Decimal?         @db.Decimal(5, 2)      // requerido si tipoValor=PORCENTAJE
  valorUnitario   Decimal?         @db.Decimal(14, 4)     // requerido si tipoValor=MONTO_UNITARIO
  monedaId        Int?
  moneda          Moneda?          @relation(fields: [monedaId], references: [id])
  unidadId        Int?
  unidad          UnidadMedida?    @relation(fields: [unidadId], references: [id])
  montoCalculado  Decimal?         @db.Decimal(14, 4)     // valorUnitario × cantidad real (cajas/kilos), solo MONTO_UNITARIO — recalculado en cada cambio de detalles
  descripcion     String?

  @@index([notaVentaId])
}
```

**Regla de cuotas (2026-07-28, mismo contrato que `compras.md` §4.2.1):** las cuotas `PORCENTAJE` son **siempre obligatorias** y deben sumar exactamente 100% entre sí, exista o no además una cuota `MONTO_UNITARIO`. A lo sumo **una** cuota puede ser `MONTO_UNITARIO`, y debe ser la primera (índice 0) — representa un **cargo adicional** (USD/caja o USD/kilo según cantidad real de la NV), nunca un reemplazo del 100%. `unidadId` en esa cuota solo admite `CAJA` o `KG`; si es `KG`, cada `Articulo` involucrado en los detalles debe tener `kgNetoEnvase` válido (error de negocio si falta). `montoCalculado` se recalcula automáticamente cada vez que se agrega un detalle a la NV (`addDetalle`), ya que a diferencia de la OC los detalles se agregan incrementalmente después del encabezado.

```prisma

model NotaVentaDetalle {
  id             Int       @id @default(autoincrement())
  notaVentaId    Int
  notaVenta      NotaVenta @relation(fields: [notaVentaId], references: [id], onDelete: Cascade)

  fechaCompromiso DateTime
  especieId       Int
  variedadesTodas Boolean @default(false) // "Todas" (2026-12-14) — ver nota abajo
  variedades      NotaVentaDetalleVariedad[] // N:M (soft delete), vacía si variedadesTodas
  // variedadId: LEGADO (2026-12-14), nullable, ni se lee ni se escribe — migrado a la N:M
  articuloId      Int
  etiquetaId      Int?       // Etiqueta (Marca) de la línea (2026-10-18). Ver regla abajo.
  categoriaId     Int?
  tipoPalletId    Int?       // DB nullable; REQUERIDO en captura (2026-10-13): de él sale cajasPorPallet

  cantidadPallets Int
  cajasPorPallet  Int        // cifra del mantenedor CajasPorPallet (embalaje + tipo de pallet); sin default 108 (2026-10-13)
  cajas           Int
  precio          Decimal   @db.Decimal(14, 4)       // valor unitario por caja, en la moneda del encabezado

  calibres NotaVentaDetalleCalibre[]                 // multiselect (ver supersesión 2026-07-30, R12)

  ordenCompraLineas OrdenCompraLinea[]                // líneas de OC tomadas de esta línea (ver supersesión 2026-08-23, abajo)

  @@index([notaVentaId])
  @@index([etiquetaId])
}
```

> **Varias variedades por línea (2026-12-14, Christian).** La línea del Cierre admite **una o más variedades** (N:M `NotaVentaDetalleVariedad`, soft delete con único parcial) o **"Todas"** (`variedadesTodas = true`), con botón "Seleccionar todas" en el formulario. **"Todas" es dinámico**: cualquier variedad de la especie, incluidas las que se creen después. En la grilla del Cierre y en el PDF la columna Variedad dice **"Todas"** ("All" en el PDF en inglés), nunca la lista; si no, la lista separada por comas. Reglas derivadas: (a) **OC** — la línea de OC sigue teniendo UNA variedad, elegida entre las de la línea del Cierre (cualquiera de la especie si es "Todas"); se valida server-side bajo lock. Para cubrir varias variedades se toman varias líneas de OC contra la misma línea del Cierre. (b) **Embarque / R8 / Proforma** — un pallet calza con la línea si su variedad está en la lista (o la línea es "Todas"); las cajas no se separan por variedad. (c) **Edición con cajas comprometidas** por OC — se pueden **agregar** variedades o pasar a "Todas", **no quitar** (las OC ya tomaron alguna). (d) **API externa** (`api-externa.md`) acepta `variedadIds`/`variedadesTodas`; `variedadId` único sigue aceptado (legado). (e) La columna `variedadId` queda **legado nullable** porque la vista BI `th_gc` dependía de ella (`QA/vista_th_gc.sql` ya lee la N:M; recrear la vista tras el deploy).

> **Etiqueta (Marca) por línea (2026-10-18).** `NotaVentaDetalle.etiquetaId`
> (FK opcional a `Etiqueta`, `ON DELETE SET NULL`) captura la **etiqueta/marca**
> de la línea, con el **mismo contrato que `OrdenCompraLinea.etiquetaId`**
> (`compras.md` §4.3):
>
> - **Conjunto permitido** del artículo de embalaje = etiqueta principal
>   (`Articulo.etiquetaId`) ∪ adicionales (`ArticuloEtiqueta`). **FIJA** (1
>   permitida) → se autocompleta server-side y en la UI queda de solo lectura;
>   **DINÁMICA** (>1) → debe venir elegida (se valida en `agregarDetalle`/
>   `actualizarDetalle`; error de negocio si falta, si no pertenece al conjunto,
>   o si el artículo no tiene ninguna etiqueta configurada).
> - **Líneas históricas:** la columna es nullable y la migración es aditiva, así
>   que los detalles previos quedan con `etiquetaId = NULL`; la regla FIJA/
>   DINÁMICA solo aplica al crear/editar.
> - **Precarga en Orden de Compra:** al tomar una línea del Cierre, la OC usa la
>   etiqueta del Cierre como **valor inicial editable** (no se copia de forma
>   obligatoria — la OC resuelve la suya contra el conjunto permitido del
>   artículo, ver `compras.md`). Por eso la etiqueta **no** integra el bloqueo de
>   identidad por cajas comprometidas descrito abajo: puede cambiarse aunque la
>   línea ya tenga cajas comprometidas por una OC.

> **⚠️ Supersesión (2026-08-23) — línea de OC tomada del Cierre Comercial.**
> `compras.md` §4.3 agrega `OrdenCompraLinea.notaVentaDetalleId` (FK
> opcional): al armar una OC contra un Cierre, el usuario puede tomar
> (completa o parcial, en cajas) una línea del Cierre en vez de recapturarla
> a mano. Esto agrega, del lado de `NotaVentaDetalle`:
>
> - **`GET /api/ventas/notas-venta` (listado) gana `estadoOc`**
>   (`PENDIENTE`/`COMPLETA`) por Cierre: `COMPLETA` si la suma de `cajas`
>   comprometidas por `OrdenCompraLinea` vigentes iguala o supera la suma de
>   `cajas` de todas sus líneas; `PENDIENTE` en cualquier otro caso
>   (incluido un Cierre sin líneas todavía).
> - **Eliminar una línea** (`DELETE .../detalles/:id`) se rechaza (422) si
>   tiene cajas comprometidas por alguna `OrdenCompraLinea` vigente.
> - **Editar una línea** (`PATCH .../detalles/:id`) con cajas comprometidas
>   > 0: `especieId`/`variedadId`/`categoriaId`/`articuloId`/`tipoPalletId`/
>   `calibreIds` quedan **bloqueados** (deben llegar idénticos a lo
>   persistido, se rechaza si difieren) — esas OC ya copiaron esos valores
>   server-side y cambiarlos las desincronizaría. `cajas` sigue editable,
>   pero nunca por debajo de lo ya comprometido.

```prisma

model NotaVentaDetalleCalibre {
  id                 Int              @id @default(autoincrement())
  notaVentaDetalleId Int
  notaVentaDetalle   NotaVentaDetalle @relation(fields: [notaVentaDetalleId], references: [id], onDelete: Cascade)
  calibreId          Int
  calibre            Calibre          @relation(fields: [calibreId], references: [id])

  @@unique([notaVentaDetalleId, calibreId])
}
```

### 4.2 Instructivo / Orden de Embarque

> **⚠️ Implementación parcial (2026-07-30).** Existe una **versión mínima** de `Embarque` en `fas-api`/`fas-web`: solo `id`, `notaVentaId`, `numeroInstructivo` (Folio) y auditoría — sin `EmbarqueContenedor`, `AsignacionContenedor`, `InstructivoHijo` ni herencia de campos (R4). Sostiene la acción "Generar Embarque" desde el Cierre Comercial y una página con las 4 pestañas del workflow (Solicitud de Espacio, Seleccionar Pallets, Generar Instructivos, Despachar) **sin contenido ni lógica de negocio todavía**. El modelo completo de abajo sigue siendo el contrato autoritativo a implementar cuando se desarrolle cada pestaña. R3 (bloquear borrado de NV con Embarque asociado) ya está implementado.
>
> **Supersesión (2026-08-13, R10).** "Generar Embarque" deja de pedir el número de instructivo manualmente — se calcula automáticamente (`{prefijo del Tipo de Embarque}{folio de la NV}`, prefijo configurado en Configuración → Prefijos). **Pendiente/diferido:** una NV puede generar más de un Embarque (R7); con este esquema, el segundo Embarque de la misma NV colisiona con el número del primero (mismo folio, mismo tipo) y se rechaza con error — la desambiguación queda como decisión de negocio por resolver (no implementada).

```prisma
model Embarque {
  id                Int       @id @default(autoincrement())
  notaVentaId       Int
  notaVenta         NotaVenta @relation(fields: [notaVentaId], references: [id])

  // Q1 RESUELTA: `Folio` = Número de Instructivo (mismo dato). Campo único.
  // Identidad del instructivo PADRE; la UI lo etiqueta "Folio".
  // Supersesión (2026-08-13, R10): pasa de manual a AUTOMÁTICO — se calcula
  // al generar el Embarque como {prefijo del Tipo de Embarque}{folio de la
  // NV}, usando el prefijo configurado en Configuración → Prefijos (uno por
  // Tipo de Embarque). Ej. "MAR0042".
  numeroInstructivo String    @unique            // calculado, no se ingresa manualmente — anclaje de negocio (campo UI "Folio")

  fechaIngreso      DateTime

  // --- Reserva (respuesta del Gestor Logístico) ---
  reservaId         Int?
  reserva           SolicitudReserva? @relation(fields: [reservaId], references: [id])

  // --- Partes / entidades (heredados de NV donde apliquen, ver §5 R4) ---
  clienteId         Int
  compradorId       Int?
  notifyId          Int?
  navieraId         Int?
  embarcadorId      Int?
  agenteAduanaId    Int?
  facturarAId       Int?

  // --- Ruta / destino ---
  tipoEmbarqueId    Int
  origenId          Int?
  puertoEmbarqueId  Int?
  mercadoId         Int
  paisDestinoId     Int
  puertoDestinoId   Int?
  rutaId            Int?
  destinoFinalId    Int?
  direccionId       Int?
  direccionDetalle  String?
  tipoFleteId       Int?

  // --- Documentos / textos ---
  nave              String?
  booking           String?
  dus               String?
  tipoBLId          Int?
  awlBl             String?

  // --- Hitos logísticos ---
  stackingDesde     DateTime?
  stackingHasta     DateTime?
  corteDocumental   DateTime?
  lateArrival       DateTime?
  fechaZarpe        DateTime?
  eta               DateTime?
  rta               DateTime?

  observaciones     String?
  observacionesPlanta String?

  contenedores      EmbarqueContenedor[]
  instructivosHijos InstructivoHijo[]             // ≥1, uno por punto de retiro (R11)

  creadoPorId       String
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt
  deletedAt         DateTime?

  @@index([notaVentaId])
  @@index([numeroInstructivo])
}

model EmbarqueContenedor {
  id              Int       @id @default(autoincrement())
  embarqueId      Int
  embarque        Embarque  @relation(fields: [embarqueId], references: [id], onDelete: Cascade)

  bodegaId        Int?
  transportistaId Int?
  tipoContenedorId Int?
  numeroContenedor String?
  sello           String?
  tipoTratamientoId Int?
  temperatura     String?
  ventilacion     String?
  cbm             Decimal?  @db.Decimal(10, 3)
  tipoAtmosferaId Int?
  co2             String?
  o2              String?
  fechaEnPlanta   DateTime?

  tipoInspeccionId Int?
  fumigacionOrigen  Boolean @default(false)
  fumigacionDestino Boolean @default(false)
  aprobadoOrigen    Boolean @default(false)
  aprobadoUsda      Boolean @default(false)

  asignaciones    AsignacionContenedor[]

  @@index([embarqueId])
}

model AsignacionContenedor {
  id             Int       @id @default(autoincrement())
  contenedorId   Int
  contenedor     EmbarqueContenedor @relation(fields: [contenedorId], references: [id], onDelete: Cascade)

  articuloId     Int
  variedadId     Int
  calibreId      Int
  tipoPalletId   Int?

  cantidadPallets Int
  cajasPorPallet  Int
  cajas           Int
  valor           Decimal   @db.Decimal(14, 4)   // heredado del precio de NV (R5)

  @@index([contenedorId])
}

model InstructivoHijo {
  id             Int       @id @default(autoincrement())
  embarqueId     Int
  embarque       Embarque  @relation(fields: [embarqueId], references: [id], onDelete: Cascade)

  codigo         String    @unique              // autogenerado "{numeroInstructivo}-{n}", ej. "001A-1"
  secuencia      Int                             // n correlativo dentro del embarque (1, 2, 3…)
  puntoRetiroId  Int                             // planta / punto de retiro (Entidad tipo PLANTA)

  // Retiro por planta — varía entre plantas. Fuente: AGL (solo lectura; ver §2 y compras.md).
  fechaRetiro    DateTime?
  horaRetiro     String?

  observaciones  String?

  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  @@unique([embarqueId, secuencia])
  @@index([embarqueId])
  @@index([puntoRetiroId])
}
```

### 4.3 Solicitud de Reserva (implementado 2026-09-05 — supersede el borrador anterior)

> **Supersesión:** el borrador original de esta sección (modelo `SolicitudReserva` con `gestorLogId` genérico hacia una `Entidad` tipo `GESTOR_LOGISTICO`, pensado para admitir cualquier gestor logístico) nunca se implementó. Lo que se construyó es más simple y concreto: una integración directa con **AGL360**, un sistema propio (no una `Entidad` del mantenedor) que Agrosan está desarrollando en paralelo. Si en el futuro aparece un segundo proveedor de este tipo de servicio, se generaliza entonces — no se modeló por adelantado (YAGNI). Q4 (§10) queda resuelta por la mecánica de abajo, aunque el formato exacto de los campos de AGL360 pueda seguir ajustándose una vez ese sistema exista de verdad.

Generar el Embarque (botón "Solicitar Reserva" en el listado de Cierres) intenta, en el mismo paso, reservar espacio con AGL360:

- **Éxito:** se crean el `Embarque` y su `SolicitudReserva` juntos, `Embarque.estadoReserva = SOLICITADA`.
- **Falla la integración** (AGL360 no responde, error de red, etc.): no se crea nada todavía — el usuario decide si generar el Embarque igual, sin reserva (`estadoReserva = PENDIENTE`, sin fila `SolicitudReserva`) o cancelar e intentar más tarde.
- Desde un Embarque `PENDIENTE`, la pestaña "Solicitud de Reserva" del detalle permite reintentar manualmente (mismo mecanismo, ahora sobre el Embarque ya existente).
- La confirmación llega de vuelta por **webhook** (AGL360 → FAS, `POST /embarques/webhooks/agl360-confirmacion`, contrato real en `Docs/webhook-fas.md` — sin sesión de usuario, autenticado por **firma HMAC-SHA256** del header `X-AGL360-Signature` contra el body crudo, con el secreto compartido `AGL360_WEBHOOK_SECRET`): `Embarque.estadoReserva` pasa a `CONFIRMADA`.
- Adapter mockeable (mismo patrón documentado para DTE en `CLAUDE.md`): `AGL_PROVIDER=mock|agl360` — en `mock` (default), la llamada saliente siempre "tiene éxito" sin contactar nada externo (`AGL_MOCK_FALLA=true` fuerza el camino de falla para probar el flujo "sin reserva").

> **Actualización (2026-09-07) — contrato real del webhook.** El borrador original de esta sección asumía que la confirmación traería consigo el detalle completo del booking (naviera, nave, contenedor, fechas) y que el body incluiría `empresaId` explícito. El contrato real que AGL360 terminó exponiendo (`Docs/webhook-fas.md`) es más angosto: el único evento hoy es `orden.creada`, que solo informa `{evento, idOrdenServicio, idSolicitudServicio, referencia_externa, estadoOrden: "pendiente"}` — **sin** `empresaId` (se deriva parseando `referencia_externa`, que FAS genera con el formato determinístico `AGL-{empresaId}-{notaVentaId}`) y **sin** ningún dato de booking (ese detalle lo completa el staff de AGL360 después; no existe todavía un endpoint de consulta para leerlo — ver nota en `webhook-fas.md`). Los campos de booking del modelo de abajo quedan declarados para cuando ese endpoint exista, pero esta versión del webhook nunca los puebla.

> **Segunda actualización (2026-09-07) — se reactiva el Gestor Logístico genérico, con fallback manual.** La supersesión de arriba decía que `GESTOR_LOGISTICO` "nunca se implementó" y que se generalizaría recién si aparecía un segundo proveedor. Ese segundo caso apareció: Agrosan puede operar un Embarque con **otra empresa de logística** que no expone ninguna API — ahí FAS solo debe guardar el registro y dejar que el usuario tipee los datos de la reserva a mano. Se reactiva `GESTOR_LOGISTICO` como tipo de `Entidad` (`entidades.md`), y `Embarque` pasa a elegir un `gestorLogisticoId` en vez de asumir AGL360 siempre:
>
> - **Automático:** si el gestor elegido tiene una `Integracion` activa vinculada (`Integracion.gestorLogisticoId`) — hoy solo el código `AGL360` tiene adapter real (`agl360.adapter.ts`) — se intenta la reserva exactamente igual que antes (éxito → `SOLICITADA` → webhook → `CONFIRMADA`; falla → `PENDIENTE`, con la opción de **Reintentar** o **Dejar Manual**).
> - **Manual:** si el gestor no tiene integración vinculada, el Embarque nace directo con `reservaManual = true`, sin intentar nada ni mostrar el diálogo de fallo. Desde `PENDIENTE` (con o sin intento automático fallido de por medio), "Dejar Manual" (`POST /embarques/:id/reserva-manual`) marca `reservaManual = true`; con eso activo, `PATCH /embarques/:id/datos-reserva` guarda los datos de booking **directo en el `Embarque`** (no en `SolicitudReserva` — decisión de diseño, Christian: evita esperar el `Embarque` extendido completo de §4.2 solo para este subconjunto de campos) y pone `estadoReserva = CONFIRMADA` de inmediato, sin paso intermedio. Los datos quedan editables después (no se bloquean tras la primera confirmación).
> - Webhook de un segundo proveedor con API propia: diferido — no hay ningún proveedor concreto todavía más allá de AGL360 (mismo criterio YAGNI que motivó la supersesión original).
> - **(2026-09-07, IMP-QA-R1-016, decisión de negocio Christian, arbitrado AMBIGUO en QA ronda 2):** si la Integración del gestor se desactiva/desvincula/reasigna justo mientras un Reintento automático ya está en curso (llamada HTTP saliente en progreso), el intento en curso **se deja terminar** — el cambio de configuración solo afecta intentos **futuros** (el siguiente "Reintentar" ya resuelve el estado nuevo y cae a manual si corresponde). No se agrega ningún lock sobre la fila `Integracion` durante la llamada externa — la ventana de carrera es de milisegundos y no vale el costo de mantener esa fila bloqueada durante un `fetch` a un sistema externo.

```prisma
enum EstadoReservaEmbarque {
  PENDIENTE   // sin SolicitudReserva ni datos manuales — nunca se intentó, la integración falló, o el gestor no tiene integración y aún no se tipeó nada
  SOLICITADA  // SolicitudReserva enviada (solo camino automático), esperando confirmación
  CONFIRMADA  // confirmada por webhook (automático) o por el usuario al guardar los datos manuales
}

// Campos del Gestor Logístico + reserva manual, agregados directo al
// Embarque (2026-09-07, generaliza el hardcode a AGL360 — ver actualización
// de arriba). Sufijo "Manual" para no colisionar con los campos homólogos
// de SolicitudReserva.numeroBooking/naviera/nave/numeroContenedor/
// fechaZarpe/fechaRetiroPlanta.
//   gestorLogisticoId       Int?      // FK -> Entidad tipo GESTOR_LOGISTICO
//   reservaManual           Boolean   @default(false)
//   numeroBookingManual     String?
//   navieraManual           String?
//   naveManual              String?
//   numeroContenedorManual  String?
//   fechaZarpeManual        DateTime?
//   fechaRetiroPlantaManual DateTime?

model SolicitudReserva {
  id         Int      @id @default(autoincrement())
  empresaId  Int
  embarqueId Int      // a lo más una SolicitudReserva por Embarque (@@unique)

  referenciaFas  String   // lo que enviamos a AGL360 como referencia_externa; nos lo devuelve el webhook para matchear
  payloadEnviado Json     // snapshot de lo enviado (Docs/api-solicitudes.md)

  // Poblados por el webhook al confirmar (evento "orden.creada").
  idOrdenServicioAgl     Int?     // idempotencia: reintento de la MISMA notificación no debe duplicar efectos
  idSolicitudServicioAgl Int?
  estadoOrdenAgl         String?  // "pendiente" siempre, hoy — el único valor que este evento manda

  // Detalle de booking — NO poblados por este webhook (ver nota arriba);
  // quedan para cuando exista un endpoint de consulta.
  numeroBooking     String?
  naviera           String?
  nave              String?
  numeroContenedor  String?
  fechaZarpe        DateTime?
  fechaRetiroPlanta DateTime?
  payloadRespuesta  Json?    // el body crudo del webhook, íntegro

  enviadoEn    DateTime  @default(now())
  enviadoPor   String
  confirmadoEn DateTime?

  @@unique([empresaId, embarqueId])
  @@unique([empresaId, referenciaFas])
}
```

**Payload enviado a AGL360**: ver `Docs/api-solicitudes.md` (contrato completo) — implementado en `intentarReservaAgl()` (`embarques.service.ts`), que resuelve los IDs internos de AGL360 (`idCliente`, `idTipoEmbarque`, `idConsignee`, `idPod`, `idProducto`) vía el mantenedor de Integraciones (`Docs/integraciones.md`), nunca hardcodeados. `idProducto` solo se manda si todas las líneas del Cierre comparten una única especie (AGL360 acepta un único producto por solicitud).

`referencia_externa` (`= referenciaFas`) es lo único que el webhook de confirmación usa para resolver el tenant — no hay ningún campo `empresaId` en el payload real de AGL360 (ver actualización arriba).

**Contrato de idempotencia (decisión de negocio, 2026-09-06, IMP-QA-R1-012 QA ronda 2 + arbitraje).** `referenciaFas` es **determinista** (`AGL-{empresaId}-{notaVentaId}`), no un identificador aleatorio por intento — a propósito: si una llamada anterior queda en estado incierto para FAS (timeout, o AGL360 acepta pero el guardado local falla justo después), un reintento para el mismo Cierre manda la **misma** referencia. **AGL360 debe deduplicar por `referenciaFas`**: si ya tiene una reserva con esa referencia, no debe crear una segunda — puede simplemente responder como si la acabara de recibir (o confirmar de nuevo si ya la había procesado). Esto es lo que permite reintentar sin arriesgar una reserva duplicada del lado de AGL360.

Riesgo residual aceptado (deuda documentada, no resuelta con outbox/2PC — desproporcionado mientras AGL360 no tenga un ambiente real para probarlo): si AGL360 acepta la solicitud pero el `INSERT` local de `SolicitudReserva` falla justo después (ej. la BD se cae en ese instante exacto), queda una reserva "huérfana" del lado de AGL360 sin registro en FAS hasta que alguien reintente manualmente (la reintentabilidad por `referenciaFas` determinista mitiga esto, pero no lo elimina si nadie reintenta).

**Idempotencia del lado FAS (webhook entrante, implementado 2026-09-07).** `webhook-fas.md` exige que reintentos de la misma notificación (mismo `idOrdenServicio`, hasta 5 reintentos con esperas crecientes) no dupliquen efectos. `confirmarSolicitudDesdeWebhook` (`embarques.service.ts`) lo cumple así: si `SolicitudReserva.confirmadoEn` ya está seteado y el `idOrdenServicio` entrante coincide con el guardado (`idOrdenServicioAgl`), responde `204` sin volver a escribir nada (no-op). Si en cambio llega un `idOrdenServicio` **distinto** para una Solicitud ya confirmada — algo que el flujo de negocio actual no debería producir (1 Cierre = a lo más 1 Orden) —, se trata como anomalía y responde `409` en vez de sobreescribir silenciosamente.

---

## 5. Reglas de negocio / invariantes

- **R1 — Folio NV.** Correlativo autonumérico por el sistema.
- **R2 — Sin estados.** Ni Nota de Venta ni Embarque manejan máquina de estados; se rigen por existencia de asociaciones (R3).
- **R3 — Borrado / edición NV.** La Nota de Venta solo puede **borrarse si no tiene Instructivo asociado**. Una vez asociada, solo se editan campos **que no se hereden** al Instructivo.
- **R4 — Herencia NV → Embarque.** Todo campo repetido entre encabezados se **hereda y queda bloqueado** al asociar (Cliente, Tipo Embarque, Mercado, País Destino, Comprador, Notify, Dirección/Detalle, Tipo Flete, Cláusula, Moneda…). No hay lista especial: si se repite, se hereda.
- **R5 — Precio.** El `valor` de `AsignacionContenedor` se **hereda** del `precio` de la línea de Nota de Venta. El precio **definitivo** es el de la Proforma (Cobranza): se sugiere desde acá pero es **editable** en esa instancia.
- **R6 — Embarque = Contenedor (1:1).** Un Embarque representa un contenedor físico. Se modela `EmbarqueContenedor` como tabla separada (1:N estructural) para dejar la puerta abierta, aunque hoy se fuerce a 1. El `numeroInstructivo` (campo `Folio`) es la identidad del **instructivo padre** — el padre **no** es una tabla aparte, es el Embarque mismo. El padre puede tener **hijos** por punto de retiro (R11).
- **R7 — Nota de Venta → Embarque (1:N).** Una NV puede generar varios Instructivos (un contenedor = un instructivo; venta de N contenedores = N instructivos). El caso inverso (varias NV consolidando un Instructivo) queda **por resolver** (§10 Q2).
- **R8 — Validación fruta Embarque ⊆ fruta NV.** La fruta asignada al contenedor se elige **filtrada** por lo comprometido en la Nota de Venta: no se puede asignar especie/variedad/artículo/calibre/categoría fuera del detalle de la NV. *(Confirmar si además topea cantidades — §10 Q3.)*
- **R9 — Stock (etapa posterior).** Tras crear el Instructivo, se asocia el stock; el stock **debe coincidir** con lo determinado en las características del Instructivo. Mecánica en Operaciones/Stock.

> **Implementado (2026-09-02).** `Pallet.embarqueId` (compras.md §4.5/§4.7) + pestaña "Seleccionar Pallets" del Embarque: reserva/desvincula pallets uno a uno o en bloque, validando R8 (solo catálogo — especie/variedad/categoría/artículo/calibre — **sin** tope de cantidad, decisión de negocio, Christian; §10 Q3 queda resuelta así, no pendiente). `Embarque.despachadoEn` es el único gatillo de bloqueo hoy: una vez seteado, ya no se puede desvincular un pallet (agregar sigue permitido — decisión de negocio, Christian).

> **Implementado (2026-09-22) — cierra EP-QA-003.** El despacho SÍ exige reconciliación contra Packing List (compras.md §9.3): la pestaña "Despachar" exige subir el Excel (Template de Carga tipo `PACKING_LIST`) y reconciliarlo en estado `OK` antes de habilitar "Confirmar Despacho" — ver `embarques.packing-list.motor.ts`/`EmbarquePackingList` en `compras.md` §9.3 para el detalle del motor y el modelo.
>
> **Anular Despacho (2026-09-22, decisión de negocio Christian).** `PATCH /embarques/:id/anular-despacho` — soft delete de la confirmación: `despachadoEn`/`despachadoPor` quedan como registro histórico de la última confirmación (no se limpian), se marca `despachoAnuladoEn`/`despachoAnuladoPor`. "Efectivamente despachado" = `despachadoEn != null && despachoAnuladoEn == null` (todos los gatillos que antes leían `despachadoEn` a secas — bloqueo de desvincular pallet, bloqueo de subir Packing List, `confirmarDespacho` — pasan a leer esta condición compuesta). Los pallets **no** se desvinculan al anular (decisión de negocio explícita: "no desmarcarlos, dejarlos seleccionados") — para devolverlos a Stock hay que desvincularlos a mano desde "Seleccionar Pallets", ahora posible de nuevo. Bloqueado si el Embarque tiene Reclamos activos (`eliminadoEn: null`) — incompatible con "esta fruta en realidad no salió". Un `confirmarDespacho` posterior pisa la confirmación anterior y limpia la anulación — no se conserva historial de ciclos completos del despacho, solo el vigente.
>
> **`InstructivoHijo` y `EmbarquePackingList` pasan a soft delete (2026-09-22, decisión de negocio Christian).** Ambos ganan `eliminadoEn`/`eliminadoPor` — al anular el despacho, o al sincronizar "Generar Instructivos" (Planta que dejó de aportar pallets) o al subir un Packing List nuevo, la fila anterior se soft-elimina en vez de borrarse de verdad, para conservar el historial de qué instructivo/reconciliación tuvo cada despacho (incluidos los anulados). Todas las consultas de listado/vigencia filtran `eliminadoEn: null`; `codigo` de `InstructivoHijo` sigue siendo único para siempre (nunca se reutiliza un número de secuencia). Como Prisma no soporta índices únicos parciales en el DSL, la unicidad real (`empresaId`+`embarqueId`[+`plantaId`]) es un índice único a nivel de BD solo entre filas activas (`WHERE "eliminadoEn" IS NULL`) — mismo patrón que `Recepcion.ordenCompraId` (compras.md §4.4).
>
> **Ampliación (2026-09-02, compras.md §4.8).** Desde que `Pallet.completo` existe, "Seleccionar Pallets" **solo** lista pallets con `completo = true` (`getPalletsDisponibles` filtra `completo: true` además de `embarqueId: null`); la reserva (`reservarPalletsEnEmbarque`) revalida `completo: true` server-side como defensa en profundidad. Un pallet incompleto sigue siendo stock disponible (visible en el reporte de Stock/Gestión de Pallets), simplemente no es elegible para Embarque hasta marcarse Completo.
>
> **Supersesión (2026-09-28, decisión de negocio Christian) — "calificado".** La elegibilidad para Embarque pasa de "solo `completo = true`" a **calificado = `completo = true` + Nota de Calidad + Nota de Condición** (las tres). `getPalletsDisponibles` ya NO filtra por `completo` — muestra TODOS los pallets sin reservar que calzan con el detalle de la NV; el frontend deshabilita la selección de los no calificados (se ven, no se marcan) y `reservarPalletsEnEmbarque` exige las tres condiciones server-side. Reconciliado también en `compras.md` §4.8.
- **R10 — Número de instructivo.** ~~Texto ingresado manualmente~~ **(supersedido 2026-08-13)** — se **calcula automáticamente** al generar el Embarque: `{prefijo del Tipo de Embarque}{folio de la NV}` (prefijo + dígitos configurados en Configuración → Prefijos, un prefijo por Tipo de Embarque — `mantenedores-generales.md`/`PrefijoCodigo`). Sigue siendo **único**, reutilizado en OC de Compras, identidad del instructivo **padre**. **`Folio` = Número de Instructivo** (mismo dato; Q1 resuelta). Si el Tipo de Embarque de la NV no tiene prefijo configurado, se bloquea la generación con error. Colisión entre Embarques de una misma NV (R7): sin resolver, ver nota en §4.2.
  > **Supersesión (2026-09-28, decisión de negocio Christian) — numeración correlativa.** El número deja de derivarse del **folio de la NV** y pasa a ser un **correlativo secuencial por prefijo (Tipo de Embarque)**: el Cierre 1 puede generar los embarques 1,2,3 y el Cierre 2 los 4,5. Esto **resuelve la colisión multi-embarque (R7)** que quedaba diferida y habilita generar **N embarques por Cierre, uno por contenedor** (sugerencia = techo(pallets/20)). El siguiente correlativo (máximo sufijo existente + 1) se calcula **dentro de la transacción**, bajo un advisory lock por `(empresa, prefijo)` (`LOCK_NAMESPACE_EMBARQUE_CORRELATIVO`), para que dos Cierres concurrentes del mismo prefijo no generen el mismo número. La `referenciaFas` de la Solicitud de Reserva pasa a ser **por-embarque** (`AGL-{empresa}-{numeroInstructivo}`) para no colisionar con el índice único de `SolicitudReserva`.
  > **Eliminar Embarque y reutilización del número (2026-12-03, decisión de negocio Christian).** Un Embarque generado por error se puede **eliminar** (soft delete, `DELETE /api/ventas/embarques/:id`, `VENTAS_EMBARQUES` TOTAL, acción "Eliminar Embarque" del listado) **solo si está vacío**: sin pallets, Packing List, despacho registrado, Instructivos por planta, Solicitud de Reserva enviada o reserva confirmada (`estadoReserva` ≠ PENDIENTE), Guía de Despacho, Proforma, Factura, Reclamos ni Solicitudes de Pago; si no, 422 con el detalle de lo que lo bloquea. Su número queda **libre**: el siguiente correlativo es el **menor número liberado** por un Embarque eliminado del mismo prefijo y, si no hay, máximo + 1 (incluidos eliminados). No se reutiliza el número de un eliminado con `SolicitudReserva` (su `referenciaFas` es única).
  >
  > **Contratos (2026-09-28):** `POST /embarques/multiples { notaVentaId, gestorLogisticoId, cantidad, forzarSinReserva? }` → `{ embarques, creados, aglFallo }`. `aglFallo=true` indica **éxito parcial**: se crearon `creados` de `cantidad` y la reserva automática del siguiente falló; el cliente reintenta SOLO los faltantes (`cantidad − creados`) con `forzarSinReserva=true`. `GET /embarques/estimacion-contenedores?notaVentaId=` → `{ totalPallets, contenedoresSugeridos, palletsPorContenedor }`. La ruta singular `POST /embarques` conserva su contrato: relanza la falla de integración (502) si no crea el Embarque.
  >
  > **Información base de la reserva (2026-09-28).** `Embarque` gana `fechaCompromiso DateTime?` (su **Semana ISO** se calcula en pantalla, no se persiste), `temperatura Int?` (°C), `cbm Int?`, `tipoBlId Int?` → `Parametro` tipo **`TIPO_BL`** (nuevo `TipoParametro`, valores administrables). Todos opcionales, editables desde la pestaña de reserva vía `PATCH /embarques/:id/datos-reserva-base`. Tipo de Embarque, Puerto de Destino, Especie(s) y Consignatario se **muestran** derivados de la Nota de Venta (no se capturan acá).
  > **Supersesión (2026-11-26):** el Embarque **ya no lleva Tipo de BL** — se define solo en el Cierre Comercial (`NotaVenta.tipoBlId`). En su lugar, `Embarque.tipoContenedorId Int?` → `TipoContenedor` (mantenedor global, ver `mantenedores-generales.md`), capturado en el diálogo Solicitar Reserva (por contenedor) y en la información base de la reserva. Para AGL360 viaja como `idTipoContenedor` en `POST /api/solicitudes`, traducido vía Integraciones (parámetro `IdTipoContenedor`, maestro `TIPO_CONTENEDOR`; opcional: sin mapeo se omite). El reintento de la reserva reenvía temperatura/CBM/tipo de contenedor guardados en el Embarque.
  > **Supersesión (2026-12-07) — Puerto de Destino del Embarque.** `Embarque.puertoDestinoId Int?` → `Puerto` (global, FK simple). Se **copia** desde `NotaVenta.puertoDestinoId` al generar el Embarque (migración `20261207120000_embarque_puerto_destino` rellena los existentes desde su Cierre) y se **edita** en la información base de la reserva (`PATCH /embarques/:id/datos-reserva-base`, campo `puertoDestinoId`; selector acotado a los puertos del País de Destino del Cierre). El del Embarque es el **dato oficial** para toda la documentación del Embarque: Instructivo, Packing List (Excel de formato y emisión), Proforma, Factura de Exportación DTE 110 (`CodPtoDesembarque` + validación previa), Guía de Despacho DTE 52, reintento de reserva AGL360 (`idPod`), listado de Embarques y vista `th_embarques` (`desc_puerto_destino`). El Cierre conserva su propio puerto (PDF del Cierre/Sales Order), que ya no se propaga a un Embarque existente. **País de Destino (mismo día):** `Embarque.paisDestinoId Int?` → `Pais` (global), mismo criterio — copiado del Cierre (migración `20261207130000_embarque_pais_destino` con backfill), editable junto al puerto (al cambiar el país se debe re-elegir el puerto; la API valida que el puerto pertenezca al país) y oficial para Instructivo, DTE 110 (`CodPaisRecep`/`CodPaisDestin`/Nacionalidad), Guía 52 y `th_embarques` (`nv_pais_destino`). Lectura de Países y Puertos habilitada también a `VENTAS_EMBARQUES` y `VENTAS_NV`. **Partes y condiciones comerciales (mismo día):** `Embarque.exportadorId`, `consignatarioId`, `notifyId` (Entidad), `clausulaVentaId` (ClausulaVenta), `modalidadVentaId` y `tipoFleteId` (Parametro) — FKs compuestas por empresa; copiados del Cierre al generar el Embarque (migración `20261207140000_embarque_partes_comerciales` con backfill) y editables en la tarjeta "Partes y condiciones comerciales" (`GET /embarques/:id/opciones-comerciales`, `PATCH /embarques/:id/datos-comerciales`, nivel `VENTAS_EMBARQUES`), aunque el Cierre esté cerrado o bloqueado por R4: en el Cierre pueden quedar "A la orden"/"Por definir". Mismas reglas que el Cierre (tipo de entidad; Notify/Consignatario del cliente; maestros vigentes; solo se valida lo que cambia). Son los oficiales para Instructivo, Packing List, Proforma (incl. flags Flete/Seguro de la cláusula), Factura DTE 110 (`CodModVenta`/`CodClauVenta`), Guía 52, reintento AGL360 (`idConsignee`) y `th_embarques`. **Candado:** con una Factura de Exportación timbrada (`ENVIADA_SII`/`APROBADA`) no se cambian Cláusula, Modalidad, País ni Puerto de destino del Embarque (anular primero). **No se traen:** Tipo de BL (decisión 2026-11-26, solo en el Cierre) ni Condición/Forma de Pago (la Proforma ya lleva su propia Condición de Pago).
- **R11 — Instructivos hijos por punto de retiro.** Cada Embarque genera **≥1** `InstructivoHijo`, uno por planta / punto de retiro que aporta fruta al contenedor. Código **autogenerado** `{numeroInstructivo}-{n}` (ej. `001A-1`, `001A-2`). Contiene la fecha/hora de retiro de esa planta (varían entre plantas). Con una sola planta de retiro hay un **único hijo** (`001A-1`), para mantener la nomenclatura actual. La partición se **deriva de la reserva de pallets** al embarque, agrupando por punto de retiro (mecánica en Operaciones/Stock). Fuente de las fechas de retiro: **AGL** (§2, `compras.md`).

> **Implementado (2026-09-21) — cierra EP-QA-004.** `InstructivoHijo` existe en el schema (empresaId, embarqueId, codigo, secuencia, plantaId, fechaCargaPlanta, stackingDesde, stackingHasta, observaciones, auditoría; `@@unique([empresaId, embarqueId, plantaId])` y `@@unique([empresaId, codigo])`). A diferencia del texto de R11 arriba, la generación **NO** es automática al reservar/desvincular pallets — es un **botón explícito** ("Generar Instructivos" en la pestaña del mismo nombre, decisión de negocio Christian): agrupa por `Pallet.recepcion.plantaId` entre los pallets ya reservados al Embarque, crea un hijo por Planta nueva y elimina los de Plantas que ya no tienen pallets reservados, sin tocar los campos ya editados de los que se mantienen (secuencia/código estables una vez asignados). `PATCH /embarques/:id/instructivos/:instructivoId` edita fechaCargaPlanta/observaciones por hijo (stacking se trasladó a `Embarque`, ver ampliación 2026-09-22 más abajo).
>
> **Campos nuevos en `Embarque` (2026-09-21, gap analysis contra un Instructivo de Embarque real del cliente — "AGA").** Compartidos por todo el Embarque, independientes de `reservaManual`, editables vía `PATCH /embarques/:id/datos-instructivo`: `puertoZarpeId` (FK `Puerto`), `voyageNumber`, `deposito`, `awbBl`, `cutoffDate`, `tipoBultos`, `agenteAduanaId` (Entidad tipo `AGENTE_ADUANA`), `embarcadorId` (Entidad tipo `COMPANIA_EMBARQUE`), `navieraId` (Entidad tipo `NAVIERA` — reemplaza el texto libre `navieraManual` que antes vivía en la reserva manual; mismo dato, ya no duplicado). Ninguno de estos campos es derivable del Cierre Comercial ni de Selección de Pallets (lo que sí lo era — ej. Planta — no se agregó de nuevo).
>
> **PDF (Motor de Documentos).** Tipo `instructivo-embarque` en `documentos.registry.ts`, sin control de copia (mismo criterio que Instructivo de Embalaje): un documento **por `InstructivoHijo`** (no por Embarque completo), con el detalle de carga (pallet/especie/variedad/categoría/calibre/artículo/productor/cajas) filtrado a los pallets de esa Planta. Formato alineado al resto de los reportes del motor (`GrupoCampos`/`TablaLineas`/`ui/print-css.ts`), no al layout de grilla del documento original del cliente.
>
> **Migración `navieraManual` → `navieraId` sin backfill — decisión de negocio (Christian, 2026-09-21, QA ronda 2, FAS-IE-QA-001).** La migración `20260921160000_instructivo_embarque` elimina la columna `navieraManual` (texto libre) sin conservar ni reconciliar su contenido contra `navieraId`. Esto es intencional: el módulo `Embarque` no tiene despliegue productivo todavía (`embarques` no tiene filas reales en ningún ambiente a la fecha) — no existe dato histórico que reconciliar. No aplica el criterio de "migración en fases" usado en otras tablas con datos reales (ver compras.md §4.10 para el caso contrario, con `pallet_lineas` sí poblada).
>
> **Ampliación (2026-09-22) — Fecha de Arribo, Stacking (N rangos), Observaciones generales, un solo bloque.** `Embarque` gana `fechaArribo` (fecha estimada/real a destino) y `observacionesInstructivo` (generales, todo el Instructivo — distintas de `InstructivoHijo.observaciones`, por Planta). El stacking se **traslada** desde `InstructivoHijo` a `Embarque` (decisión de negocio, Christian: es una propiedad del contenedor/nave, compartida por todas las plantas de retiro, no un hito propio de cada una) y pasa de un par de fechas a **N rangos** (`EmbarqueStackingRango[]` — un Embarque puede tener más de una ventana de stacking, ej. dos días distintos); el conjunto completo se reemplaza en cada guardado (delete-then-create), nunca se edita un rango individual. Migraciones sin backfill, mismo criterio que `navieraManual` arriba (sin filas reales que reconciliar). `Embarque.fechaRetiroPlantaManual` se **elimina** (decisión de negocio, Christian) — el campo "Retiro Planta" sale del formulario sin reemplazo. La pestaña "Generar Instructivos" pierde Stacking de su formulario/tabla por hijo — conserva solo `fechaCargaPlanta` y `observaciones` (por Planta). En el frontend, la pestaña "Solicitud de Reserva" deja de tener dos cards separadas ("Reserva Manual" / "Datos del Instructivo") — pasa a **un solo bloque** con los campos en pares lógicos (Booking/AWB-BL, Contenedor/Naviera, Nave/N° Viaje, Fecha Embarque/Fecha Arribo, Puerto Embarque/Depósito, Embarcador/Agente de Aduana, Tipo de Bulto/Cutoff) y **un solo botón "Guardar"** — siguen siendo dos `PATCH` distintos en el backend (`/datos-reserva` y `/datos-instructivo`), pero un único click dispara ambos. Los campos de booking (Booking/Contenedor/Nave/Fecha Embarque) se muestran editables solo en modo manual; en modo automático (AGL360 confirmado) se muestran de solo lectura con el valor de `SolicitudReserva`. La vista del detalle del Embarque se ensancha de `max-w-4xl` a `max-w-[70rem]` (+25%) para dar cabida a los campos nuevos.
- **R12 — Forma de Pago y calibres aceptados del detalle (Cierre Comercial v1, ver supersesiones §4.1).** Al elegir una `CondicionPago` ("Forma de Pago") en el encabezado, sus cuotas (`porcentaje`/`plazoDias`) se **copian** a `NotaVentaCuotaPago` en el mismo momento (snapshot inmutable, igual que `OrdenCompraCuotaPago` en `compras.md` §4.2.1) — si la plantilla `CondicionPago` se edita después, los Cierres Comerciales ya guardados **no** cambian. Cada línea de detalle exige al menos un `calibreId` (multiselect, `NotaVentaDetalleCalibre`, ver supersesión 2026-07-30): cada calibre debe existir, no estar bloqueado, y pertenecer a la especie de la línea.

> **R13 — Guía de Despacho de EXPORTACIÓN (DTE 52, 2026-10-19).** La Guía de Despacho del Embarque (motor DTE genérico, 2 pasos emitir→firmar, `origenTipo='embarque'`) soporta, además de los traslados sin venta (IndTraslado 3/4/5/6/7, receptor = la propia Empresa), el motivo **IndTraslado 8 = traslado para exportación (no constituye venta)**:
> - **Receptor = Agente de Aduana** del Embarque (`Embarque.agenteAduanaId`, Entidad `AGENTE_ADUANA`; su `identificador` = RUT, obligatorio). La **dirección de entrega** es la del agente **asociada al puerto de zarpe** (`EntidadDireccion.puertoId == Embarque.puertoZarpeId`, ver `entidades.md`) — **estricto, sin fallback**: si el agente no tiene una dirección con ese puerto, la emisión se **bloquea** con mensaje accionable.
> - **Origen** = dirección de la **planta de origen** elegida por el usuario (de los `InstructivoHijo` del Embarque; precarga editable). Va en `Emisor.DirOrigen/CmnaOrigen`.
> - **Detalle a $1 por caja, exento** (`PrcItem=1`, `IndExe=1`): no constituye venta, sin IVA.
> - **Bloque Aduana** (en `Encabezado.Transporte.Aduana`, igual que el DTE 110): `CodModVenta`/`CodClauVenta`/`CodViaTransp`/`CodPtoEmbarque`/`CodPtoDesemb`/`CodPaisRecep` + pesos/totales, derivados de los `codigoAduana` de la Nota de Venta (cláusula, tipo de embarque, país/puerto destino) y del puerto de zarpe. Antes de emitir se **validan los codigoAduana requeridos** (cláusula, vía, puerto de zarpe, país destino); si falta alguno, se bloquea (no se emite un bloque Aduana incompleto). `TotClauVenta` nominal = total de cajas (× $1).
> - **Snapshot del receptor:** el `rutReceptor` se congela en `DocumentoDte` al emitir el temporal y se **reusa** al firmar y al descargar el PDF — nunca se recalcula desde el Embarque (que sigue editable). Así el timbrado y el PDF corresponden exactamente al temporal revisado (FAS-GDE-R1-001/002).
>
> **⚠️ Supersesión 2026-10-21 (decisión de negocio Christian):**
> - **La Guía de Despacho del Embarque es SIEMPRE exportación (IndTraslado 8).** El popup fija el "Tipo de traslado" como no elegible y el backend **rechaza** cualquier otro motivo (supersede "soporta además los traslados sin venta 3/4/5/6/7" de arriba — ese flujo no se usa desde el Embarque).
> - **Origen = selección estricta** (supersede "precarga editable"): el usuario elige una **dirección de la planta de origen** desde un select de las direcciones de esa planta (de los `InstructivoHijo`). La UI envía `instructivoHijoId` + `direccionOrigenId`; el backend **valida** que la dirección pertenezca a una planta del Embarque y **deriva** `DirOrigen/CmnaOrigen` server-side (no confía en texto libre — FAS-GCD-R1-002). Si la planta no tiene dirección, o falta la del agente por puerto (destino), **no se puede emitir** (botón bloqueado + validación server-side).
> - **Chofer chileno (flag, default Sí):** `Embarque.guiaChoferChileno`. El **RUT del chofer solo se exige/valida si el chofer es chileno**; para chofer extranjero el RUT queda opcional.
> - **PDF tributario:** `GET .../embarques/:id/guia-despacho/pdf` devuelve el **PDF timbrado del SII** cuando la Guía está `GENERADO` (con folio), y el PDF del temporal mientras esté en borrador (ver `cobranza.md` §0.g para el patrón compartido).

---

## 6. Contratos API (Fastify, prefijo `/api/ventas`)

| Método | Ruta | Notas |
|---|---|---|
| GET/POST/PATCH/DELETE | `/notas-venta[/:id]` | DELETE solo sin embarque asociado (R3). PATCH bloquea campos heredados si hay embarque. |
| POST | `/notas-venta/:id/detalles` | Línea de fruta (multiselect de calibres, ver R12). |
| GET/POST/PATCH/DELETE | `/embarques[/:id]` | Hereda campos de NV (R4). |
| POST | `/embarques/:id/contenedores` | Encabezado de contenedor. |
| POST | `/embarques/:id/contenedores/:cid/asignaciones` | Asignación de fruta, validada contra NV (R8), valor heredado (R5). |
| GET | `/embarques/:id/instructivos` | Hijos por punto de retiro ya generados (R11 — **implementado** 2026-09-21). |
| POST | `/embarques/:id/instructivos/generar` | Botón explícito: deriva/sincroniza los hijos desde los pallets reservados, agrupando por Planta. |
| PATCH | `/embarques/:id/instructivos/:instructivoId` | Edita fechaCargaPlanta/observaciones de un hijo (stacking vive en `Embarque`, ver §4.2). |
| PATCH | `/embarques/:id/datos-instructivo` | Campos compartidos del Instructivo (puerto de zarpe, voyage, depósito, AWB/BL, cutoff, tipo de bultos, agente de aduana, embarcador, naviera, fecha de arribo, N rangos de stacking, observaciones generales). |
| POST | `/embarques/:id/solicitud-reserva` | Reintento manual de Solicitud de Reserva con la integración automática del Gestor Logístico sobre un Embarque `PENDIENTE` (§4.3). |
| POST | `/embarques/:id/reserva-manual` | "Dejar Manual" — marca el Embarque `reservaManual=true` (§4.3). |
| PATCH | `/embarques/:id/datos-reserva` | Guarda los datos de booking tipeados a mano (requiere `reservaManual=true`) → `estadoReserva=CONFIRMADA` (§4.3). |
| POST | `/embarques/webhooks/agl360-confirmacion` | Webhook AGL360 → FAS, confirma una Solicitud de Reserva (§4.3, contrato real `Docs/webhook-fas.md`). Sin sesión de usuario — firma HMAC-SHA256 compartida. |

`TODO`: definir validaciones de payload y respuestas de error (patrón 422 como en Reclamos).

---

## 7. UI / Pantallas

Basadas en el sistema legado (screenshots):

1. **Nota de Venta** — encabezado (Folio, Fecha, Cliente, **Exportador**, Tipo Embarque, Mercado, País Destino, Dirección/Detalle, Puerto Destino, Comprador, Notify, Modalidad Venta, Cláusula Venta, Tipo Flete, Forma de Pago —`CondicionPago`, cuotas se muestran como preview snapshot al guardar—, Moneda, Consignatario, Observaciones) → **Continuar**.
   > **Exportador (2026-10-21):** `NotaVenta.exportadorId` (Entidad tipo **EXPORTADORA**, opcional). El form lo **precarga por defecto** con la EXPORTADORA cuyo RUT coincide con la empresa activa (Agrosan) vía `GET /ventas/notas-venta/exportador-predeterminado` — **editable**, y "Sin exportador" (`null` explícito) se respeta. El default server-side (`crearNotaVenta`) solo aplica cuando el campo viene **ausente** (consumidores de API), no cuando llega `null`.
   > **Supersesión 2026-11-05 — Calidad/Condición "hasta":** los pares de abajo quedan **reemplazados en el Cierre Comercial** (Instructivo de Embalaje y Solicitud de Inspección **mantienen** los pares). `NotaVenta.notaCalidadHastaId` / `notaCondicionHastaId` (null = sin restricción): un pallet califica si `notaCalidad.orden <= hasta.orden` **y** `notaCondicion.orden <= hasta.orden` (`NotaCalidad.orden` / `NotaCondicion.orden`, menor = mejor; ej. Calidad B admite A y B, Condición 3 admite 1, 2 y 3). Se aplica en `getPalletsDisponibles` y se re-chequea en el claim atómico `reservarPalletsEnEmbarque`. Migración `20261105180000`: los pares existentes se convierten en el "hasta" de mayor orden de cada dimensión y se elimina `NotaVentaCalidadPermitida`. Mismo criterio de no-retroactividad sobre pallets ya reservados.
   >
   > **Regla 2026-11-09 — Edición solo del creador:** mientras el Cierre está abierto, **solo su creador** (`NotaVenta.creadoPor`) puede editar encabezado y líneas, eliminarlo o cerrarlo; además de `VENTAS_NV` TOTAL. Excepción: usuarios con el permiso **de usuario** (no de perfil) `Usuario.puedeEditarCierresAjenos` (migración `20261109200000_usuario_editar_cierres_ajenos`, se marca en Configuración → Usuarios). Se impone en el service (`requireEditorCierre`, 403 con el nombre del creador). Ver, PDF, duplicar (el que duplica pasa a ser el creador) y reabrir (`VENTAS_REABRIR_CIERRE`) no se restringen. `GET /notas-venta/:id` y el listado devuelven `creadoPorNombre` y `puedeEditar` (para el usuario actual); la UI deja el Cierre en solo lectura y el listado muestra "Creado por".
   > **Supersesión 2026-11-09 — Calidad/Condición "hasta" por LÍNEA:** `notaCalidadHastaId` / `notaCondicionHastaId` pasan de `NotaVenta` a `NotaVentaDetalle` (FK simple; el service valida que la nota sea vigente y de la empresa activa al agregar/editar/duplicar; al editar solo se re-valida la nota que cambia). Migración `20261109180000_cierre_calidad_por_linea`: cada línea existente copia el valor de su encabezado y luego se eliminan las columnas del encabezado. **Regla de Embarque:** un pallet se ofrece / se reserva si calza por catálogo con una línea del Cierre **y** cumple la Calidad/Condición "hasta" de **esa misma línea** (`embarques.comparacion.ts#palletCalzaConDetalleNV` con `notas`); la reserva (`reservarPalletsEnEmbarque`) relee los pallets dentro de la transacción y condiciona cada claim a que sus notas sigan siendo las leídas. La sugerencia de precio de la Proforma prefiere la línea que admite las notas del pallet. PDF: plantilla **v4** (columna "Calidad / Condición hasta" en el detalle; v1–v3 congeladas reciben el valor común a todas las líneas). **Formulario reordenado** (encabezado en 8 filas de 3 columnas; la Temporada ya no se muestra — al crear se usa la activa del selector general, al editar se conserva). **Detalle de Dirección** deja de usarse (no se muestra en el form, ni en el PDF, ni se envía como `direccionRetiro` a AGL360); la columna `direccionDetalle` se conserva en BD.

   > **Otros cambios del batch 2026-11-05 (Cierre Comercial):** (a) **Duplicar** `POST /notas-venta/:id/duplicar` (VENTAS_NV TOTAL): Cierre nuevo abierto, fecha hoy, folio nuevo, mismo encabezado + líneas (calibres y `calibreModo`), cuotas re-snapshoteadas desde la `CondicionPago` vigente, responsable = quien duplica; no copia Embarques/OC. (b) **Responsable de venta** `NotaVenta.responsableVentaId` (FK Usuario): default el digitador; válido si `esResponsableVenta` o es el propio usuario; mantener el valor guardado no se re-valida. Listado `GET /notas-venta/responsables-venta` (VENTAS_NV LECTURA). (c) **Mercado derivado**: el form elige País (con buscador) y deriva el Mercado de `MercadoPais` (1 → automático, varios → elegir). (d) **Defaults del Cliente**: `EntidadContacto.categorias` (COMPRADOR/NOTIFY/CONSIGNATARIO) + `categoriasPorDefecto` + `entidadVinculadaId` (Notify/Consignatario apuntan a la Entidad real); al elegir Cliente el form propone Comprador/Notify/Consignatario por defecto. Notify exige `TipoEntidad NOTIFY` al fijarse o cambiarse. Un solo contacto por defecto por (entidad, categoría): índices únicos parciales `entidad_contactos_default_*_key` (contactos vigentes); una colisión concurrente responde 409. **Decisión de arquitectura (CCN26-R1-002, aceptada 2026-11-05):** `EntidadContacto.entidadVinculadaId` es FK **simple** a `Entidad(id)`, no compuesta por empresa — `EntidadContacto` no tiene `empresaId` (hereda el tenant de su Entidad dueña) y agregarlo excede el batch; el aislamiento multiempresa del vínculo lo garantiza el service (`findEntidadVinculable`, tenant-scoped) en todo alta/edición vía API. **Cobertura de tests (CCN26-R1-004):** postergada a la etapa de tests de Codex (duplicar, "hasta", responsable, reserva fuera de rango). (e) "Sin definir" disponible en Dirección, Puerto, Categoría, Notify, Consignatario, Exportador y Cliente (vuelve a `CLIENTE-SD`). (f) `NotaVentaDetalle.calibreModo` (ESPECIFICOS/RANGO), solo presentación PDF. (g) **PDF**: artículo con descripción comercial (`Articulo.descripcionComercial`, fallback `descripcion`), calibres "Desde X hasta Y" en modo RANGO, sin kilos totales ni Kg Bruto Envase, sin cuotas, responsable de venta en cabecera y su firma PNG (`UsuarioFirma`) sobre la línea; etiqueta de la línea y exportador del Cierre (antes empresa).

   > **Revisión 2026-11-05 (tarde) — Notify/Consignatario como entidades del cliente (supersede el punto (d) de arriba):** el contacto conserva solo el flag **`EntidadContacto.esComprador`** (el Cierre preselecciona el primer comprador). Notify y Consignatario son **entidades del sistema** asociadas al Cliente Extranjero en `EntidadRelacionCliente` (`clienteId`, `entidadId`, `rol` NOTIFY|CONSIGNATARIO, `orden`), editadas en la ficha de la entidad (`notifyIds`/`consignatarioIds` en POST/PATCH `/config/entidades`, reemplazo completo). **El propio cliente actúa como Notify/Consignatario si tiene ese `TipoEntidad`** (no se guarda fila; va siempre primero): al marcar Cliente Extranjero se marcan NOTIFY y CONSIGNATARIO; si el usuario desmarca uno, debe agregar al menos otra entidad en ese rol (si no agrega ninguna, el service re-agrega el tipo — así la Carga Masiva siempre deja un cliente válido). Las relacionadas deben ser de la empresa activa, activas, con el tipo del rol y distintas del cliente; si la entidad deja de ser Cliente Extranjero sus relaciones se vacían; una entidad usada como Notify/Consignatario de un cliente vigente no se puede eliminar. **Cierre:** Notify y Consignatario muestran **solo** los del cliente y al elegir cliente se preselecciona el primero de cada lista; el service valida la pertenencia al cliente cuando el valor se fija o cambia, o cambia el cliente (Cierres anteriores conservan su valor; duplicar no re-valida). Migración `20261105220000_entidad_relaciones_cliente`: convierte los contactos NOTIFY/CONSIGNATARIO vinculados en relaciones (el "por defecto" primero), agrega el tipo NOTIFY/CONSIGNATARIO a los clientes extranjeros sin ninguna relación en ese rol, `esComprador` desde la categoría COMPRADOR, y elimina `categorias`/`categoriasPorDefecto`/`entidadVinculadaId`, sus índices parciales y el enum `CategoriaContacto`.
   >
   > **Calidades permitidas (2026-10-22):** `NotaVenta.calidadesPermitidas` = lista de **pares** `(NotaCalidad, NotaCondicion)` (`NotaVentaCalidadPermitida`), combinaciones específicas admitidas (ej. A1/A2/B1, sin B2). Componente reutilizable "Calidades permitidas" (2 selects + Agregar). **Enforcement:** en la **selección de pallets del Embarque** de este Cierre, `getPalletsDisponibles` filtra para que solo se puedan reservar pallets cuya combinación `(notaCalidadId, notaCondicionId)` esté en los pares del Cierre; `agregarPallets` lo revalida server-side. Si el Cierre no define pares → sin restricción. Los pares de Solicitud/Instructivo son definición documental (sin gate propio). La restricción aplica **solo al agregar** pallets: si se editan los pares de un Cierre que ya tiene pallets reservados, los existentes **no** se desvinculan retroactivamente (decisión de negocio, 2026-10-22); solo las reservas nuevas respetan el set vigente.
2. **Detalle NV** — línea (Fecha Compromiso, Especie, Variedad, Artículo tipo Embalaje —etiqueta/kg neto/kg bruto heredados del artículo—, Calibre Inicio/Fin, Categoría, Tipo Pallet, Cant. Pallets, Cajas x Pallet, Cajas, Precio por caja) + grilla → **Terminar**.
3. **Orden de Embarque** — encabezado extenso (incluye **`Folio`** = N° de instructivo, calculado automáticamente y único — R10) + botón **Seleccionar Reserva** (rellena datos logísticos desde la reserva).
4. **Detalle Orden Embarque** — botón **Contenedor** → campos del contenedor + checks de inspección/fumigación.
5. **Detalle Asignación Contenedor** (modal) — Artículo, Variedad, Calibre, Tipo Pallet, Cant. Pallets, Cajas x Pallet, Cajas, Valor + grilla con Total.

---

## 8. Mantenedores y catálogos requeridos

**Ya implementados (Cierre Comercial v1, ver supersesión §4.1):** Modalidad de Venta y Tipo Flete como `Parametro` genérico (mantenedores-generales.md) bajo sus `TipoParametro` `MODALIDAD_VENTA`/`TIPO_FLETE`. Cláusula de Venta (Incoterm) como mantenedor dedicado `ClausulaVenta` (`config/clausulas-venta`, ver supersesión 2026-09-30 en §4.1). Forma de Pago reemplazada por `CondicionPago` (`config/condiciones-pago`, compartido con Compras — no se crea un mantenedor "Saldo Pago" separado, ver R12).

**Mantenedores nuevos/confirmar (Embarque/Instructivo, aún sin implementar):** Tipo Embarque, **Vía de Embarque**, Ruta, Tipo BL, Tipo Contenedor, Tipo Tratamiento, Tipo Atmósfera, Bodega, Categoría, Tipo Pallet, Puerto (Embarque/Destino), Destino Final, Tipo Inspección.

**Entidades por rol/tipo:** Cliente, Comprador, Notify, Consignatario, Facturar a, Naviera, Embarcador, Agente Aduana, Transportista, **Gestor Logístico** (tipo nuevo, patrón `PLANTA`).

`TODO`: cotejar cuáles ya existen en `mantenedores-generales.md` / `entidades.md` y cuáles hay que crear.

---

## 9. Plan de implementación / Tests / DoD

> **Cierre Comercial v1 (R12) — cobertura de tests diferida (decisión de negocio, Christian, 2026-07-27).** Esta sección **no exige** cobertura de integración para `condicionPagoId`/snapshot de cuotas, `modalidadVentaId`/`clausulaVentaId`/`tipoFleteId` ni rango `calibreInicioId`/`calibreFinId` como condición para dar por cerrada la implementación. La falta de esos casos (`CCOM-QA-001`, ver `Docs/Hallazgos/notas-venta-instructivo-embalaje.md`) queda **aceptada como gap postergado**, no como defecto bloqueante — se retoma cuando el usuario decida agregarla.

`TODO` (completar al cerrar §10):
- Migraciones Prisma.
- Endpoints + validaciones.
- Tests: creación NV, borrado bloqueado con embarque (R3), herencia y bloqueo de campos (R4), validación fruta ⊆ NV (R8), herencia de precio (R5), generación de ≥1 `InstructivoHijo` por Embarque con código autogenerado `{folio}-{n}` (R11).
- Reconcile de `reclamos.md` (instructivo → FK Embarque).

---

## 10. Preguntas abiertas / decisiones pendientes

- **✅ Q1 (RESUELTA).** El campo **`Folio`** de la Orden de Embarque **es** el número de instructivo (ej. `MAR0042`) — `Folio` = Número de Instructivo, mismo dato/campo. Desde 2026-08-13 (R10) se **calcula automáticamente** al generar el Embarque, ya no se ingresa a mano. El número es la identidad del instructivo **padre** (el Embarque); los **hijos** por punto de retiro derivan su código automáticamente (`MAR0042-1`, `MAR0042-2`; ver R11). Referenciado por FK al `Embarque` desde Despacho, Compras, Facturas, Reclamos, Liquidaciones, Precios.
- **Q2.** ¿Puede una NV → Embarque ser también N:1 (varias NV consolidando un Instructivo)? → por resolver (R7).
- **Q3.** La validación fruta Embarque ⊆ NV (R8), ¿topea además **cantidades**, o solo restringe el catálogo (especie/variedad/artículo/calibre/categoría)?
- **✅ Q4 (RESUELTA por mecanismo, 2026-09-05).** El "gestor logístico" es AGL360, un sistema propio (no una `Entidad` genérica) — la respuesta llega por webhook a `SolicitudReserva` (§4.3): `numeroBooking`, `naviera`, `nave`, `numeroContenedor`, `fechaZarpe`, `fechaRetiroPlanta` (+ `payloadRespuesta` crudo). El formato exacto puede seguir ajustándose recién cuando AGL360 exista de verdad — la mecánica (webhook + estos campos) ya está definida y construida.
- **Q5.** Niveles de permiso por perfil/ítem de menú (§3).
- **Q6.** Programa Comercial: ¿se sistematiza o se descarta definitivamente?

---

## Revisión 2026-11-06 — Temporada en Cierre Comercial y Embarques

> Supersede la ausencia de temporada en `NotaVenta`. Plan: `QA/plan-temporada-listados-nov2026.md`.

> **Supersesión (2026-11-16) — Temporada en cabeceras.** Ver `00-entorno-general.md` §6 (E3, supersesión 2026-11-16), que manda sobre lo de esta sección: la temporada del selector superior viaja en la cabecera `X-Temporada-Id`, **no es un campo de formulario ni del body**, se fija al crear (hijos ← padre) y **no se cambia**; todos los listados filtran por la temporada activa. `Embarque` (y su Reserva, Packing List, Instructivo hijo) tiene `temporadaId` propio NOT NULL copiado del Cierre; `GET /api/ventas/embarques?temporadaId=` filtra por esa columna. Duplicar un Cierre toma la temporada del selector superior.

- `NotaVenta.temporadaId Int?` con FK compuesta `(empresaId, temporadaId) → Temporada(empresaId, id)`.
- **Alta:** la UI envía la temporada activa (editable en el form); si se omite, el service la resuelve por `fecha` (temporada de la empresa cuyo rango la contiene; si ninguna, la predeterminada). **Edición:** se valida solo si cambia (temporada de la empresa, no eliminada ni bloqueada); `null` explícito se rechaza.
- **Duplicar** copia la temporada del original.
- **Embarques** (e Instructivo de Embarque / Packing) heredan la temporada del Cierre: `GET /api/ventas/embarques?temporadaId=` filtra por `notaVenta.temporadaId`.
- `GET /api/ventas/notas-venta?temporadaId=` filtra por temporada. Los listados web envían la temporada activa y se refrescan al cambiarla.
- Migración `20261106150000_temporada_documentos`: todos los Cierres existentes (de prueba) quedan en la temporada `25-26` de su empresa (si no existe: predeterminada → NULL).

## Revisión 2026-11-06 — PDF Cierre Comercial v2 (formato corporativo "Sales Order")

> Plan: `QA/plan-cierre-pdf-v2-nov2026.md`. Supersede el PDF v1 (se conserva para reimpresiones) y la decisión del 2026-11-05 de quitar pesos bruto/totales del PDF.

- Bilingüe ES/EN (toggle de idioma en la vista previa). Misma línea gráfica que la OC v3 (`ui/corporativo/`).
- Secciones: cabecera (banda logo + especie, "Orden de Venta / Sales Order", subtítulo Venta Internacional/Nacional, N° y fecha, etiqueta Borrador/Copia), Vendedor/Exportador (contacto = responsable de venta: nombre, email, whatsapp), Comprador/Cliente (código interno, dirección del Cierre + detalle, contacto comprador), Condiciones comerciales (Incoterm, Destino, Mercado, Moneda, Calidad/Condición hasta), Condiciones de pago (Forma de pago, Condición de pago), Notify/Consignatario, Detalle (con peso bruto/caja y pesos totales), Embarque y condiciones de venta (Puerto de descarga, Destino final, Embalaje = tipos de pallet, Flete, Seguro derivado de `ClausulaVenta.requiereSeguro`, Tipo de venta) + recuadro Reclamos de la empresa, Instrucciones adicionales y firmas (**firma PNG del responsable de venta** sobre la línea del vendedor).
- Sin Nave, Naviera, Fecha estimada de zarpe, Puerto de carga ni Versión (decisión del usuario).
- `NotaVenta.formaPagoId` (FK a `FormaPago`), editable en el form, copiado al duplicar. El mantenedor Formas de Pago se puede leer con `VENTAS_NV`/`COMPRAS_OC`.
- Migración `20261106210000_cierre_pdf_v2` (forma de pago + textos de Reclamos por empresa, sembrados para `AGROSAN`).


> **Reglas de validación por empresa (2026-12-20):** las comparaciones Recepción ↔ OC/Instructivo, OC ↔ Cierre, Selección de pallets ↔ Cierre y Packing List ↔ Stock respetan los campos activos de la empresa; ver `empresas.md`, "Revisión 2026-12-20 — Reglas de validación por empresa".

> **Modo de despacho por empresa (2026-12-20):** en empresas con modo `RECEPCION` la Recepción usa el template mixto `RECEPCION_DESPACHO`, el despacho no exige Packing List y la Guía DTE 52 del Embarque está desactivada; ver `empresas.md`, "Revisión 2026-12-20 (b)".
