import { Prisma } from '@prisma/client'
import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { rechazarCambioTemporada, temporadaDelRegistro } from '../../../shared/temporada-documento.js'
import { temporadaDeOrdenCompra } from '../../../shared/temporada-padre.repository.js'
import * as repo from './recepciones.repository.js'
import { procesarCargaExcel, type RecepcionParaMotor } from './recepciones.motor.js'
import { getSesionActivaDeRecepcion } from '../../carga-asistida/carga-asistida.repository.js'
import type { RecepcionCreateInput, RecepcionUpdateInput } from './recepciones.types.js'
import * as templatesService from '../../config/templates-carga/templates-carga.service.js'
import { generarFormatoBase, type GuiaOcCampo } from '../../config/templates-carga/templates-carga.excel.js'
import { hoyChile } from '../../../shared/fecha-chile.js'
import * as plantasRepo from '../../productores/plantas/plantas.repository.js'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { obtenerConfigDespacho } from '../../config/empresas/despacho.js'
import { campoActivo } from '../../../shared/reglas-calce.js'

// Editable/eliminable/re-procesable mientras no haya quedado firme: CARGADA
// (recién creada) o RECHAZADA (intento anterior no cuadró, se corrige y se
// reintenta). VALIDADA es terminal — ya generó pallets a Stock.
const ESTADOS_MODIFICABLES = new Set(['CARGADA', 'RECHAZADA'])

// QA-RCV-002: defensa adicional — "modificable" exige además que no existan
// pallets todavía (una Recepción que ya generó Stock no se toca aunque, por un
// estado inconsistente, siguiera en CARGADA).
async function puedeModificarse(recepcion: { id: number; estado: string }): Promise<boolean> {
  if (!ESTADOS_MODIFICABLES.has(recepcion.estado)) return false
  return !(await repo.tienePallets(recepcion.id))
}

// Solo .xlsx (ExcelJS no lee el formato binario BIFF de .xls legado —
// QA-RCV-004): antes se aceptaba el MIME de .xls pero el lector fallaba
// igual al intentar parsearlo, con un mensaje engañoso de "archivo dañado".
const MIMES_EXCEL_PERMITIDOS = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])
export const MAX_ADJUNTO_BYTES = 10 * 1024 * 1024 // 10 MB

async function validarPlantaYDireccion(plantaId?: number, direccionPlantaId?: number) {
  if (plantaId == null) return
  const planta = await repo.getEntidadPlanta(plantaId)
  if (!planta) throw new ValidationError('La planta seleccionada no existe')
  if (!planta.activo) throw new ValidationError('La planta seleccionada está inactiva')
  if (!planta.tipos.includes('PLANTA')) throw new ValidationError('La entidad seleccionada no tiene tipo Planta')

  if (direccionPlantaId == null) return
  const direccion = await repo.getDireccionDeEntidad(direccionPlantaId, plantaId)
  if (!direccion) throw new ValidationError('La dirección seleccionada no pertenece a la planta')
}

// Sin condición de estado (2026-09-02: el Instructivo ya no tiene veredicto
// de Calidad, ver instructivo-embalaje) — solo se valida existencia.
async function validarInstructivos(instructivoIds?: number[]) {
  if (!instructivoIds || instructivoIds.length === 0) return
  const unicos = Array.from(new Set(instructivoIds))
  const encontrados = await repo.getInstructivosParaSeleccion(unicos)
  if (encontrados.length !== unicos.length) {
    throw new ValidationError('Uno o más Instructivos de Embalaje seleccionados no existen')
  }
  // 2026-11-30: un Instructivo vinculado a una Orden de Compra se recepciona
  // con esa OC, no como Proceso.
  if (encontrados.some((i) => i._count.ordenesCompra > 0)) {
    throw new ValidationError('Uno o más Instructivos de Embalaje seleccionados están asociados a una Orden de Compra: recepciónelos con la OC')
  }
}

