// Namespaces de pg_advisory_xact_lock(namespace, key) compartidos entre
// módulos. Un lock solo sirve para serializar dos flujos entre sí si AMBOS
// usan el mismo namespace numérico — por eso estos valores viven en un solo
// lugar en vez de constantes locales por archivo (que ya existen para los
// locks de generación de correlativo, que no necesitan coordinarse con nada
// más). Elegir números que no choquen con los ya definidos localmente:
// 490234 (NotaVenta correlativo), 490236 (OrdenCompra correlativo), 490237
// (Recepcion correlativo), 490238 (Recepcion proceso), 490239 (OrdenCompra
// proceso), 490240 (Documentos emitidos), 490241 (NotaVentaDetalle cajas
// comprometidas), 490242 (Movimiento proceso), 490243 (Embarque despacho),
// 490244 (OrdenCompraMaterial proceso), 490245 (OrdenCompraMaterial
// correlativo), 490246 (Embarque generar/solicitud de reserva), 490247
// (ProformaMaterial correlativo), 490248 (ProformaMaterial proceso), 490249
// (Reclamo x PalletLinea disponible), 490250 (DocumentoDte emisión). 490251
// se usó brevemente y se retiró — ver nota junto a LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION.

// Serializa el motor de validación de Recepción (recepciones.repository.ts)
// contra cualquier mutación de la Orden de Compra que esté usando para
// comparar (ordenes-compra.repository.ts: header, líneas, soft delete) —
// QA-RCV-007. Clave: ordenCompraId.
export const LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO = 490239

// Serializa la emisión idempotente de un documento (documentos.repository.ts,
// DOC-QA-003) contra sí misma — dos POST /emitir concurrentes para el mismo
// (tipo, documentoId) no deben insertar dos filas con el mismo hash de
// payload+plantilla. Clave: hashtext(tipo || ':' || documentoId), no solo
// documentoId — el namespace es compartido entre TODOS los tipos de
// documento (Orden de Compra, Instructivo, etc.), así que dos documentos de
// tipos distintos con el mismo id numérico no deben compartir lock.
export const LOCK_NAMESPACE_DOCUMENTOS_EMISION = 490240

// Serializa el chequeo "cajas disponibles" de una línea del Cierre Comercial
// (ordenes-compra.repository.ts addLinea/updateLinea) contra otra OC
// concurrente tomando cajas de la MISMA línea — sin esto, dos OC podrían
// pasar ambas el chequeo de disponible antes de que cualquiera confirme y
// juntas superar el total de la línea. Clave: notaVentaDetalleId.
export const LOCK_NAMESPACE_NOTA_VENTA_DETALLE = 490241

// Serializa el CRUD de líneas, la edición de cabecera y la confirmación de un
// Movimiento (materiales/movimientos.repository.ts) entre sí — sin esto, un
// "confirmar" concurrente con una edición de línea podría aplicar el motor de
// PMP/saldo sobre un detalle a medio escribir, o dos confirmaciones
// simultáneas del mismo movimiento podrían aplicar el efecto dos veces.
// Clave: movimientoId.
export const LOCK_NAMESPACE_MOVIMIENTO_PROCESO = 490242

// Serializa desvincular un pallet contra confirmar despacho (embarques.
// repository.ts) — EP-QA-002, QA ronda 2: un filtro de relación
// (`embarque: { despachadoEn: null }`) en el UPDATE de Pallet no bloquea la
// fila de Embarque, así que una confirmación de despacho concurrente podía
// colarse en la ventana antes de que el UPDATE del pallet commiteara. Ambas
// operaciones toman este lock por embarqueId antes de leer/escribir.
//
// Ampliado (2026-09-21, FAS-IE-QA-005, QA ronda 4) a reservarPalletsEnEmbarque
// y generarInstructivosHijos: cualquier operación que cambie el conjunto de
// pallets reservados de un Embarque, o que lea ese conjunto para derivar los
// InstructivoHijo (ventas.md R11), toma este mismo lock — sin esto, una
// reserva/desvinculación concurrente con "Generar Instructivos" podía dejar
// hijos que no reflejan los pallets realmente reservados.
export const LOCK_NAMESPACE_EMBARQUE_DESPACHO = 490243

// Serializa el CRUD de cabecera/líneas de una OrdenCompraMaterial
// (materiales/ordenes-compra.repository.ts) contra la confirmación de un
// Movimiento que la referencia (materiales/movimientos.repository.ts R22) —
// mismo rol que LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO para la OC de fruta.
// Clave: ordenCompraMaterialId.
export const LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO = 490244

