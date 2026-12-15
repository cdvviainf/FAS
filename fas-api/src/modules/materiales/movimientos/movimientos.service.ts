import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { parsearLibro } from '../../../lib/carga-maestros/parsear.js'
import type { ErrorFila } from '../../../lib/carga-maestros/tipos.js'
import { REGISTRO_MOVIMIENTO_DETALLE } from '../../config/carga-maestros/registro.js'
import * as articulosRepo from '../articulos/articulos.repository.js'
import * as repo from './movimientos.repository.js'
import * as ocRepo from '../ordenes-compra/ordenes-compra.repository.js'
import { construirResumenRecepcion } from '../ordenes-compra/ordenes-compra.service.js'
import { StockInsuficienteError } from './movimientos.repository.js'
import * as dteRepo from '../../finanzas/facturacion/dte-emitidos.repository.js'
import * as dteService from '../../finanzas/facturacion/dte-emitidos.service.js'
import { mapMovimientoAGuiaDespachoTemporal } from '../../finanzas/facturacion/mappers/movimiento.mapper.js'
import type { MovimientoCabeceraConfirmadoInput, MovimientoCreateInput, MovimientoDetalleInput, MovimientoListFilters, MovimientoUpdateInput } from './movimientos.types.js'

export async function listarMovimientos(filters: MovimientoListFilters) {
  const { data, total } = await repo.listMovimientos(filters)
  const { page = 1, limit = 20 } = filters
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

export async function obtenerMovimiento(id: number) {
  const movimiento = await repo.getMovimientoById(id)
  if (!movimiento) throw new NotFoundError('Movimiento', String(id))
  return movimiento
}

function assertBorrador(movimiento: { estado: string }) {
  if (movimiento.estado !== 'BORRADOR') {
    throw new ValidationError('El movimiento ya fue confirmado y no puede editarse')
  }
}

export async function crearMovimiento(body: MovimientoCreateInput, userId: string) {
  // R14: el tipo de movimiento debe aplicar al módulo Materiales. El resto de
  // las validaciones (bodegas, entidad, precio, DTE) se difieren a confirmar
  // — la cabecera nace como borrador editable, sin datos todavía.
  const tipoMovimiento = await repo.getTipoMovimientoActivo(body.tipoMovimientoId)
  if (!tipoMovimiento) throw new ValidationError('El tipo de movimiento no existe o está inactivo')
  if (!tipoMovimiento.modulos.includes('MATERIALES')) {
    throw new ValidationError('Este tipo de movimiento no aplica al módulo Materiales (R14)')
  }
  return repo.createMovimientoBorrador(body, userId)
}

export async function actualizarMovimiento(id: number, body: MovimientoUpdateInput) {
  const movimiento = await obtenerMovimiento(id)
  assertBorrador(movimiento)

  if (body.transporteEntidadId != null) {
    const transportista = await repo.getEntidadActiva(body.transporteEntidadId)
    if (!transportista) throw new ValidationError('La empresa de transporte no existe o está inactiva')
    if (!transportista.tipos.includes('EMPRESA_TRANSPORTE')) {
      throw new ValidationError('La entidad de transporte debe tener el tipo Empresa de Transporte')
    }
  }
  if (body.entidadId != null) {
    const entidad = await repo.getEntidadActiva(body.entidadId)
    if (!entidad) throw new ValidationError('La entidad seleccionada no existe o está inactiva')
    if (movimiento.tipoMovimiento.entidadRelacionada && !entidad.tipos.includes(movimiento.tipoMovimiento.entidadRelacionada)) {
      throw new ValidationError(`La entidad seleccionada no tiene el tipo ${movimiento.tipoMovimiento.entidadRelacionada} requerido (R12)`)
    }
  }
  // Pre-check amigable (materiales.md R22) — la autoridad real vuelve a
  // revalidar esto bajo lock dentro de confirmarMovimientoTransaccional; acá
  // solo evita abrir la transacción de confirmar con un error obvio.
  if (body.ordenCompraMaterialId != null) {
    if (movimiento.tipoMovimiento.clase !== 'ENTRADA') {
      throw new ValidationError('Solo un movimiento de clase Entrada puede vincularse a una Orden de Compra de Materiales (R22)')
    }
    const oc = await repo.getOrdenCompraMaterialActiva(body.ordenCompraMaterialId)
    if (!oc) throw new ValidationError('La Orden de Compra de Materiales seleccionada no existe')
    if (oc.estado !== 'EMITIDA') {
      throw new ValidationError('Solo se puede vincular una Orden de Compra de Materiales EMITIDA (R22)')
    }
    const entidadEfectiva = body.entidadId !== undefined ? body.entidadId : movimiento.entidadId
    if (entidadEfectiva != null && entidadEfectiva !== oc.entidadProveedorId) {
      throw new ValidationError('El proveedor del movimiento no coincide con el de la Orden de Compra de Materiales (R22)')
    }
  }

  // MOV-002 (QA ronda 1): pre-check amigable — la autoridad real vuelve a
  // chequear esto en confirmarMovimiento contra lo persistido.
  const bodegaOrigenEfectiva = body.bodegaOrigenId !== undefined ? body.bodegaOrigenId : movimiento.bodegaOrigenId
  const bodegaDestinoEfectiva = body.bodegaDestinoId !== undefined ? body.bodegaDestinoId : movimiento.bodegaDestinoId
  if (
    movimiento.tipoMovimiento.clase === 'TRASLADO'
    && bodegaOrigenEfectiva != null
    && bodegaOrigenEfectiva === bodegaDestinoEfectiva
  ) {
    throw new ValidationError('Un movimiento de Traslado no puede tener la misma bodega de origen y destino (R11)')
  }

  try {
    return await repo.updateMovimientoHeader(id, body)
  } catch (e) {
    throw traducirColisionOrdenCompraMaterial(e)
  }
}

// Recepciones parciales (2026-12-01, R22): una OC admite varios Movimientos
// CONFIRMADOS, pero solo UN borrador activo a la vez — índice parcial
// `movimientos_ordenCompraMaterialId_borrador_key` (WHERE eliminadoEn IS NULL
// AND estado = 'BORRADOR'), última defensa ante dos vinculaciones simultáneas.
function traducirColisionOrdenCompraMaterial(e: unknown): unknown {
  if (e && typeof e === 'object' && 'code' in e && (e as { code?: string }).code === 'P2002') {
    return new ValidationError('La Orden de Compra de Materiales ya tiene otro Movimiento en borrador — confírmalo o elimínalo antes de registrar otra recepción (R22)')
  }
  return e
}

export async function eliminarMovimiento(id: number, userId: string) {
  const movimiento = await obtenerMovimiento(id)
  assertBorrador(movimiento)
  await repo.softDeleteMovimiento(id, userId)
}

async function validarArticuloDeLinea(articuloId: number) {
  const articulos = await repo.getArticulosPorIds([articuloId])
  if (articulos.length === 0) throw new ValidationError('El artículo seleccionado no existe')
  if (!articulos[0].activo) throw new ValidationError('El artículo seleccionado está inactivo')
}

// ─── Importación de líneas desde Excel (carga inicial de stock) ──────────────

// Datos a precargar en el template: la hoja de referencia Articulos (artículos
// activos de la empresa, para el dropdown de la columna Artículo).
export async function construirDatosPlantillaDetalle(): Promise<Record<string, Array<Record<string, unknown>>>> {
  const articulos = await articulosRepo.findArticulosActivosParaReferencia()
  return { Articulos: articulos.map((a) => ({ codigo: a.codigo, descripcion: a.descripcion })) }
}

export interface ResultadoImportacionDetalle {
  importadas: number
  total: number
  errores: ErrorFila[]
}

// Valida que un valor decimal (el parser ya lo coaccionó a string normalizado,
// ej. "100.5") sea finito y quepa en Decimal(enteros + decimales) de Postgres;
// devuelve el número o null si no es representable. Evita que una fila fuera de
// rango haga fallar el `createMany` masivo y pierda el éxito parcial (QA-E-MOV-003).
function decimalEnRango(valor: unknown, enteros: number, decimales: number): number | null {
  const s = String(valor).trim()
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  const m = /^-?(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) return null // notación científica u otro formato no soportado
  if (m[1].replace(/^0+(?=\d)/, '').length > enteros) return null
  if ((m[2]?.length ?? 0) > decimales) return null
  return n
}

// Importa líneas al detalle de un Movimiento en BORRADOR desde un Excel
// (Artículo código · Cantidad · Precio Unitario). Éxito parcial: inserta las
// filas válidas y reporta las erróneas (mismo criterio que la Carga de Recetas).
// El precio se exige solo si el Tipo de Movimiento lo requiere (R9), igual que
// el alta manual de línea.
export async function importarLineasDetalle(movimientoId: number, buffer: Buffer): Promise<ResultadoImportacionDetalle> {
  const movimiento = await obtenerMovimiento(movimientoId)
  assertBorrador(movimiento)
  const requierePrecio = movimiento.tipoMovimiento.requierePrecio

  const parseo = await parsearLibro(buffer, REGISTRO_MOVIMIENTO_DETALLE)
  const errores: ErrorFila[] = [
    ...parseo.errores,
    ...Object.values(parseo.hojas).flatMap((h) => h.errores),
  ]

  const filas = parseo.hojas['Lineas']?.filas ?? []
  const total = filas.length

  const cache = new Map<string, { id: number; activo: boolean } | null>()
  const resolver = async (cod: string) => {
    if (cache.has(cod)) return cache.get(cod)!
    const a = (await articulosRepo.findArticuloByCodigo(cod)) as { id: number; activo: boolean } | null
    const v = a ? { id: a.id, activo: a.activo } : null
    cache.set(cod, v)
    return v
  }

  const COL_ART = 'Artículo (código)'
  const COL_CANT = 'Cantidad'
  const COL_PRECIO = 'Precio Unitario'
  const lineasValidas: Array<{ articuloId: number; cantidad: number; precioUnitario: number | null }> = []

  for (const f of filas) {
    const filaErrores: ErrorFila[] = []
    const err = (columna: string, codigo: string, mensaje: string) =>
      filaErrores.push({ hoja: 'Lineas', fila: f.fila, columna, codigo, mensaje })

    // Artículo: requerido ya marcado por el parser si falta; acá se resuelve.
    const artCod = f.valores['articuloCod'] != null ? String(f.valores['articuloCod']).trim() : ''
    let articuloId: number | null = null
    if (artCod) {
      const art = await resolver(artCod)
      if (!art) err(COL_ART, 'FK_NO_RESUELTA', `No existe el artículo "${artCod}".`)
      else if (!art.activo) err(COL_ART, 'ARTICULO_INACTIVO', `El artículo "${artCod}" está inactivo.`)
      else articuloId = art.id
    }

    // Cantidad: finita, dentro de Decimal(14,3) y > 0.
    let cantidad: number | null = null
    if (f.valores['cantidad'] != null) {
      const c = decimalEnRango(f.valores['cantidad'], 11, 3)
      if (c == null) err(COL_CANT, 'VALOR_INVALIDO', 'La cantidad no es un número válido o excede el máximo permitido (14,3).')
      else if (!(c > 0)) err(COL_CANT, 'VALOR_INVALIDO', 'La cantidad debe ser mayor a 0.')
      else cantidad = c
    }

    // Precio: opcional salvo que el tipo lo exija; finito, dentro de
    // Decimal(16,6) (2026-12-01) y nunca negativo.
    let precioUnitario: number | null = null
    if (f.valores['precioUnitario'] != null) {
      const p = decimalEnRango(f.valores['precioUnitario'], 10, 6)
      if (p == null) err(COL_PRECIO, 'VALOR_INVALIDO', 'El precio unitario no es un número válido o excede el máximo permitido (10 enteros, 6 decimales).')
      else if (!(p >= 0)) err(COL_PRECIO, 'VALOR_INVALIDO', 'El precio unitario no puede ser negativo.')
      else precioUnitario = p
    }
    if (requierePrecio && precioUnitario == null) {
      err(COL_PRECIO, 'FALTA_REQUERIDO', 'Este tipo de movimiento exige precio unitario en todas las líneas (R9).')
    }

    // Solo se inserta la fila si NO tiene ningún error (ni del parser ni de
    // negocio) y resolvió artículo + cantidad.
    const tieneErrorDelParser = errores.some((e) => e.hoja === 'Lineas' && e.fila === f.fila)
    if (filaErrores.length === 0 && !tieneErrorDelParser && articuloId != null && cantidad != null) {
      lineasValidas.push({ articuloId, cantidad, precioUnitario })
    } else {
      errores.push(...filaErrores)
    }
  }

  if (lineasValidas.length > 0) {
    await repo.addLineasDetalleBulk(movimientoId, lineasValidas)
  }

  return { importadas: lineasValidas.length, total, errores }
}

export async function agregarLinea(movimientoId: number, body: MovimientoDetalleInput) {
  const movimiento = await obtenerMovimiento(movimientoId)
  assertBorrador(movimiento)
  if (movimiento.tipoMovimiento.requierePrecio && body.precioUnitario == null) {
    throw new ValidationError('Este tipo de movimiento exige precio unitario en todas las líneas (R9)')
  }
  await validarArticuloDeLinea(body.articuloId)
  return repo.addLineaDetalle(movimientoId, body)
}

// Varias líneas en una sola operación (2026-12-01): la selección de artículos
// de la OC en la Recepción. Mismas reglas que agregarLinea, todo o nada.
export async function agregarLineasLote(movimientoId: number, lineas: MovimientoDetalleInput[]) {
  const movimiento = await obtenerMovimiento(movimientoId)
  assertBorrador(movimiento)
  if (movimiento.tipoMovimiento.requierePrecio && lineas.some((l) => l.precioUnitario == null)) {
    throw new ValidationError('Este tipo de movimiento exige precio unitario en todas las líneas (R9)')
  }
  const ids = [...new Set(lineas.map((l) => l.articuloId))]
  const articulos = await repo.getArticulosPorIds(ids)
  if (articulos.length !== ids.length) throw new ValidationError('Uno o más artículos seleccionados no existen')
  if (articulos.some((a) => !a.activo)) throw new ValidationError('Uno o más artículos seleccionados están inactivos')
  return repo.addLineasDetalleBulk(
    movimientoId,
    lineas.map((l) => ({ articuloId: l.articuloId, cantidad: l.cantidad, precioUnitario: l.precioUnitario ?? null })),
  )
}

// ─── OC de Materiales para recepcionar (2026-12-01, R22) ────────────────────
// Expuesto bajo OPER_MATERIALES: quien registra el ingreso no necesariamente
// tiene acceso al módulo de OC de Materiales.

export async function listarOrdenesCompraParaRecepcion(entidadProveedorId?: number) {
  return ocRepo.listOrdenesCompraParaRecepcion(entidadProveedorId)
}

export async function obtenerOrdenCompraParaRecepcion(id: number) {
  const oc = await ocRepo.getOrdenCompraParaRecepcion(id)
  if (!oc) throw new NotFoundError('Orden de Compra de Materiales', String(id))
  const resumen = await construirResumenRecepcion(oc.id, oc.empresaId, oc.lineas)
  return {
    id: oc.id,
    numero: oc.numero,
    estado: oc.estado,
    entidadProveedorId: oc.entidadProveedorId,
    entidadProveedor: oc.entidadProveedor,
    ...resumen,
  }
}

// MovimientoDetalle no es un modelo tenant (tabla hija) — se valida el padre
// primero vía obtenerMovimiento (sí es tenant-scoped) antes de tocar la línea
// directamente, mismo motivo que obtenerLineaDeOrdenCompra en
// ordenes-compra.service.ts.
async function obtenerLineaDeMovimiento(movimientoId: number, detalleId: number) {
  const movimiento = await obtenerMovimiento(movimientoId)
  const linea = await repo.getLineaDetalleById(detalleId)
  if (!linea || linea.movimientoId !== movimientoId) {
    throw new NotFoundError('Línea de Movimiento', String(detalleId))
  }
  return { movimiento, linea }
}

export async function actualizarLinea(movimientoId: number, detalleId: number, body: MovimientoDetalleInput) {
  const { movimiento } = await obtenerLineaDeMovimiento(movimientoId, detalleId)
  assertBorrador(movimiento)
  if (movimiento.tipoMovimiento.requierePrecio && body.precioUnitario == null) {
    throw new ValidationError('Este tipo de movimiento exige precio unitario en todas las líneas (R9)')
  }
  await validarArticuloDeLinea(body.articuloId)
  return repo.updateLineaDetalle(movimientoId, detalleId, body)
}

export async function eliminarLinea(movimientoId: number, detalleId: number, userId: string) {
  const { movimiento } = await obtenerLineaDeMovimiento(movimientoId, detalleId)
  assertBorrador(movimiento)
  await repo.removeLineaDetalle(movimientoId, detalleId, userId)
}

// Pre-check amigable, NO autoritativo (MOV-003, QA ronda 2): esta lectura
// ocurre antes de adquirir cualquier lock, así que otro request podría mutar
// la cabecera/líneas (o desactivar la entidad/transportista) entre este
// chequeo y la confirmación real. La autoridad vive en
// validarParaConfirmar (movimientos.repository.ts), que repite exactamente
// estas mismas reglas después de adquirir LOCK_NAMESPACE_MOVIMIENTO_PROCESO
// y releer todo desde la base — esto solo evita abrir una transacción para
// un error obvio (mejor UX / mensaje más rápido).
export async function confirmarMovimiento(id: number, userId: string) {
  const movimiento = await obtenerMovimiento(id)
  assertBorrador(movimiento)

  const tipoMovimiento = movimiento.tipoMovimiento
  if (!tipoMovimiento.activo) {
    throw new ValidationError('El tipo de movimiento fue desactivado — no se puede confirmar')
  }
  if (!tipoMovimiento.modulos.includes('MATERIALES')) {
    throw new ValidationError('Este tipo de movimiento no aplica al módulo Materiales (R14)')
  }

  const clase = tipoMovimiento.clase
  if (clase === 'ENTRADA' && !movimiento.bodegaDestinoId) {
    throw new ValidationError('Un movimiento de Entrada requiere bodega de destino (R11)')
  }
  if (clase === 'SALIDA' && !movimiento.bodegaOrigenId) {
    throw new ValidationError('Un movimiento de Salida requiere bodega de origen (R11)')
  }
  if (clase === 'TRASLADO' && (!movimiento.bodegaOrigenId || !movimiento.bodegaDestinoId)) {
    throw new ValidationError('Un movimiento de Traslado requiere bodega de origen y destino (R11)')
  }
  // MOV-002 (QA ronda 1): un traslado origen=destino hace que la segunda
  // escritura del motor (destino) sobreescriba la primera (origen) sobre la
  // misma fila de SaldoArticulo, sumando la cantidad en vez de dejarla igual.
  if (clase === 'TRASLADO' && movimiento.bodegaOrigenId === movimiento.bodegaDestinoId) {
    throw new ValidationError('Un movimiento de Traslado no puede tener la misma bodega de origen y destino (R11)')
  }

  if (tipoMovimiento.requiereOC && movimiento.ordenCompraMaterialId == null) {
    throw new ValidationError('Este tipo de movimiento exige una Orden de Compra de Materiales (R22)')
  }
  if (movimiento.detalle.length === 0) {
    throw new ValidationError('El movimiento debe tener al menos una línea antes de confirmar')
  }
  if (tipoMovimiento.requierePrecio) {
    const sinPrecio = movimiento.detalle.filter((d) => d.precioUnitario == null)
    if (sinPrecio.length > 0) {
      throw new ValidationError('Este tipo de movimiento exige precio unitario en todas las líneas (R9)')
    }
  }

  if (tipoMovimiento.emiteDTE) {
    const faltantes: string[] = []
    if (!movimiento.transporteEntidadId) faltantes.push('empresa de transporte')
    if (!movimiento.choferRut) faltantes.push('RUT del chofer')
    if (!movimiento.choferNombre) faltantes.push('nombre del chofer')
    if (!movimiento.placaCamion) faltantes.push('placa del camión')
    if (!movimiento.horaSalida) faltantes.push('fecha de salida')
    if (faltantes.length > 0) {
      throw new ValidationError(`Este tipo de movimiento emite DTE y requiere: ${faltantes.join(', ')} (R10)`)
    }
    // MOV-003 (QA ronda 1): la cabecera solo se valida al editarla (PATCH) —
    // sin esto, un transportista desactivado/eliminado/reclasificado después
    // de guardar la cabecera igual permitía confirmar.
    const transportista = await repo.getEntidadActiva(movimiento.transporteEntidadId!)
    if (!transportista) throw new ValidationError('La empresa de transporte no existe o está inactiva (R10)')
    if (!transportista.tipos.includes('EMPRESA_TRANSPORTE')) {
      throw new ValidationError('La entidad de transporte debe tener el tipo Empresa de Transporte (R10)')
    }
  }

  if (tipoMovimiento.entidadRelacionada) {
    // materiales.md R22: si el movimiento está vinculado a una Orden de
    // Compra de Materiales y no trae entidadId, la autoridad real
    // (repo.confirmarMovimientoTransaccional) lo copia desde la OC antes de
    // llegar acá — este pre-check amigable no puede anticiparlo sin repetir
    // esa misma lectura, así que solo exige el campo cuando NO hay OC vinculada.
    if (!movimiento.entidadId && movimiento.ordenCompraMaterialId == null) {
      throw new ValidationError(`Este tipo de movimiento exige una entidad de tipo ${tipoMovimiento.entidadRelacionada} (R12)`)
    }
    if (movimiento.entidadId) {
      // MOV-003 (QA ronda 1): mismo motivo que el transportista arriba — revalida
      // el estado actual de la entidad, no solo que el campo esté presente.
      const entidad = await repo.getEntidadActiva(movimiento.entidadId)
      if (!entidad) throw new ValidationError('La entidad seleccionada no existe o está inactiva (R12)')
      if (!entidad.tipos.includes(tipoMovimiento.entidadRelacionada)) {
        throw new ValidationError(`La entidad seleccionada no tiene el tipo ${tipoMovimiento.entidadRelacionada} requerido (R12)`)
      }
    }
  }

  const articuloIds = [...new Set(movimiento.detalle.map((d) => d.articuloId))]
  const articulos = await repo.getArticulosPorIds(articuloIds)
  if (articulos.length !== articuloIds.length) {
    throw new ValidationError('Uno o más artículos del movimiento no existen')
  }
  const inactivos = articulos.filter((a) => !a.activo)
  if (inactivos.length > 0) {
    throw new ValidationError(`Artículos inactivos en el movimiento: ${inactivos.map((a) => a.id).join(', ')}`)
  }

  try {
    return await repo.confirmarMovimientoTransaccional(id)
  } catch (err) {
    if (err instanceof StockInsuficienteError) {
      throw new ValidationError(err.message)
    }
    throw err
  }
}

// R23 (materiales.md): anula la recepción de una Orden de Compra de
// Materiales generando el movimiento inverso — ver
// repo.anularRecepcionTransaccional para el detalle transaccional. El
// pre-check acá es solo UX (mensaje rápido); la autoridad real revalida todo
// bajo lock dentro del repositorio, mismo patrón que confirmarMovimiento.
export async function anularRecepcion(movimientoId: number, userId: string) {
  const movimiento = await obtenerMovimiento(movimientoId)
  if (movimiento.estado !== 'CONFIRMADO') {
    throw new ValidationError('Solo se puede anular un movimiento CONFIRMADO (R23)')
  }
  if (movimiento.ordenCompraMaterialId == null) {
    throw new ValidationError('Solo se puede anular la recepción de un movimiento vinculado a una Orden de Compra de Materiales (R23)')
  }
  try {
    return await repo.anularRecepcionTransaccional(movimientoId, userId)
  } catch (err) {
    if (err instanceof StockInsuficienteError) {
      throw new ValidationError(err.message)
    }
    throw err
  }
}

// ─── Saldos ──────────────────────────────────────────────────────────────────

// Decimal -> number acá (no en el repository): mismo criterio que
// kardex.service.ts — es un reporte de solo lectura, no un valor que se
// vuelva a escribir, así que no aplica la regla general de Decimal/string de
// CLAUDE.md §7 (pensada para montos que el frontend reenvía).
export async function listarSaldos(filters: { bodegaId?: number; tipo?: string; bajoCritico?: boolean }) {
  const saldos = await repo.listSaldos(filters)
  return saldos.map((s) => ({
    ...s,
    cantidad: Number(s.cantidad),
    costoPromedio: Number(s.costoPromedio),
    articulo: { ...s.articulo, stockCritico: s.articulo.stockCritico != null ? Number(s.articulo.stockCritico) : null },
  }))
}

// R27 (2026-12-01): materiales en poder de terceros por entidad. Mismo
// criterio de Decimal → number que listarSaldos (reporte de solo lectura).
export async function listarSaldosTerceros(filters: { entidadId?: number }) {
  const filas = await repo.listSaldosTerceros(filters)
  return filas.map((f) => {
    const saldo = f.enviado - f.devuelto
    const costoPromedio = f.costoPromedio != null ? Number(f.costoPromedio) : null
    return { ...f, saldo, costoPromedio, valor: costoPromedio != null ? saldo * costoPromedio : null }
  })
}

// ─── R15: consulta de stock por receta ──────────────────────────────────────

interface EmbalajeCantidad {
  articuloId: number
  cantidad: number
}

export async function consultarStockReceta(embalajes: EmbalajeCantidad[], bodegaIds: number[]) {
  const embalajeIds = embalajes.map((e) => e.articuloId)
  const recetas = await repo.getRecetasConDetalle(embalajeIds)

  const demandaPorComponente = new Map<number, {
    articuloId: number
    codigo: string
    descripcion: string
    demanda: number
    tipo: string
    controlaStock: boolean
    stockCritico: number | null
  }>()

  for (const embalaje of embalajes) {
    const recetasDelEmbalaje = recetas.filter((r) => r.embalajeId === embalaje.articuloId)
    for (const receta of recetasDelEmbalaje) {
      const factor = embalaje.cantidad / Number(receta.cantidadAProducir)
      for (const linea of receta.detalle) {
        const demandaLinea = Number(linea.cantidadAConsumir) * factor
        const existente = demandaPorComponente.get(linea.componenteId)
        if (existente) {
          existente.demanda += demandaLinea
        } else {
          demandaPorComponente.set(linea.componenteId, {
            articuloId: linea.componenteId,
            codigo: linea.componente.codigo,
            descripcion: linea.componente.descripcion,
            demanda: demandaLinea,
            tipo: linea.componente.tipo,
            controlaStock: linea.componente.controlaStock,
            stockCritico: linea.componente.stockCritico != null ? Number(linea.componente.stockCritico) : null,
          })
        }
      }
    }
  }

  const componenteIds = [...demandaPorComponente.keys()]
  const saldos = componenteIds.length > 0 ? await repo.getSaldosPorArticulos(componenteIds) : []

  return componenteIds.map((articuloId) => {
    const info = demandaPorComponente.get(articuloId)!
    const saldosDelArticulo = saldos.filter((s) => s.articuloId === articuloId)
    const stockPorBodega = saldosDelArticulo.map((s) => ({
      bodegaId: s.bodegaId,
      bodega: s.bodega,
      cantidad: Number(s.cantidad),
    }))
    const stockTotal = stockPorBodega.reduce((acc, s) => acc + s.cantidad, 0)
    const stockSel = bodegaIds.length > 0
      ? stockPorBodega.filter((s) => bodegaIds.includes(s.bodegaId)).reduce((acc, s) => acc + s.cantidad, 0)
      : stockTotal
    const critico = info.stockCritico ?? 0

    let estado: 'NA' | 'OK' | 'WARNING' | 'DANGER'
    const motivos: string[] = []

    if (!info.controlaStock) {
      estado = 'NA'
    } else if (stockTotal < info.demanda) {
      estado = 'DANGER'
      motivos.push('Sin Stock')
    } else {
      if ((stockTotal - info.demanda) < critico) motivos.push('Stock Crítico')
      if (bodegaIds.length > 0 && stockSel < info.demanda) motivos.push('Trasladar')
      estado = motivos.length > 0 ? 'WARNING' : 'OK'
    }

    return {
      articuloId,
      codigo: info.codigo,
      descripcion: info.descripcion,
      demanda: info.demanda,
      stockTotal,
      stockPorBodega,
      estado,
      motivos,
    }
  })
}

// ─── Guía de Despacho electrónica (DTE 52, vía LibreDTE) ────────────────────
// Fase 1 (2026-09-21): llega solo hasta emitirTemporal() — ver DocumentoDte
// en schema.prisma y facturacion/dte-emitidos.service.ts.

const ORIGEN_TIPO_GUIA_DESPACHO = 'movimiento'
const TIPO_DTE_GUIA_DESPACHO = 52

export async function emitirGuiaDespachoDteTemporal(movimientoId: number, usuario: string) {
  const movimiento = await repo.getMovimientoParaDte(movimientoId)
  if (!movimiento) throw new NotFoundError('Movimiento', String(movimientoId))
  if (!movimiento.tipoMovimiento.emiteDTE) {
    throw new ValidationError('Este tipo de movimiento no emite DTE — no corresponde generar una Guía de Despacho')
  }
  if (movimiento.estado !== 'CONFIRMADO') {
    throw new ValidationError('El movimiento debe estar confirmado para emitir la Guía de Despacho')
  }
  if (movimiento.tipoMovimiento.indTrasladoSii == null) {
    throw new ValidationError('El tipo de movimiento no tiene configurado el motivo de traslado SII (indTrasladoSii)')
  }

  const empresaId = getEmpresaIdActual()!
  const empresa = await dteRepo.getEmpresaParaDte(empresaId)
  if (!empresa?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de emitir DTE')
  }

  const receptor = movimiento.entidadId
    ? await dteRepo.getEntidadParaDte(movimiento.entidadId)
    : empresa
  if (!receptor?.rut) {
    throw new ValidationError(
      movimiento.entidadId
        ? 'La entidad del movimiento no tiene RUT configurado — complétalo en el mantenedor de Entidades antes de emitir DTE'
        : 'La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de emitir DTE',
    )
  }

  const payload = mapMovimientoAGuiaDespachoTemporal({
    indTrasladoSii: movimiento.tipoMovimiento.indTrasladoSii,
    detalle: movimiento.detalle.map((d) => ({ articuloDescripcion: d.articulo.descripcion, cantidad: Number(d.cantidad) })),
    transporte: {
      transportistaRut: movimiento.transporteEntidad?.identificador ?? null,
      transportistaRazonSocial: movimiento.transporteEntidad?.razonSocial ?? null,
      choferRut: movimiento.choferRut,
      choferNombre: movimiento.choferNombre,
      placaCamion: movimiento.placaCamion,
      placaRemolque: movimiento.placaRemolque,
    },
    emisor: { ...empresa, rut: empresa.rut },
    receptor: { ...receptor, rut: receptor.rut },
  })

  return dteService.emitirDteTemporal({
    origenTipo: ORIGEN_TIPO_GUIA_DESPACHO,
    origenId: movimiento.id,
    tipoDte: TIPO_DTE_GUIA_DESPACHO,
    payload,
    rutEmisor: empresa.rut,
    rutReceptor: receptor.rut,
    creadoPor: usuario,
  })
}

// Cabecera editable con el movimiento CONFIRMADO (2026-12-15): fecha, guía de
// referencia y observación. Los saldos no cambian (el PMP ya se aplicó al
// confirmar); la fecha solo reordena el Kardex. Resguardo: si la Guía de
// Despacho DTE 52 del movimiento ya está timbrada (GENERADO), la fecha no se
// cambia — el documento tributario quedó con la original.
export async function editarCabeceraConfirmado(id: number, body: MovimientoCabeceraConfirmadoInput) {
  const movimiento = await obtenerMovimiento(id)
  if (movimiento.estado !== 'CONFIRMADO') {
    throw new ValidationError('El movimiento no está confirmado: edítalo desde el formulario normal')
  }
  const cambiaFecha = body.fechaMovimiento !== undefined
    && new Date(body.fechaMovimiento).getTime() !== new Date(movimiento.fechaMovimiento).getTime()
  if (cambiaFecha) {
    const guia = await dteService.obtenerDocumentoDte(ORIGEN_TIPO_GUIA_DESPACHO, id)
    if (guia?.estado === 'GENERADO') {
      throw new ValidationError('La Guía de Despacho DTE del movimiento ya está timbrada: la fecha del movimiento no se puede cambiar')
    }
  }
  return repo.updateCabeceraConfirmado(id, { ...body, ...(cambiaFecha ? {} : { fechaMovimiento: undefined }) })
}

export async function obtenerGuiaDespachoDte(movimientoId: number) {
  const doc = await dteService.obtenerDocumentoDte(ORIGEN_TIPO_GUIA_DESPACHO, movimientoId)
  if (!doc) throw new NotFoundError('Guía de Despacho DTE del Movimiento', String(movimientoId))
  return doc
}