async function validarOrdenCompra(ordenCompraId?: number | null) {
  if (ordenCompraId == null) return
  const oc = await repo.getOrdenCompra(ordenCompraId)
  if (!oc) throw new ValidationError('La Orden de Compra seleccionada no existe')
  // Recepción de OC granel bloqueada en esta etapa (2026-10-23): el flujo de
  // Recepción/Stock está construido sobre cajas/pallets; la recepción por kilos
  // es una etapa futura. La OC granel solo se puede crear/emitir por ahora.
  if (oc.modalidad === 'GRANEL') {
    throw new ValidationError('La recepción de Órdenes de Compra en modalidad granel estará disponible en una etapa futura')
  }
  if (oc.estado !== 'EMITIDA') {
    throw new ValidationError('Solo se puede recepcionar una Orden de Compra en estado Emitida')
  }
  const recepcionActiva = await repo.getRecepcionActivaPorOrdenCompra(ordenCompraId)
  if (recepcionActiva) throw new ValidationError('La Orden de Compra seleccionada ya tiene una Recepción asociada')
}

async function validarTemplateCarga(templateCargaId?: number | null) {
  if (templateCargaId == null) return
  const template = await repo.getTemplateCarga(templateCargaId)
  if (!template) throw new ValidationError('El template de carga seleccionado no existe')
  if (template.bloqueado) throw new ValidationError('El template de carga seleccionado está bloqueado')
  // Defensa en profundidad: el picker del frontend ya filtra por
  // tipo=RECEPCION, esto cubre un request armado a mano saltándose el filtro.
  await exigirTemplateDeRecepcion(template.tipo)
}

// Tipos de template válidos para una Recepción (2026-12-20, empresas.md "Fase
// 2"): RECEPCION siempre; RECEPCION_DESPACHO (mixto) solo si la empresa
// despacha con datos de la Recepción (modo RECEPCION).
async function exigirTemplateDeRecepcion(tipo: string) {
  if (tipo === 'RECEPCION') return
  if (tipo === 'RECEPCION_DESPACHO') {
    if ((await obtenerConfigDespacho()).modo === 'RECEPCION') return
    throw new ValidationError('El template Recepción + Despacho solo se usa en empresas que despachan sin Packing List')
  }
  throw new ValidationError('El template de carga seleccionado no es de tipo Recepción')
}

// QA-RCV-002 (ronda 1): expone al frontend, por cada Recepción, si ya generó
// pallets y si por lo tanto sigue siendo editable (ver puedeModificarse()
// arriba). El frontend usa estos dos campos en vez de reimplementar la regla.
function shapeRecepcion<T extends { estado: string; _count: { pallets: number } }>(recepcion: T) {
  const { _count, ...resto } = recepcion
  const tienePallets = _count.pallets > 0
  return { ...resto, tienePallets, editable: ESTADOS_MODIFICABLES.has(resto.estado) && !tienePallets }
}

// La Solicitud de Inspección opcional (2026-11-13) se movió a la Orden de
// Compra (2026-11-16): la Recepción ya no la registra.