// Serializa "Solicitar Reserva" (ventas.md §4.3, IMP-QA-R1-012, QA ronda 1):
// sin esto, dos intentos concurrentes para el mismo Cierre Comercial pasan
// ambos el pre-check de numeroInstructivo (ninguno creó nada todavía) y
// ambos llaman a AGL360, generando dos solicitudes externas aunque solo una
// gane la creación local después. Clave: notaVentaId (generarEmbarque) o
// embarqueId (solicitarReservaParaEmbarque, reintento manual) — mismo
// namespace, dos claves distintas según el punto de entrada, ninguna
// colisiona entre sí en la práctica (un notaVentaId y un embarqueId son
// ambos autoincrement de tablas distintas, pero aun si coincidieran
// numéricamente el efecto es solo serializar de más, nunca de menos).
//
// Nota: originalmente este namespace usaba 490245, el mismo valor que
// LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_NUMERO (constante local en
// materiales/ordenes-compra.repository.ts) — colisión no detectada porque
// esa constante vive fuera de este archivo centralizado. Corregido a 490246
// antes del primer despliegue de esta feature (ningún advisory lock persiste
// en disco, así que renumerar es seguro en cualquier momento).
export const LOCK_NAMESPACE_EMBARQUE_SOLICITUD_RESERVA = 490246

// Serializa el chequeo "cajas disponibles" de una PalletLinea (reclamos.md
// R-NEW1: la suma de cajas reclamadas contra una misma línea, ENTRE
// reclamos distintos, no puede superar `PalletLinea.cajas`) contra otro
// Reclamo concurrente tomando cajas de la MISMA línea — mismo rol que
// LOCK_NAMESPACE_NOTA_VENTA_DETALLE. Clave: palletLineaId (una toma por
// línea, en orden ascendente de id, para no arriesgar deadlock cuando un
// Reclamo marca varias líneas a la vez).
export const LOCK_NAMESPACE_RECLAMO_PALLET_LINEA = 490249

// Serializa la emisión idempotente de un DocumentoDte (facturacion/
// dte-emitidos.repository.ts) contra sí misma — mismo rol que
// LOCK_NAMESPACE_DOCUMENTOS_EMISION pero para el ciclo de vida ante el SII
// (vía LibreDTE) en vez del Motor de Documentos interno. El namespace es
// compartido entre todos los orígenes (hoy solo 'movimiento'); la clave
// combina origenTipo+origenId con hashtext(), igual criterio que ese lock.
export const LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION = 490250

// Serializa la asignación del correlativo de numeroInstructivo del Embarque
// (2026-09-28, FAS-DEV-QA-R2-006): desde que el número es un correlativo
// secuencial por prefijo (Tipo de Embarque) — ya no el folio de la NV —, dos
// generaciones concurrentes de cierres DISTINTOS que comparten prefijo podrían
// leer el mismo máximo y crear el mismo número. Este lock (clave:
// hashtext(empresaId || ':' || prefijo)) cubre cálculo del máximo + creación
// dentro de la MISMA transacción. Distinto de EMBARQUE_SOLICITUD_RESERVA (por
// notaVentaId/embarqueId): aquel serializa el llamado a AGL por Cierre; este,
// la unicidad del correlativo por prefijo entre Cierres.
export const LOCK_NAMESPACE_EMBARQUE_CORRELATIVO = 490252

// Correlativo del Reclamo (2026-10-06): lock por (empresaId:prefijo) que cubre
// el cálculo del máximo sufijo + la creación dentro de la misma transacción,
// para que dos reclamos del mismo prefijo no generen el mismo `codigo`.
export const LOCK_NAMESPACE_RECLAMO_CORRELATIVO = 490253

// Cobranza — aplicación de pagos / saldo a favor a una Factura (Ciclo 2,
// cobranza.md §5): serializa el read-modify-write del saldo de las cuotas de
// UNA factura entre dos pagos (o un pago y una aplicación de saldo a favor)
// concurrentes — sin esto, dos aplicaciones podrían leer el mismo
// saldoPendiente y sobre-aplicar (doble pago). Clave:
// hashtext(tipoFactura || ':' || facturaId); cada factura destino se toma en
// orden ascendente de (tipo, id) para no arriesgar deadlock cuando un pago
// cubre varias facturas a la vez.
export const LOCK_NAMESPACE_COBRANZA_PAGO = 490254

// Cobranza — emisión de Nota de Crédito de anulación (Ciclo 4, FAS-COB-NC-R1-001):
// serializa la creación de la NC de UNA factura entre dos "anular-con-nc"
// concurrentes. Sin esto, ambos verían "sin NC", crearían filas distintas y
// timbrarían dos folios (el lock del motor DTE es por nc.id, distinto en cada
// una). Clave: hashtext(tipoFactura || ':' || facturaId). Cubre el check+create
// dentro de la misma transacción; el índice único parcial por FK es el backstop.
export const LOCK_NAMESPACE_COBRANZA_NOTA_CREDITO = 490255

// Proforma a Productores (servicios, 2026-10-31): correlativo PVP-{AAAA}-{NNNN}.
// Lock por año que cubre el cálculo del máximo + la creación dentro de la misma
// transacción, para que dos proformas del mismo año no generen el mismo número.
// Namespace propio, no coordina con nada más.
export const LOCK_NAMESPACE_PROFORMA_PRODUCTOR_NUMERO = 490256

// Proforma a Productores — proceso (edición de cabecera/líneas, enviar a
// validación, rechazar, anular). Compartido con la creación de la Factura
// Nacional desde una Proforma PRODUCTOR (factura-nacional.repository.ts
// crearBorrador): sin esto, crear la factura y rechazar/anular la proforma no
// se serializan y la proforma podría quedar RECHAZADA/ANULADA con una factura
// activa (FAS-PP-R1-001). Clave: proformaProductorId. Mismo criterio que
// LOCK_NAMESPACE_EMBARQUE_DESPACHO para VENTA_NACIONAL (VN-QA-006).
export const LOCK_NAMESPACE_PROFORMA_PRODUCTOR_PROCESO = 490257

// Generador DTE — documentos manuales (2026-11-04): correlativo GDT-{AAAA}-{NNNN}.
// Lock por (empresaId:año) que cubre el cálculo del máximo + la creación dentro de
// la misma transacción, para que dos documentos del mismo año/empresa no generen
// el mismo código. Namespace propio, no coordina con nada más.
export const LOCK_NAMESPACE_DOCUMENTO_MANUAL_NUMERO = 490258

// Generador DTE — proceso (edición de cabecera/líneas/referencias, anular).
// Serializa el CRUD de un DocumentoManual consigo mismo. Clave: documentoManualId.
export const LOCK_NAMESPACE_DOCUMENTO_MANUAL_PROCESO = 490259

// 490251 se usó brevemente para "Generar Instructivos" y se retiró
// (2026-09-21, FAS-IE-QA-005, QA ronda 4): esa operación ahora comparte
// LOCK_NAMESPACE_EMBARQUE_DESPACHO con reservarPalletsEnEmbarque/
// desvincularPallet/confirmarDespacho — ver su comentario arriba.

// Solicitud de Pago a Productores (2026-11-10): correlativo SP-{AAAA}-{NNNN}.
// Clave: año (el conteo ya filtra por empresa vía tenancy).
export const LOCK_NAMESPACE_SOLICITUD_PAGO_NUMERO = 490260

// Solicitud de Pago — saldos por productor: crear/editar/confirmar/anular
// solicitudes de un mismo productor se serializan para que dos solicitudes
// concurrentes no pidan más que el saldo de una cuota. Clave: entidadProductorId.
export const LOCK_NAMESPACE_SOLICITUD_PAGO_PRODUCTOR = 490261

// Vínculo Instructivo de Embalaje ↔ OC / Recepción de Proceso / eliminación
// (2026-12-01, FAS-OCIE-R1-001/002): un Instructivo puede respaldar UNA OC o
// UNA Recepción de Proceso, nunca ambas, y no se elimina mientras tenga una OC
// activa. Las tres operaciones toman este lock por instructivoId (en orden
// ascendente) y revalidan bajo lock. Clave: instructivoId.
export const LOCK_NAMESPACE_INSTRUCTIVO_EMBALAJE_VINCULO = 490262

// Saldo de materiales en poder de un tercero (2026-12-01, materiales.md R27):
// la confirmación de un Movimiento que SALE de una bodega TERCEROS valida que
// la entidad tenga saldo suficiente (derivado de movimientos confirmados).
// Dos confirmaciones concurrentes para la misma entidad se serializan acá para
// que no pasen ambas el chequeo. Clave: entidadId.
export const LOCK_NAMESPACE_SALDO_TERCERO_ENTIDAD = 490263

// Cierre Comercial vía API Externa (2026-12-03, api-externa.md §4.2): dos PUT
// concurrentes con el mismo codigoExterno se serializan para que no creen dos
// Cierres. Clave: hashtext(empresaId:clienteApiId:codigoExterno).
export const LOCK_NAMESPACE_CIERRE_EXTERNO = 490264

// Correlativo de SesionCarga (carga asistida, 2026-12-08): SC-{AAAA}-{NNNN}
// por empresa y año. Clave: hashtext(empresaId || ':' || anio).
export const LOCK_NAMESPACE_SESION_CARGA_NUMERO = 490265