export async function listarRecepciones(page: number, limit: number, plantaId?: number, origen?: string, estado?: string, temporadaId?: number, especieId?: number, q?: string) {
  const { data, total } = await repo.listRecepciones(page, limit, plantaId, origen, estado, temporadaId, especieId, q)
  return { data: data.map(shapeRecepcion), meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// Sin shapeRecepcion a propósito: los usos internos (actualizar/eliminar/
// subir adjunto, vía puedeModificarse) solo necesitan estado/ids, no la
// forma de salida HTTP. El controller usa obtenerRecepcionParaRespuesta().
export async function obtenerRecepcion(id: number) {
  const recepcion = await repo.getRecepcionById(id)
  if (!recepcion) throw new NotFoundError('Recepción', String(id))
  return recepcion
}

export async function obtenerRecepcionParaRespuesta(id: number) {
  return shapeRecepcion(await obtenerRecepcion(id))
}

export async function crearRecepcion(body: RecepcionCreateInput, creadoPor: string) {
  // Mismos refines que recepcionCreateSchema (Zod), repetidos acá porque
  // cualquier caller directo del service (tests incluidos) puede saltárselos
  // — mismo criterio que QA-R1-TEST-001 en ordenes-compra.service.ts
  // (IMP-QA-R3-009: antes solo se replicaba el primero de los tres).
  if (body.ordenCompraId != null && body.esProceso) {
    throw new ValidationError('Una Recepción con Orden de Compra no puede marcarse como Proceso')
  }
  if (body.ordenCompraId == null && !body.esProceso) {
    throw new ValidationError('Una Recepción debe tener una Orden de Compra o ser de Proceso')
  }
  if (body.esProceso && (!body.instructivoIds || body.instructivoIds.length === 0)) {
    throw new ValidationError('Debes seleccionar al menos un Instructivo de Embalaje para una Recepción de Proceso')
  }
  if (!body.esProceso && body.instructivoIds && body.instructivoIds.length > 0) {
    throw new ValidationError('Solo una Recepción de Proceso puede tener Instructivos de Embalaje asociados')
  }
  await validarOrdenCompra(body.ordenCompraId)
  await validarInstructivos(body.instructivoIds)
  await validarPlantaYDireccion(body.plantaId, body.direccionPlantaId)
  await validarTemplateCarga(body.templateCargaId)
  // Temporada (2026-11-16): con OC, la de la OC (documento padre); de Proceso,
  // la del selector superior (cabecera X-Temporada-Id).
  const temporadaId = body.ordenCompraId != null
    ? await temporadaDeOrdenCompra(body.ordenCompraId)
    : await temporadaDelRegistro(new Date(), body.temporadaId)
  body = { ...body, temporadaId, fechaRecepcion: body.fechaRecepcion ?? hoyChile() }
  try {
    return shapeRecepcion(await repo.createRecepcion({ ...body, temporadaId }, creadoPor))
  } catch (err) {
    // El check-then-create de arriba no es atómico: si dos solicitudes
    // concurrentes pasan la validación a la vez, el índice único parcial de
    // BD (WHERE eliminadoEn IS NULL) rechaza la segunda inserción.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ValidationError('La Orden de Compra seleccionada ya tiene una Recepción asociada')
    }
    throw err
  }
}

export async function actualizarRecepcion(id: number, body: RecepcionUpdateInput, actualizadoPor: string) {
  const existente = await obtenerRecepcion(id)
  // Editable mientras no haya quedado firme (compras.md §8: Cargada ->
  // Validada). RECHAZADA también es editable: es el estado que deja una
  // carga que no cuadró contra la OC, y la planta necesita poder corregir
  // cabecera/template antes de reintentar. Ver puedeModificarse() sobre por
  // qué el estado solo no basta.
  if (!(await puedeModificarse(existente))) {
    // Ya procesada (2026-11-19): solo se puede corregir la Planta y su
    // Dirección (dato de cabecera; Stock la lee en vivo desde la Recepción).
    const otrosCambios =
      (body.templateCargaId !== undefined && body.templateCargaId !== existente.templateCargaId) ||
      (body.fechaRecepcion !== undefined && body.fechaRecepcion.getTime() !== existente.fechaRecepcion.getTime()) ||
      (body.observaciones !== undefined && (body.observaciones ?? null) !== (existente.observaciones ?? null))
    if (otrosCambios) {
      throw new ValidationError('La Recepción ya fue procesada: solo se puede cambiar la Planta y su Dirección')
    }
    rechazarCambioTemporada(body.temporadaId, existente.temporadaId)
    const plantaId = body.plantaId ?? existente.plantaId
    const direccionPlantaId = body.direccionPlantaId ?? existente.direccionPlantaId
    await validarPlantaYDireccion(plantaId, direccionPlantaId)
    return shapeRecepcion(await repo.updatePlantaRecepcion(id, { plantaId, direccionPlantaId }, actualizadoPor))
  }
  // Un PATCH parcial no puede validarse aislado: si solo viene uno de los dos
  // campos, hay que evaluar la pareja efectiva contra lo persistido, no dejar
  // que quede una dirección de otra planta sin detectarlo (QAR-RCT-002).
  await validarPlantaYDireccion(
    body.plantaId ?? existente.plantaId,
    body.direccionPlantaId ?? existente.direccionPlantaId,
  )
  await validarTemplateCarga(body.templateCargaId)
  rechazarCambioTemporada(body.temporadaId, existente.temporadaId)
  return shapeRecepcion(await repo.updateRecepcion(id, body, actualizadoPor))
}

export async function eliminarRecepcion(id: number, eliminadoPor: string) {
  const existente = await obtenerRecepcion(id)
  if (await puedeModificarse(existente)) {
    await repo.softDeleteRecepcion(id, eliminadoPor)
    return
  }
  // Ya procesada (2026-11-11): se puede eliminar si su fruta no está
  // comprometida (Embarque/Reclamo); elimina los pallets que queden en Stock y
  // devuelve la OC a Emitida. El repo revalida todo bajo lock.
  await repo.liberarRecepcion(id, 'ELIMINAR', eliminadoPor)
}

// Reabrir una Recepción validada sin fruta comprometida (2026-11-11): elimina
// los pallets que queden en Stock, vuelve a CARGADA (editable, se puede subir un
// Excel corregido) y la OC vuelve a Emitida.
export async function reabrirRecepcion(id: number, userId: string) {
  await obtenerRecepcion(id)
  const r = await repo.liberarRecepcion(id, 'REABRIR', userId)
  return shapeRecepcion(r!)
}

// ─── Adjuntos ──────────────────────────────────────────────────────────────

// Sube el Excel y en el mismo paso corre el motor de validación/carga
// (compras.md §7): lee el archivo con el Template de Carga de la Recepción,
// resuelve cada fila contra los maestros y, si hay OC, compara contra sus
// líneas. Todo o nada — si algo no cuadra, no se crea ningún pallet y la
// Recepción queda RECHAZADA con el detalle de diferencias.
export async function subirAdjunto(
  recepcionId: number,
  archivo: { nombre: string; mime: string; datos: Buffer },
  userId: string,
) {
  const recepcion = await obtenerRecepcion(recepcionId)
  // puedeModificarse ya cubre "sin pallets todavía".
  if (!(await puedeModificarse(recepcion))) {
    throw new ValidationError('La Recepción ya fue procesada y no admite nuevos adjuntos')
  }
  await rechazarSiHayCargaAsistida(recepcionId)
  if (!MIMES_EXCEL_PERMITIDOS.has(archivo.mime)) {
    throw new ValidationError('Tipo de archivo no permitido. Se acepta solo Excel (.xlsx)')
  }
  if (archivo.datos.length > MAX_ADJUNTO_BYTES) {
    throw new ValidationError('El archivo supera el tamaño máximo de 10 MB')
  }

  const adjunto = await repo.createAdjunto(
    recepcionId,
    { nombre: archivo.nombre, mime: archivo.mime, tamano: archivo.datos.length },
    archivo.datos,
    userId,
  )

  const templateCarga = await repo.getTemplateCargaParaLectura(recepcion.templateCargaId ?? -1)

  try {
    const resultado = await procesarCargaExcel(
      {
        id: recepcion.id,
        origen: recepcion.origen,
        ordenCompraId: recepcion.ordenCompraId,
        instructivoIds: recepcion.instructivos.map((i) => i.instructivo.id),
        templateCargaId: recepcion.templateCargaId,
        templateCarga,
      },
      archivo.datos,
      { aceptarAdvertencias: false, userId },
    )
    return { adjunto, ...resultado, recepcion: shapeRecepcion(resultado.recepcion) }
  } catch (err) {
    // El adjunto ya se guardó (evidencia de qué se intentó cargar); lo único
    // que falta es dejar la Recepción en RECHAZADA para que quede claro que
    // este intento no generó pallets y habilitar el reintento.
    await repo.marcarRechazada(recepcionId)
    // Si el único problema fueron advertencias (PROCESO: características vs
    // Instructivo, 2026-09-02; COMPRA: diferencias de cantidad vs OC, 2026-10-26),
    // el frontend necesita el adjuntoId para poder confirmar sin volver a
    // subir el archivo (ver confirmarAdvertencias) — se agrega al detalle
    // del mismo error en vez de uno nuevo, para no perder el resto del
    // detalle (ver ValidationError.details, solo lectura).
    if (err instanceof ValidationError && err.details && typeof err.details === 'object' && 'advertencias' in err.details) {
      throw new ValidationError(err.message, { ...err.details, adjuntoId: adjunto.id })
    }
    throw err
  }
}

// Reprocesa un adjunto ya guardado aceptando las advertencias — en PROCESO, las
// de características contra el/los Instructivo(s) de Embalaje; en COMPRA, las
// diferencias de cantidad contra la OC (2026-10-26). El usuario ya las vio y
// decidió cargar igual (todo o nada, compras.md §4.4/§7.2). No requiere volver a
// subir el archivo: se relee el mismo contenido guardado en subirAdjunto().
export async function confirmarAdvertencias(recepcionId: number, adjuntoId: number, userId: string) {
  const recepcion = await obtenerRecepcion(recepcionId)
  if (!(await puedeModificarse(recepcion))) {
    throw new ValidationError('La Recepción ya fue procesada y no admite confirmar advertencias')
  }
  await rechazarSiHayCargaAsistida(recepcionId)
  const meta = await repo.getAdjuntoMeta(recepcionId, adjuntoId)
  if (!meta) throw new NotFoundError('Adjunto', String(adjuntoId))
  const contenido = await repo.getAdjuntoContenido(adjuntoId)
  if (!contenido) throw new NotFoundError('Adjunto', String(adjuntoId))

  const templateCarga = await repo.getTemplateCargaParaLectura(recepcion.templateCargaId ?? -1)

  try {
    const resultado = await procesarCargaExcel(
      {
        id: recepcion.id,
        origen: recepcion.origen,
        ordenCompraId: recepcion.ordenCompraId,
        instructivoIds: recepcion.instructivos.map((i) => i.instructivo.id),
        templateCargaId: recepcion.templateCargaId,
        templateCarga,
      },
      contenido.datos,
      { aceptarAdvertencias: true, userId },
    )
    return { ...resultado, recepcion: shapeRecepcion(resultado.recepcion) }
  } catch (err) {
    await repo.marcarRechazada(recepcionId)
    throw err
  }
}

export async function descargarAdjunto(recepcionId: number, adjuntoId: number) {
  // La Recepción se valida primero vía la consulta tenant-scoped
  // (obtenerRecepcion) — RecepcionAdjunto no es un modelo tenant, así que sin
  // esto un adjunto de otra empresa sería alcanzable si el atacante conoce
  // ambos IDs (mismo patrón que el hallazgo de adjuntos del lote Materiales).
  await obtenerRecepcion(recepcionId)
  const meta = await repo.getAdjuntoMeta(recepcionId, adjuntoId)
  if (!meta) throw new NotFoundError('Adjunto', String(adjuntoId))
  const contenido = await repo.getAdjuntoContenido(adjuntoId)
  if (!contenido) throw new NotFoundError('Adjunto', String(adjuntoId))
  return { meta, datos: contenido.datos }
}

export async function eliminarAdjunto(recepcionId: number, adjuntoId: number, userId: string) {
  const recepcion = await obtenerRecepcion(recepcionId)
  if (!(await puedeModificarse(recepcion))) {
    throw new ValidationError('La Recepción ya fue procesada y no admite eliminar adjuntos')
  }
  const meta = await repo.getAdjuntoMeta(recepcionId, adjuntoId)
  if (!meta) throw new NotFoundError('Adjunto', String(adjuntoId))
  await repo.deleteAdjunto(adjuntoId, userId)
}

// ─── Formato base guiado por la OC (2026-10-14) ─────────────────────────────
// Al descargar el Excel de carga de una Recepción asociada a una OC, se precarga
// cada campo cuyo valor es ÚNICO en la OC (ej. especie/variedad) y se restringe
// por dropdown el multivalor (ej. los calibres J/JJ/JJJ). El texto usado es la
// descripción del maestro — el cargador (findXByTexto) acepta código o
// descripción, así que calza. La validación dura sigue siendo al cargar
// (compararLineasOcConExcel): el dropdown es una ayuda, no la barrera.

const MAX_FILAS_FORMATO_OC = 10000

type OcParaFormato = NonNullable<Awaited<ReturnType<typeof repo.getOrdenCompraParaFormatoBase>>>

function entradaGuiaOc(valores: string[]): GuiaOcCampo | null {
  const unicos = [...new Set(valores.map((v) => v?.trim()).filter((v): v is string => !!v))]
  if (unicos.length === 0) return null
  if (unicos.length === 1) return { precarga: unicos[0] }
  return { opciones: unicos.sort((a, b) => a.localeCompare(b)) }
}

type PlantaParaFormato = Awaited<ReturnType<typeof repo.getPlantaParaFormatoBase>>
type NotasParaFormato = Awaited<ReturnType<typeof repo.getNotasParaFormatoBase>>

function construirGuiaOc(
  oc: OcParaFormato,
  planta: PlantaParaFormato,
  notas: NotasParaFormato,
  packings: { opciones: string[]; acotado: boolean },
): Record<string, GuiaOcCampo> {
  const guia: Record<string, GuiaOcCampo> = {}
  const set = (campo: string, valores: string[]) => {
    const e = entradaGuiaOc(valores)
    if (e) guia[campo] = e
  }
  set('ESPECIE', oc.lineas.map((l) => l.especie?.descripcion ?? ''))
  set('VARIEDAD', oc.lineas.map((l) => l.variedad?.descripcion ?? ''))
  set('CATEGORIA', oc.lineas.map((l) => l.categoria?.descripcion ?? ''))
  // Artículo por CÓDIGO (#2).
  set('ARTICULO', oc.lineas.map((l) => l.articulo?.codigo ?? ''))
  set('CALIBRE', oc.lineas.flatMap((l) => l.calibres.map((c) => c.calibre?.descripcion ?? '')))
  set(
    'ETIQUETA',
    oc.lineas.flatMap((l) => {
      // Etiqueta de la línea (2026-10-15): valor único por línea → precarga/
      // valida la columna con esa sola etiqueta. Fallback al set del artículo
      // para OCs históricas sin etiqueta en la línea.
      if (l.etiqueta?.descripcion) return [l.etiqueta.descripcion]
      const etiquetas: string[] = []
      if (l.articulo?.etiqueta?.descripcion) etiquetas.push(l.articulo.etiqueta.descripcion)
      for (const a of l.articulo?.etiquetasAdicionales ?? []) {
        if (a.etiqueta?.descripcion) etiquetas.push(a.etiqueta.descripcion)
      }
      return etiquetas
    }),
  )
  // Productor: "código CSG - Nombre CSG" por cada Predio del productor (#3).
  // Único → precarga; varios → dropdown. El match de carga es por el código CSG.
  set(
    'PRODUCTOR',
    (oc.entidadProductor?.predios ?? [])
      .filter((p) => p.codigoCsg)
      .map((p) => (p.nombreCsg ? `${p.codigoCsg} - ${p.nombreCsg}` : `${p.codigoCsg}`)),
  )
  // Notas de Calidad/Condición validadas contra la lista del maestro (#4).
  if (notas.calidad.length > 0) guia.NOTA_CALIDAD = { opciones: [...notas.calidad] }
  if (notas.condicion.length > 0) guia.NOTA_CONDICION = { opciones: [...notas.condicion] }
  // Completo: SI/NO (#5).
  guia.COMPLETO = { opciones: ['SI', 'NO'] }
  // Fecha de embalaje formateada como fecha (#6).
  guia.FECHA_EMBALAJE = { formatoFecha: true }
  // Packing: dropdown con TODOS los Packing activos (2026-12-15) para que el
  // usuario no lo escriba; si la planta de la Recepción también es PACKING, se
  // precarga su "CSP - Nombre" (#7). El match de carga es por el CSP.
  // Packings del Productor (2026-12-17): si tiene asociados, las opciones son
  // solo esos y, si es uno solo (y la planta no es packing), se precarga.
  const precargaPlanta = planta && planta.tipos.includes('PACKING') && planta.csp
    ? `${planta.csp} - ${planta.descripcion || planta.razonSocial}`
    : undefined
  const precargaPacking = precargaPlanta
    ?? (packings.acotado && packings.opciones.length === 1 ? packings.opciones[0] : undefined)
  if (packings.opciones.length > 0 || precargaPacking) {
    guia.PACKING = { ...(precargaPacking ? { precarga: precargaPacking } : {}), opciones: packings.opciones }
  }
  return guia
}

export async function generarFormatoBaseOc(
  templateCargaId: number,
  ordenCompraId: number,
  filas: number,
  plantaId?: number,
) {
  const template = await templatesService.obtenerTemplateCarga(templateCargaId)
  // Defensa en profundidad (FBOC-R1-001): el picker del frontend ya filtra por
  // tipo=RECEPCION, esto cubre un request armado a mano. Mismo criterio que
  // validarTemplateCarga() del flujo de creación.
  await exigirTemplateDeRecepcion(template.tipo)
  const [oc, planta, notas] = await Promise.all([
    repo.getOrdenCompraParaFormatoBase(ordenCompraId),
    plantaId ? repo.getPlantaParaFormatoBase(plantaId) : Promise.resolve(null),
    repo.getNotasParaFormatoBase(),
  ])
  if (!oc) throw new NotFoundError('Orden de Compra', String(ordenCompraId))
  // Packings del Productor de la OC (2026-12-17): acotan el dropdown.
  // Reglas por empresa (2026-12-20): sin PACKING_PRODUCTOR.PACKING activo el
  // dropdown no se acota a los asociados.
  const acotarPacking = campoActivo(await obtenerReglasCalce(), 'PACKING_PRODUCTOR', 'PACKING')
  const packings = await repo.getPackingsParaFormatoBase(acotarPacking ? oc.entidadProductor?.id : null)
  const filasSeguras = Math.min(Math.max(1, Math.trunc(filas)), MAX_FILAS_FORMATO_OC)
  const guia = construirGuiaOc(oc, planta, notas, packings)
  const buffer = await generarFormatoBase(template as Parameters<typeof generarFormatoBase>[0], {
    filas: filasSeguras,
    guia,
  })
  return { buffer, codigo: template.codigo }
}

// ─── Opciones de planta para la cabecera (D14, fas-integracion.md §5.2 paso 4) ─
// Productores de la referencia (OC o Instructivos) → planta sugerida (el propio
// productor si también es planta) y sus plantas habituales. El frontend ordena
// la lista con esto y ofrece "Ver todas las plantas" para no bloquear.
export async function opcionesPlanta(ordenCompraId?: number, instructivoIds?: number[]) {
  const productorIds = await repo.productoresEsperadosRecepcion(ordenCompraId ?? null, instructivoIds ?? [])
  const [habituales, productores] = await Promise.all([
    plantasRepo.listPlantaIdsDeProductores(productorIds),
    plantasRepo.getEntidadesPlanta(productorIds),
  ])
  const productoresPlanta = productores.filter((p) => p.activo && p.tipos.includes('PLANTA')).map((p) => p.id)
  return {
    productorIds,
    // Sugerida solo si no hay ambigüedad: un único productor que también es planta.
    sugeridaId: productoresPlanta.length === 1 ? productoresPlanta[0] : null,
    asociadaIds: [...new Set([...productoresPlanta, ...habituales])],
  }
}

// ─── Carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md) ───

// Mientras una carga asistida está en revisión o cargando, la carga manual
// espera: las líneas de la Recepción tienen un solo origen a la vez.
async function rechazarSiHayCargaAsistida(recepcionId: number) {
  const activa = await getSesionActivaDeRecepcion(recepcionId)
  if (activa) {
    throw new ValidationError(
      `La Recepción tiene una carga asistida en curso (${activa.codigo}): termínela o descártela antes de usar la carga manual`,
    )
  }
}

export function paraMotor(recepcion: Awaited<ReturnType<typeof obtenerRecepcion>>): RecepcionParaMotor {
  return {
    id: recepcion.id,
    origen: recepcion.origen,
    ordenCompraId: recepcion.ordenCompraId,
    instructivoIds: recepcion.instructivos.map((i) => i.instructivo.id),
    templateCargaId: recepcion.templateCargaId,
    templateCarga: null,
  }
}

// ¿La Recepción admite una carga de líneas? (CARGADA/RECHAZADA y sin pallets)
export async function admiteCarga(recepcion: { id: number; estado: string }) {
  return puedeModificarse(recepcion)
}

// Carga las líneas desde el Excel que FAS generó con lo confirmado en DataNorm
// (Template de sistema en memoria), por el mismo camino que la carga manual:
// el Excel queda como adjunto y el motor crea los pallets (todo o nada). Si el
// motor rechaza, la Recepción queda RECHAZADA, igual que en la carga manual.
export async function cargarExcelAsistido(
  recepcionId: number,
  archivo: { nombre: string; datos: Buffer },
  templateLectura: NonNullable<RecepcionParaMotor['templateCarga']>,
  opciones: { aceptarAdvertencias: boolean; userId: string },
) {
  const recepcion = await obtenerRecepcion(recepcionId)
  if (!(await puedeModificarse(recepcion))) {
    throw new ValidationError('La Recepción ya fue procesada y no admite una nueva carga')
  }
  // Evidencia única por sesión (el nombre lleva el código de la sesión): un
  // reintento reutiliza el adjunto ya guardado en vez de crear otro. La cola
  // nunca procesa la misma sesión en paralelo (jobId por sesión).
  const adjunto =
    (await repo.findAdjuntoVigentePorNombre(recepcionId, archivo.nombre)) ??
    (await repo.createAdjunto(
      recepcionId,
      { nombre: archivo.nombre, mime: MIME_XLSX, tamano: archivo.datos.length },
      archivo.datos,
      opciones.userId,
    ))
  try {
    const resultado = await procesarCargaExcel(paraMotor(recepcion), archivo.datos, { ...opciones, templateLectura })
    return { adjunto, resumen: resultado.resumen, recepcion: shapeRecepcion(resultado.recepcion) }
  } catch (err) {
    await repo.marcarRechazada(recepcionId)
    throw err
  }
}

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
