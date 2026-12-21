import type { TipoEntidad } from '@prisma/client'
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import { validarRutChileno } from '../../../shared/rut-validator.js'
import * as repo from './embarques.repository.js'
import * as prefijosService from '../../config/prefijos-codigo/prefijos-codigo.service.js'
import * as aglAdapter from './agl360.adapter.js'
import * as integracionesRepo from '../../config/integraciones/integraciones.repository.js'
import * as templatesCargaRepo from '../../config/templates-carga/templates-carga.repository.js'
import { generarFormatoBase } from '../../config/templates-carga/templates-carga.excel.js'
import { construirGuiaFormatoPackingList } from './embarques.packing-list-formato.js'
import {
  reconciliarPackingList,
  type EsAgrosanEmisor,
  type EntidadEmisorEmbarque,
  type MensajeEmisorNoEncontrado,
} from './embarques.packing-list.motor.js'
import { generarPackingListExcel } from './embarques.packing-list-emision.js'
import { getEmpresaParaDocumento } from '../../documentos/documentos.repository.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import * as dteService from '../../finanzas/facturacion/dte-emitidos.service.js'
import * as dteRepo from '../../finanzas/facturacion/dte-emitidos.repository.js'
import { mapEmbarqueAGuiaDespacho, type EmbarqueGuiaLineaMapeo } from '../../finanzas/facturacion/mappers/embarque-guia-despacho.mapper.js'
import type { EmitirGuiaDespachoInput } from './embarques.schema.js'
import type { ResultadoIntentoReserva } from './embarques.repository.js'
import type { DatosReservaManualInput, DatosReservaBaseInput, DatosInstructivoInput, InstructivoHijoUpdateInput, EmbarqueCreateInput, DatosContenedorInput, DatosComercialesInput } from './embarques.types.js'
import * as nvRepo from '../notas-venta/notas-venta.repository.js'
import type { AglWebhookConfirmarBody } from './embarques.schema.js'
import type { SolicitudAglPayload } from './agl360.adapter.js'
import { obtenerConfigDespacho } from '../../config/empresas/despacho.js'

const CODIGO_INTEGRACION_AGL = 'AGL360'

// Resuelve el modo de reserva de un Gestor Logístico (2026-09-07, ventas.md
// §4.3 — generaliza el hardcode a AGL360): "automático" solo si tiene una
// Integración activa vinculada Y esa Integración tiene un adapter real. Hoy
// el único adapter real es AGL360 (agl360.adapter.ts) — un gestor vinculado
// a cualquier otro código, o sin Integración vinculada, cae a manual (YAGNI,
// mismo criterio que el adapter DTE en CLAUDE.md: no se construye un
// dispatcher genérico multi-adapter mientras solo exista uno).
async function resolverModoAutomatico(gestorLogisticoId: number): Promise<boolean> {
  const integracion = await integracionesRepo.getIntegracionActivaPorGestorLogistico(gestorLogisticoId)
  return integracion?.codigo === CODIGO_INTEGRACION_AGL
}

// Estado combinado del listado (2026-09-30): "efectivamente despachado" pisa
// al estado de reserva, mismo criterio que requireEmbarqueDespachado en
// cobranza/facturación (despachadoEn != null && despachoAnuladoEn == null).
function resolverEstadoListado(e: { estadoReserva: string; despachadoEn: Date | null; despachoAnuladoEn: Date | null; eliminadoEn: Date | null }): string {
  // Eliminado pisa a todo (2026-12-10): solo vista en pantalla.
  if (e.eliminadoEn != null) return 'ELIMINADO'
  if (e.despachadoEn != null) return e.despachoAnuladoEn != null ? 'DESPACHO_ANULADO' : 'DESPACHADO'
  return e.estadoReserva
}

export async function listarEmbarques(
  page: number,
  limit: number,
  notaVentaId?: number,
  estado?: repo.EstadoListadoEmbarque[],
  sort?: string,
  temporadaId?: number,
  especieId?: number,
  q?: string,
  incluirEliminados = false,
) {
  const { data, total } = await repo.listEmbarques(page, limit, notaVentaId, estado, sort, temporadaId, especieId, q, incluirEliminados)
  const conEstado = data.map((e) => ({ ...e, estadoListado: resolverEstadoListado(e) }))
  return { data: conEstado, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// GET de la pantalla (2026-12-10): con incluirEliminado devuelve también un
// Embarque eliminado, que la UI muestra en solo lectura. Las mutaciones siguen
// usando obtenerEmbarque (404 si está eliminado).
export async function obtenerEmbarqueParaVista(id: number, incluirEliminado: boolean) {
  const embarque = await repo.getEmbarqueById(id, incluirEliminado)
  if (!embarque) throw new NotFoundError('Embarque', String(id))
  return embarque
}

export async function obtenerEmbarque(id: number) {
  const embarque = await repo.getEmbarqueById(id)
  if (!embarque) throw new NotFoundError('Embarque', String(id))
  return embarque
}

// Arma el payload y llama al adapter — usado tanto al generar el Embarque
// como en el reintento manual. No toca la base de datos (eso lo hace la
// transacción del repositorio que invoca esto como `procesarReserva`).
//
// referenciaFas determinista, no un UUID aleatorio (IMP-QA-R1-012, QA ronda
// 2 + arbitraje): si una llamada anterior queda en estado incierto (timeout,
// o AGL360 acepta pero el guardado local falla justo después), un reintento
// para el MISMO Cierre debe mandar la MISMA referencia — el contrato exige
// que AGL360 deduplique por ella en vez de crear una segunda reserva (y de
// hecho eso es lo que documenta Docs/api-solicitudes.md: `referencia_externa`
// única por cuenta de servicio, reintento devuelve 200 con la existente).
//
// Payload real (2026-09-07, Docs/api-solicitudes.md) — reemplaza el payload
// de texto libre armado antes de tener la definición: los IDs de AGL360 se
// resuelven vía el mantenedor de Integraciones (Configuración →
// Integraciones, código 'AGL360'), nunca hardcodeados ni derivados de texto.
// referenciaFas por-embarque (2026-09-28): antes era `AGL-{empresa}-{nvId}`,
// pero al generar varios Embarques por Cierre eso colisionaba con el índice
// único de SolicitudReserva. Ahora deriva del numeroInstructivo (único por
// Embarque), sigue siendo determinista (IMP-QA-R1-012) y estable entre
// reintentos del mismo Embarque.
function referenciaFasDe(numeroInstructivo: string): string {
  return `AGL-${getEmpresaIdActual()!}-${numeroInstructivo}`
}

async function intentarReservaAgl(
  notaVentaId: number,
  referenciaFas: string,
  datosContenedor?: DatosContenedorInput,
  // Destino/consignatario oficiales del Embarque (2026-12-07). `undefined` = el
  // Embarque aún no existe (generación inicial) → se usan los del Cierre, que
  // son justamente los valores que el Embarque copiará al crearse.
  oficialesEmbarque?: { puertoDestinoId: number | null; consignatarioId: number | null },
): Promise<ResultadoIntentoReserva> {
  const nv = await repo.getNotaVentaParaReserva(notaVentaId)
  if (!nv) return { ok: false, error: 'El Cierre Comercial ya no existe' }

  const idCliente = await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdCliente', {
    maestro: 'ENTIDAD',
    maestroId: nv.clienteId,
  })
  if (!idCliente) {
    return { ok: false, error: 'El Cliente de este Cierre Comercial no tiene un ID de AGL360 configurado (Configuración → Integraciones)' }
  }
  const idTipoEmbarque = await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdTipoEmbarque', {
    maestro: 'TIPO_EMBARQUE',
    maestroId: nv.tipoEmbarqueId,
  })
  if (!idTipoEmbarque) {
    return { ok: false, error: 'El Tipo de Embarque de este Cierre Comercial no tiene un ID de AGL360 configurado (Configuración → Integraciones)' }
  }

  const consignatarioId = oficialesEmbarque ? oficialesEmbarque.consignatarioId : nv.consignatarioId
  const idConsignee = consignatarioId
    ? await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdConsignee', { maestro: 'ENTIDAD', maestroId: consignatarioId })
    : null
  const puertoDestinoId = oficialesEmbarque ? oficialesEmbarque.puertoDestinoId : nv.puertoDestinoId
  const idPod = puertoDestinoId
    ? await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdPod', { maestro: 'PUERTO', maestroId: puertoDestinoId })
    : null

  // idProducto: solo si todas las líneas del Cierre comparten la misma
  // especie — AGL360 acepta un único producto por solicitud y una NV puede
  // mezclar especies en su detalle (decisión de negocio, 2026-09-07).
  // idTipoContenedor (2026-11-26): el Tipo de Contenedor del Embarque traducido
  // vía Integraciones (maestro TIPO_CONTENEDOR). Opcional en AGL360 — si no
  // está mapeado no se envía (no bloquea la reserva).
  const idTipoContenedor = datosContenedor?.tipoContenedorId
    ? await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdTipoContenedor', {
        maestro: 'TIPO_CONTENEDOR',
        maestroId: datosContenedor.tipoContenedorId,
      })
    : null

  const especiesUnicas = [...new Set(nv.detalles.map((d) => d.especieId))]
  const idProducto = especiesUnicas.length === 1
    ? await integracionesRepo.getValorParametro(CODIGO_INTEGRACION_AGL, 'IdProducto', { maestro: 'ESPECIE', maestroId: especiesUnicas[0] })
    : null

  const payloadEnviado: SolicitudAglPayload = {
    referencia_externa: referenciaFas,
    idCliente: Number(idCliente),
    fechaSolicitud: new Date().toISOString().slice(0, 10),
    idTipoEmbarque: Number(idTipoEmbarque),
    // 1 contenedor = 1 Embarque = 1 solicitud (decisión de negocio, 2026-09-07).
    cantidadServicios: 1,
    ...(idConsignee ? { idConsignee: Number(idConsignee) } : {}),
    ...(idPod ? { idPod: Number(idPod) } : {}),
    ...(idProducto ? { idProducto: Number(idProducto) } : {}),
    ...(idTipoContenedor ? { idTipoContenedor: Number(idTipoContenedor) } : {}),
    ...(datosContenedor?.temperatura != null ? { temperatura: datosContenedor.temperatura } : {}),
    ...(datosContenedor?.cbm != null ? { cbm: datosContenedor.cbm } : {}),
    observaciones: `Cierre Comercial folio ${nv.folio} — generado desde FAS`,
  }

  const resultado = await aglAdapter.crearSolicitud(payloadEnviado)
  if (!resultado.ok) return { ok: false, error: resultado.error }
  return { ok: true, referenciaFas, payloadEnviado, payloadRespuesta: resultado.payloadRespuesta ?? null }
}

// numeroInstructivo ya no se ingresa manualmente (2026-08-13, ventas.md R10
// — supersesión): se calcula como {prefijo del Tipo de Embarque}{folio de la
// NV, con el padding de dígitos configurado en Configuración → Prefijos}.
//
// Solicitud de Reserva (2026-09-05, ventas.md §4.3): generar el Embarque
// intenta primero reservar espacio con AGL360 — SIEMPRE se intenta
// (IMP-QA-R1-013, QA ronda 1: `forzarSinReserva` ya no salta el intento, un
// llamado directo a la API no puede evitarlo). Si falla, `forzarSinReserva`
// decide qué hacer: `false` aborta por completo (nada se crea, el frontend
// ofrece el diálogo "¿generar sin reserva?"); `true` crea el Embarque igual,
// en PENDIENTE. El lock + la transacción completa viven en
// repo.generarEmbarqueTransaccional (IMP-QA-R1-012).
// Estimación de contenedores (2026-09-28): total de pallets del Cierre = Σ
// techo(cajas / cajas por pallet) de sus líneas; contenedores sugeridos =
// techo(pallets / 20). Es solo una sugerencia editable en el diálogo — el
// usuario confirma cuántas reservas/embarques generar.
export const PALLETS_POR_CONTENEDOR = 20
export async function estimarContenedores(notaVentaId: number) {
  const notaVenta = await repo.getNotaVenta(notaVentaId)
  if (!notaVenta) throw new ValidationError('El Cierre Comercial seleccionado no existe')
  const detalles = await repo.getDetallesCajasCierre(notaVentaId)
  let totalPallets = 0
  for (const d of detalles) {
    if (d.cajasPorPallet > 0) totalPallets += Math.ceil(d.cajas / d.cajasPorPallet)
  }
  const contenedoresSugeridos = Math.max(1, Math.ceil(totalPallets / PALLETS_POR_CONTENEDOR))
  return { totalPallets, contenedoresSugeridos, palletsPorContenedor: PALLETS_POR_CONTENEDOR }
}

// Genera `cantidad` Embarques para un Cierre (uno por contenedor), cada uno con
// su propia Solicitud de Reserva. Los folios son correlativos secuenciales por
// prefijo (Tipo de Embarque): el Cierre 1 puede generar los embarques 1,2,3 y
// el Cierre 2 los 4,5 (2026-09-28, decisión de negocio Christian). Cada embarque
// se crea en su propia transacción; si uno falla, los anteriores quedan creados
// (se informa cuántos se generaron) — mismo criterio de "reintentar el resto".
export async function generarEmbarquesMultiples(
  body: EmbarqueCreateInput & { cantidad: number },
  creadoPor: string,
) {
  const notaVenta = await repo.getNotaVenta(body.notaVentaId)
  if (!notaVenta) throw new ValidationError('El Cierre Comercial seleccionado no existe')

  // La Solicitud de Reserva solo aplica a tipos de embarque que la requieren
  // (Aéreo/Marítimo). Para Terrestre (requiereReserva=false) el Embarque se crea
  // sin intentar el booking AGL360 ni registrar SolicitudReserva (2026-10-08).
  const requiereReserva = notaVenta.tipoEmbarque?.requiereReserva ?? false

  const gestor = await repo.getGestorLogistico(body.gestorLogisticoId)
  if (!gestor) throw new ValidationError('El Gestor Logístico seleccionado no existe o está inactivo')
  if (!gestor.tipos.includes('GESTOR_LOGISTICO')) {
    throw new ValidationError('La entidad seleccionada no tiene tipo Gestor Logístico')
  }

  const prefijoConfig = await prefijosService.obtenerPrefijoEmbarque(notaVenta.tipoEmbarqueId)
  if (!prefijoConfig) {
    throw new ValidationError(
      'No hay un prefijo configurado para el Tipo de Embarque de este Cierre Comercial. Configúralo en Configuración → Prefijos antes de generar el Embarque.',
    )
  }

  const cantidad = Math.floor(body.cantidad)
  if (!Number.isFinite(cantidad) || cantidad < 1) throw new ValidationError('La cantidad de contenedores debe ser al menos 1')
  if (cantidad > 100) throw new ValidationError('La cantidad de contenedores es demasiado alta (máximo 100)')

  // Información base por contenedor (2026-09-30): si viene, debe traer
  // exactamente un elemento por contenedor a crear — el frontend ya resolvió
  // la opción "mismo valor para todos" replicando el mismo objeto.
  if (body.contenedores && body.contenedores.length !== cantidad) {
    throw new ValidationError(`Los datos por contenedor (${body.contenedores.length}) no calzan con la cantidad de contenedores (${cantidad})`)
  }
  const tipoContenedorIds = [...new Set((body.contenedores ?? []).map((c) => c.tipoContenedorId).filter((v): v is number => v != null))]
  if (tipoContenedorIds.length > 0) {
    const validos = await Promise.all(tipoContenedorIds.map((id) => repo.getTipoContenedorVigente(id)))
    const invalido = tipoContenedorIds.find((_, i) => !validos[i])
    if (invalido != null) throw new ValidationError('El Tipo de Contenedor seleccionado no existe o está bloqueado')
  }

  const modoAutomatico = await resolverModoAutomatico(body.gestorLogisticoId)

  // El correlativo se calcula y reserva DENTRO de cada transacción, bajo el
  // lock de prefijo (FAS-DEV-QA-R2-006) — no se precalcula acá para no arriesgar
  // números duplicados entre Cierres concurrentes del mismo prefijo. La
  // referenciaFas de la reserva se arma con el número ya asignado en la tx.
  //
  // Éxito parcial resumible (FAS-DEV-QA-R3-009): si la reserva automática de un
  // contenedor falla (y no es forzado), se CORTA el loop y se devuelven los ya
  // creados con `aglFallo: true`, en vez de abortar con 502 ocultando los
  // éxitos. El caller (frontend) reintenta SOLO los faltantes (N − creados) con
  // `forzarSinReserva`, así nunca se supera la cantidad pedida.
  const embarques = []
  let aglFallo = false
  for (let i = 1; i <= cantidad; i++) {
    const datosContenedor: DatosContenedorInput | undefined = body.contenedores?.[i - 1]
    try {
      const embarque = await repo.generarEmbarqueTransaccional(
        body.notaVentaId,
        prefijoConfig.prefijo,
        prefijoConfig.digitos,
        body.gestorLogisticoId,
        creadoPor,
        body.forzarSinReserva ?? false,
        modoAutomatico,
        requiereReserva,
        (numeroInstructivo) => intentarReservaAgl(body.notaVentaId, referenciaFasDe(numeroInstructivo), datosContenedor),
        datosContenedor,
      )
      embarques.push(embarque)
    } catch (e) {
      if (e instanceof repo.IntegracionAglFallidaError && !(body.forzarSinReserva ?? false)) {
        aglFallo = true
        break
      }
      throw e
    }
  }
  return { embarques, creados: embarques.length, aglFallo }
}

export async function generarEmbarque(body: EmbarqueCreateInput, creadoPor: string) {
  const { embarques, aglFallo } = await generarEmbarquesMultiples({ ...body, cantidad: 1 }, creadoPor)
  // La ruta singular conserva su contrato original (FAS-DEV-QA-R4-012): si la
  // reserva automática falló y no se creó el Embarque, relanza la falla de
  // integración (→ 502) en vez de devolver un recurso inexistente. El flujo
  // múltiple, en cambio, informa el éxito parcial con `aglFallo`.
  if (aglFallo || embarques.length === 0) {
    throw new repo.IntegracionAglFallidaError('No se pudo enviar la Solicitud de Reserva a AGL360')
  }
  return embarques[0]
}

// Reintento manual (pestaña "Solicitud de Reserva" de un Embarque ya
// PENDIENTE) — mismo intento de integración que generarEmbarque, pero sobre
// un Embarque que ya existe en vez de crear uno nuevo. Solo aplica a
// gestores con integración automática — un Embarque `reservaManual` no tiene
// nada que reintentar (repo.solicitarReservaTransaccional también lo valida
// bajo lock, esto es el pre-check amigable).
//
// IMP-QA-R1-016 (QA ronda 1): re-resuelve `modoAutomatico` en cada reintento
// en vez de asumirlo — la integración del gestor pudo desactivarse o
// desvincularse entre el fallo inicial y este reintento. `gestorLogisticoId`
// nulo (Embarque legacy, IMP-QA-R1-014) también cae a "no automático".
export async function solicitarReservaParaEmbarque(embarqueId: number, creadoPor: string) {
  const embarque = await obtenerEmbarque(embarqueId)
  if (embarque.estadoReserva !== 'PENDIENTE') {
    throw new ValidationError('Este Embarque ya tiene una Solicitud de Reserva enviada')
  }
  // El tipo de embarque debe requerir reserva (Aéreo/Marítimo). Terrestre no
  // reserva espacio logístico (2026-10-08).
  const nv = await repo.getNotaVenta(embarque.notaVentaId)
  if (!nv?.tipoEmbarque?.requiereReserva) {
    throw new ValidationError('El tipo de embarque de este Cierre no requiere Solicitud de Reserva')
  }
  if (embarque.reservaManual) {
    throw new ValidationError('Este Embarque está en modo de reserva manual — ingresa los datos de booking directamente')
  }

  const modoAutomatico = embarque.gestorLogisticoId ? await resolverModoAutomatico(embarque.gestorLogisticoId) : false
  if (!modoAutomatico) {
    throw new ValidationError(
      'Este Embarque ya no tiene un Gestor Logístico con integración automática activa — usa "Dejar Manual" para ingresar los datos a mano',
    )
  }

  return repo.solicitarReservaTransaccional(
    embarqueId,
    creadoPor,
    // El reintento manda la información base ya guardada en el Embarque
    // (temperatura/CBM/Tipo de Contenedor), igual que la generación inicial.
    () => intentarReservaAgl(embarque.notaVentaId, referenciaFasDe(embarque.numeroInstructivo), {
      temperatura: embarque.temperatura,
      cbm: embarque.cbm,
      tipoContenedorId: embarque.tipoContenedorId,
    }, { puertoDestinoId: embarque.puertoDestinoId, consignatarioId: embarque.consignatarioId }),
  )
}

// "Dejar Manual" (2026-09-07, ventas.md §4.3) — desde un Embarque PENDIENTE,
// abandona el camino automático (si lo había) y habilita el tipeo directo
// de los datos de booking. `actualizadoPor` (IMP-QA-R1-017, QA ronda 1):
// auditoría estándar de la convención global (CLAUDE.md §5).
export async function dejarReservaManual(embarqueId: number, actualizadoPor: string) {
  return repo.marcarReservaManualTransaccional(embarqueId, actualizadoPor)
}

// Guarda los datos de booking manual — exige reservaManual=true (ver
// repo.guardarDatosReservaManual). CONFIRMADA en cuanto se guarda.
export async function guardarDatosReservaManual(embarqueId: number, datos: DatosReservaManualInput, actualizadoPor: string) {
  return repo.guardarDatosReservaManual(embarqueId, datos, actualizadoPor)
}

// Sello/precinto del contenedor — editable en ambos modos (manual y AGL360).
export async function actualizarSelloContenedor(embarqueId: number, numeroSello: string | null, actualizadoPor: string) {
  return repo.actualizarSelloContenedor(embarqueId, numeroSello, actualizadoPor)
}

// Información base de la reserva (2026-09-28) — datos propios del Embarque.
export async function guardarDatosReservaBase(embarqueId: number, datos: DatosReservaBaseInput, actualizadoPor: string) {
  if (datos.tipoContenedorId != null) {
    const tipoContenedor = await repo.getTipoContenedorVigente(datos.tipoContenedorId)
    if (!tipoContenedor) throw new ValidationError('El Tipo de Contenedor seleccionado no existe o está bloqueado')
  }
  const embarque = await obtenerEmbarque(embarqueId)
  // País/Puerto de destino van al bloque Aduana del DTE 110: con la factura ya
  // timbrada no se cambian (habría que anularla primero).
  const cambiaDestino =
    (datos.paisDestinoId !== undefined && datos.paisDestinoId !== embarque.paisDestinoId) ||
    (datos.puertoDestinoId !== undefined && datos.puertoDestinoId !== embarque.puertoDestinoId)
  if (cambiaDestino && (await repo.tieneFacturaExportacionTimbrada(embarqueId))) {
    throw new ValidationError(
      'Este Embarque ya tiene una Factura de Exportación timbrada: el País y Puerto de Destino ya están en el DTE. Anula la factura para poder cambiarlos.',
    )
  }
  if (datos.paisDestinoId != null) {
    const pais = await repo.getPaisPorId(datos.paisDestinoId)
    if (!pais) throw new ValidationError('El País de Destino seleccionado no existe o está bloqueado')
  }
  if (datos.puertoDestinoId != null) {
    const puerto = await repo.getPuertoConPais(datos.puertoDestinoId)
    if (!puerto) throw new ValidationError('El Puerto de Destino seleccionado no existe o está bloqueado')
    // El puerto debe pertenecer al país de destino vigente (el enviado o el ya guardado).
    const paisVigente = datos.paisDestinoId ?? embarque.paisDestinoId
    if (paisVigente != null && puerto.paisId !== paisVigente) {
      throw new ValidationError('El Puerto de Destino no pertenece al País de Destino del Embarque')
    }
  } else if (datos.paisDestinoId != null && datos.puertoDestinoId === undefined && embarque.puertoDestinoId != null) {
    // Cambió el país sin indicar puerto: el puerto vigente debe seguir siendo de ese país.
    const puerto = await repo.getPuertoConPais(embarque.puertoDestinoId)
    if (puerto && puerto.paisId !== datos.paisDestinoId) {
      throw new ValidationError('El Puerto de Destino actual no pertenece al nuevo País de Destino — selecciona un puerto de ese país')
    }
  }
  return repo.guardarDatosReservaBase(embarqueId, datos, actualizadoPor)
}

// ─── Partes y condiciones comerciales (2026-12-07) ────────────────────────
// Heredadas del Cierre al generar el Embarque y editables acá aunque el Cierre
// esté cerrado o bloqueado por R4 (en el Cierre pueden quedar "A la orden" /
// "Por definir"). Mismas reglas que el Cierre: tipos de entidad, Notify/
// Consignatario del cliente (el propio cliente con ese tipo o una relación de
// su ficha) y maestros vigentes. Solo se valida lo que cambia, para no dejar
// ineditables Embarques con datos previos a una regla.
async function validarParteDelCliente(
  clienteId: number,
  clienteTipos: string[],
  entidadId: number,
  rol: 'NOTIFY' | 'CONSIGNATARIO',
) {
  const label = rol === 'NOTIFY' ? 'Notify' : 'Consignatario'
  const [entidad] = await nvRepo.getEntidadTipos([entidadId])
  if (!entidad) throw new ValidationError(`El ${label} seleccionado no existe o está inactivo`)
  if (!entidad.tipos.includes(rol)) throw new ValidationError(`La entidad seleccionada como ${label} no tiene tipo ${label}`)
  if (entidadId === clienteId && clienteTipos.includes(rol)) return
  if (entidadId !== clienteId && (await nvRepo.esRelacionDeCliente(clienteId, entidadId, rol))) return
  throw new ValidationError(`El ${label} seleccionado no está asociado al cliente del Cierre (revisa la ficha del cliente)`)
}

export async function getOpcionesComerciales(embarqueId: number) {
  const embarque = await obtenerEmbarque(embarqueId)
  return repo.getOpcionesComerciales(embarque.notaVenta.clienteId)
}

export async function guardarDatosComerciales(embarqueId: number, datos: DatosComercialesInput, actualizadoPor: string) {
  const embarque = await obtenerEmbarque(embarqueId)
  const cambia = <K extends keyof DatosComercialesInput>(k: K) =>
    datos[k] !== undefined && datos[k] !== null && datos[k] !== (embarque as Record<string, unknown>)[k]

  if (cambia('exportadorId')) {
    const [exportador] = await nvRepo.getEntidadTipos([datos.exportadorId!])
    if (!exportador) throw new ValidationError('El Exportador seleccionado no existe o está inactivo')
    if (!exportador.tipos.includes('EXPORTADORA')) throw new ValidationError('La entidad seleccionada como Exportador no tiene tipo Exportador')
  }
  if (cambia('notifyId') || cambia('consignatarioId')) {
    const clienteId = embarque.notaVenta.clienteId
    const [cliente] = await nvRepo.getEntidadTipos([clienteId])
    const tiposCliente = cliente?.tipos ?? []
    if (cambia('notifyId')) await validarParteDelCliente(clienteId, tiposCliente, datos.notifyId!, 'NOTIFY')
    if (cambia('consignatarioId')) await validarParteDelCliente(clienteId, tiposCliente, datos.consignatarioId!, 'CONSIGNATARIO')
  }
  // Cláusula y Modalidad van al bloque Aduana del DTE 110: con la factura ya
  // timbrada no se cambian (habría que anularla primero).
  const cambiaAduana = (['clausulaVentaId', 'modalidadVentaId'] as const).some(
    (k) => datos[k] !== undefined && datos[k] !== (embarque as Record<string, unknown>)[k],
  )
  if (cambiaAduana && (await repo.tieneFacturaExportacionTimbrada(embarqueId))) {
    throw new ValidationError(
      'Este Embarque ya tiene una Factura de Exportación timbrada: la Cláusula y la Modalidad de Venta ya están en el DTE. Anula la factura para poder cambiarlas.',
    )
  }
  if (cambia('clausulaVentaId') && !(await nvRepo.getClausulaVenta(datos.clausulaVentaId!))) {
    throw new ValidationError('La Cláusula de Venta (Incoterm) seleccionada no existe o está bloqueada')
  }
  if (cambia('modalidadVentaId') && !(await nvRepo.getParametro(datos.modalidadVentaId!, 'MODALIDAD_VENTA'))) {
    throw new ValidationError('La Modalidad de Venta seleccionada no existe o está bloqueada')
  }
  if (cambia('tipoFleteId') && !(await nvRepo.getParametro(datos.tipoFleteId!, 'TIPO_FLETE'))) {
    throw new ValidationError('El Tipo de Flete seleccionado no existe o está bloqueado')
  }
  return repo.guardarDatosComerciales(embarqueId, datos, actualizadoPor)
}

// ─── Instructivo de Embarque (2026-09-21, ventas.md R11) ───────────────────

async function validarEntidadDeTipo(id: number, tipo: TipoEntidad, etiqueta: string) {
  const entidad = await repo.getEntidadConTipos(id)
  if (!entidad) throw new ValidationError(`${etiqueta} seleccionado no existe o está inactivo`)
  if (!entidad.tipos.includes(tipo)) {
    throw new ValidationError(`La entidad seleccionada no tiene tipo ${etiqueta}`)
  }
}

// Datos compartidos del Instructivo (puerto de zarpe, voyage, depósito,
// AWB/BL, cutoff, tipo de bultos, agente de aduana, embarcador, naviera) —
// independiente de reservaManual, editable siempre desde la pestaña "Generar
// Instructivos".
export async function guardarDatosInstructivo(embarqueId: number, datos: DatosInstructivoInput, actualizadoPor: string) {
  await obtenerEmbarque(embarqueId)
  if (datos.puertoZarpeId != null) {
    const puerto = await repo.getPuertoPorId(datos.puertoZarpeId)
    if (!puerto) throw new ValidationError('El Puerto de Zarpe seleccionado no existe')
  }
  if (datos.agenteAduanaId != null) await validarEntidadDeTipo(datos.agenteAduanaId, 'AGENTE_ADUANA', 'Agente de Aduana')
  if (datos.embarcadorId != null) await validarEntidadDeTipo(datos.embarcadorId, 'COMPANIA_EMBARQUE', 'Embarcador')
  if (datos.navieraId != null) await validarEntidadDeTipo(datos.navieraId, 'NAVIERA', 'Naviera')

  return repo.guardarDatosInstructivo(embarqueId, datos, actualizadoPor)
}

export async function listarInstructivosHijos(embarqueId: number) {
  await obtenerEmbarque(embarqueId)
  return repo.listInstructivosHijos(embarqueId)
}

// Botón explícito "Generar Instructivos" (decisión de negocio, Christian,
// 2026-09-21) — deriva/sincroniza los InstructivoHijo desde los pallets ya
// reservados al Embarque, agrupando por Planta. No se recalcula
// automáticamente al reservar/desvincular pallets.
export async function generarInstructivosHijos(embarqueId: number, actualizadoPor: string) {
  await obtenerEmbarque(embarqueId)
  return repo.generarInstructivosHijos(embarqueId, actualizadoPor)
}

export async function actualizarInstructivoHijo(
  embarqueId: number,
  instructivoId: number,
  datos: InstructivoHijoUpdateInput,
  actualizadoPor: string,
) {
  await obtenerEmbarque(embarqueId)
  return repo.updateInstructivoHijo(embarqueId, instructivoId, datos, actualizadoPor)
}

// ─── Webhook AGL360 (confirmación) ──────────────────────────────────────────

// Contrato real (Docs/webhook-fas.md): AGL360 reintenta hasta 5 veces con
// esperas crecientes si no recibe un 2xx — el endpoint debe ser idempotente
// ante la MISMA notificación repetida (mismo idOrdenServicio). Se distingue
// de una notificación genuinamente distinta para la misma Solicitud de
// Reserva (no debería pasar por el flujo de negocio actual — 1 Cierre = a lo
// más 1 Orden — pero si pasara, es una anomalía real, no un reintento).
export async function confirmarSolicitudDesdeWebhook(body: AglWebhookConfirmarBody) {
  const solicitud = await repo.getSolicitudPorReferencia(body.referencia_externa)
  if (!solicitud) {
    // 409, no 404 (IMP-QA-R1-012, QA ronda 1): si AGL360 confirmara en el
    // mismo instante en que acepta la solicitud, el webhook podría llegar
    // antes de que termine nuestra transacción local de creación — un 409
    // (reintentable) le indica a AGL360 que reintente en vez de descartar la
    // confirmación como si la referencia nunca fuera a existir.
    throw new ConflictError(`No se encontró la Solicitud de Reserva "${body.referencia_externa}" — si se acaba de enviar, reintenta en unos segundos`)
  }

  if (solicitud.confirmadoEn) {
    // Reintento de la MISMA notificación (mismo idOrdenServicio): no-op,
    // 2xx sin volver a escribir nada — exactamente lo que pide
    // Docs/webhook-fas.md ("no debe duplicar efectos").
    if (solicitud.idOrdenServicioAgl === body.idOrdenServicio) return
    // idOrdenServicio DISTINTO para una Solicitud ya confirmada: el flujo de
    // negocio actual asume 1 Solicitud -> 1 Orden, así que esto es una
    // anomalía (¿AGL360 recreó la orden?) y no un reintento — se rechaza en
    // vez de pisar silenciosamente el registro anterior.
    throw new ConflictError(
      `Esta Solicitud de Reserva ya fue confirmada con otra Orden de Servicio (#${solicitud.idOrdenServicioAgl}) — no se puede confirmar de nuevo con #${body.idOrdenServicio}`,
    )
  }

  await repo.confirmarSolicitud(solicitud.id, solicitud.embarqueId, {
    idOrdenServicioAgl: body.idOrdenServicio,
    idSolicitudServicioAgl: body.idSolicitudServicio,
    estadoOrdenAgl: body.estadoOrden,
    payloadRespuesta: body,
  })
}

// ─── Seleccionar Pallets (ventas.md R8/R9) ──────────────────────────────────
//
// EP-QA-003 (confirmarDespacho() no exigía reconciliación contra Packing
// List, compras.md §9.3) CERRADA 2026-09-22 — ver subirPackingList() más
// abajo y el gate en repo.confirmarDespacho.
//
// EP-QA-004 (reservar pallets no generaba InstructivoHijo) CERRADA
// 2026-09-21: la generación es un botón explícito ("Generar Instructivos" en
// el detalle del Embarque, decisión de negocio Christian) en vez de un
// recompute automático al reservar/desvincular — ver
// generarInstructivosHijos más abajo.

// Pallets sin reservar que calzan con el detalle de la NV de este Embarque —
// candidatos para el paso "Seleccionar Pallets" (solo catálogo, sin tope de
// cantidad — decisión de negocio, Christian, 2026-09-02).
export async function listarPalletsDisponibles(embarqueId: number) {
  const embarque = await obtenerEmbarque(embarqueId)
  const notaVenta = await repo.getNotaVentaConDetalle(embarque.notaVentaId)
  if (!notaVenta) throw new ValidationError('El Cierre Comercial de este Embarque ya no existe')
  return repo.getPalletsDisponibles(notaVenta.detalles)
}

// Reclamo atómico en el repositorio (reservarPalletsEnEmbarque) es la
// defensa real contra dos Embarques reservando el mismo pallet a la vez; acá
// solo se valida existencia del Embarque y que las líneas calcen con el
// detalle de la NV (pre-check, mismo criterio que el motor de Recepción).
// Agregar pallets se permite incluso con el Embarque ya despachado
// (decisión de negocio, Christian) — solo desvincular queda bloqueado.
export async function agregarPallets(embarqueId: number, palletIds: number[]) {
  const embarque = await obtenerEmbarque(embarqueId)
  const unicos = Array.from(new Set(palletIds))
  const notaVenta = await repo.getNotaVentaConDetalle(embarque.notaVentaId)
  if (!notaVenta) throw new ValidationError('El Cierre Comercial de este Embarque ya no existe')

  const disponibles = await repo.getPalletsDisponibles(notaVenta.detalles)
  const disponiblesIds = new Set(disponibles.map((p) => p.id))
  const fueraDeAlcance = unicos.filter((id) => !disponiblesIds.has(id))
  if (fueraDeAlcance.length > 0) {
    throw new ValidationError(
      `Uno o más pallets no están disponibles, no calzan con el detalle de este Cierre Comercial o su calidad no está permitida: ${fueraDeAlcance.join(', ')}`,
    )
  }

  await repo.reservarPalletsEnEmbarque(unicos, embarqueId, notaVenta.detalles)
  return repo.getEmbarqueById(embarqueId)
}

export async function quitarPallet(embarqueId: number, palletId: number) {
  const resultado = await repo.desvincularPallet(embarqueId, palletId)
  if (resultado === 'NO_ENCONTRADO') {
    await obtenerEmbarque(embarqueId) // 404 si el Embarque ya no existe
    throw new NotFoundError('Pallet reservado a este Embarque', String(palletId))
  }
  if (resultado === 'DESPACHADO') {
    throw new ConflictError('No se puede desvincular un pallet de un Embarque ya despachado')
  }
  return repo.getEmbarqueById(embarqueId)
}

// Modo de despacho RECEPCION (2026-12-20, empresas.md "Fase 2"): la empresa no
// emite Guía de Despacho desde el Embarque; queda desactivada.
async function exigirGuiaHabilitada() {
  if ((await obtenerConfigDespacho()).modo === 'RECEPCION') {
    throw new ValidationError('Esta empresa despacha con los datos de la Recepción: la Guía de Despacho del Embarque está desactivada')
  }
}

// ─── Despachar ───────────────────────────────────────────────────────────────

export async function confirmarDespacho(embarqueId: number, userId: string) {
  const resultado = await repo.confirmarDespacho(embarqueId, userId, await obtenerConfigDespacho())
  if (typeof resultado === 'object' && resultado !== null && 'error' in resultado) {
    const lista = resultado.faltantes.slice(0, 20).join('; ')
    const mas = resultado.faltantes.length > 20 ? ` y ${resultado.faltantes.length - 20} más` : ''
    throw new ValidationError(
      `Faltan datos de despacho obligatorios en pallets reservados (quite el pallet del Embarque, complételo en Edición de Stock y vuelva a reservarlo): ${lista}${mas}`,
    )
  }
  if (resultado === 'NO_ENCONTRADO') throw new NotFoundError('Embarque', String(embarqueId))
  if (resultado === 'YA_DESPACHADO') throw new ConflictError('Este Embarque ya fue despachado')
  if (resultado === 'SIN_PALLETS') throw new ValidationError('No se puede despachar un Embarque sin pallets reservados')
  if (resultado === 'SIN_PACKING_LIST') {
    throw new ValidationError('Debes subir y reconciliar el Packing List de este Embarque antes de despachar (compras.md §9.3)')
  }
  if (resultado === 'PACKING_LIST_CON_DISCREPANCIAS') {
    throw new ValidationError('El Packing List cargado tiene discrepancias contra los pallets reservados — corrígelas y vuelve a subirlo antes de despachar')
  }
  if (resultado === 'PACKING_LIST_INCOMPLETO') {
    throw new ValidationError('El Packing List no cubre todos los pallets reservados — falta cargar el/los archivo(s) de los pallets restantes antes de despachar')
  }
  return resultado
}

// "Anular Despacho" (2026-09-22, decisión de negocio Christian) — soft
// delete de la confirmación (repo.anularDespacho): los pallets NO se
// desvinculan, quedan reservados/seleccionados; se borran los
// InstructivoHijo y la reconciliación de Packing List vigente, ambos
// derivados de un despacho que ya no es válido.
export async function anularDespacho(embarqueId: number, userId: string) {
  const resultado = await repo.anularDespacho(embarqueId, userId)
  if (resultado === 'NO_ENCONTRADO') throw new NotFoundError('Embarque', String(embarqueId))
  if (resultado === 'NO_DESPACHADO') throw new ValidationError('Este Embarque no está despachado')
  if (resultado === 'TIENE_RECLAMOS') {
    throw new ValidationError('Este Embarque tiene Reclamos registrados — no se puede anular el despacho')
  }
  if (resultado === 'TIENE_GUIA_TIMBRADA') {
    throw new ValidationError('Este Embarque tiene una Guía de Despacho timbrada (o en proceso) — no se puede anular el despacho')
  }
  if (resultado === 'TIENE_FACTURA_NACIONAL') {
    throw new ValidationError('Este Embarque tiene una Factura Nacional asociada — anúlala primero (o emite la Nota de Crédito si ya está timbrada) antes de anular el despacho')
  }
  return repo.getEmbarqueById(embarqueId)
}

// ─── Packing List (compras.md §9.3, cierra EP-QA-003) ──────────────────────
//
// Reconciliación a nivel de pallet (compras.md §9.3): los N° de Pallet del PL
// deben ser exactamente los reservados al Embarque, y el detalle de cada
// pallet coincidente debe cuadrar contra Stock. No inserta nada — a
// diferencia del motor de Recepción, los pallets ya existen; esto solo
// compara y persiste el resultado (embarques.packing-list.motor.ts). Todo o
// nada a nivel de ARCHIVO (formato/mapeo/maestros abortan sin guardar,
// mismos criterios que Recepción) pero las discrepancias de negocio (Paso
// 1/2) SÍ se guardan como estado DISCREPANCIA — el usuario necesita ver qué
// no cuadró para poder corregirlo y reintentar.
const MIMES_EXCEL_PERMITIDOS = new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
export const MAX_PACKING_LIST_BYTES = 10 * 1024 * 1024 // 10 MB, mismo tope que Recepción

async function validarTemplateCargaPackingList(templateCargaId: number) {
  const template = await templatesCargaRepo.getTemplateCargaById(templateCargaId)
  if (!template) throw new ValidationError('El Template de Carga seleccionado no existe')
  if (template.bloqueado) throw new ValidationError('El Template de Carga seleccionado está bloqueado')
  if (template.tipo !== 'PACKING_LIST') throw new ValidationError('El Template de Carga seleccionado no es de tipo Packing List')
  return template
}

// Etiqueta usada en la columna Emisor del Packing List para indicar que la guía
// la emite la empresa (no un productor/planta). Pregrabada como opción en el
// formato descargado y reconocida en la carga.
const EMISOR_AGROSAN = 'Agrosan'

// Arma la regla del Emisor de la Guía cuando el texto es la propia empresa
// activa (su código/razón social/nombre de fantasía, o la etiqueta "Agrosan").
// Depende de Empresa.emiteGuiaDespachoSistema (2026-11-24):
//  - true (Agrosan): la empresa emite la guía desde el sistema → el pallet queda
//    con guiaEmitidaPorAgrosan (sin N° ni emisor-entidad).
//  - false (AGDry): la empresa es un TERCERO que emite la guía fuera del sistema
//    → N° de Guía obligatorio y el emisor es la Entidad con el RUT de la empresa
//    (se suma a los emisores válidos, con los nombres de la empresa como alias).
//    Si esa Entidad no existe, la carga lo informa para que la creen.
// En ambos casos el dropdown del formato ofrece el NOMBRE de la empresa activa
// (nombre de fantasía o razón social), nunca "Agrosan" fijo (2026-11-24).
async function construirEmisorEmpresa(entidadesEmbarque: EntidadEmisorEmbarque[]): Promise<{
  esAgrosan: EsAgrosanEmisor
  entidadesEmisor: EntidadEmisorEmbarque[]
  mensajeNoEncontrado: MensajeEmisorNoEncontrado
  etiquetaEmpresa: string
}> {
  const emp = await repo.getEmpresaActivaNombres()
  const norm = (s: string) => s.trim().toLowerCase()
  const codigoAntes = (s: string) => (s.includes(' - ') ? s.split(' - ')[0] : s).trim().toLowerCase()
  const nombresEmpresa = [emp?.codigo, emp?.razonSocial, emp?.nombreFantasia].filter((n): n is string => !!n?.trim())
  const nombres = new Set(nombresEmpresa.map(norm))
  const esEmpresa = (texto: string) => nombres.has(norm(texto)) || nombres.has(codigoAntes(texto))
  const etiquetaEmpresa = emp?.nombreFantasia?.trim() || emp?.razonSocial?.trim() || EMISOR_AGROSAN

  if (!emp || emp.emiteGuiaDespachoSistema) {
    // "Agrosan" se sigue aceptando como alias (formatos descargados antes).
    nombres.add(norm(EMISOR_AGROSAN))
    return {
      esAgrosan: esEmpresa,
      entidadesEmisor: entidadesEmbarque,
      mensajeNoEncontrado: () => null,
      etiquetaEmpresa,
    }
  }

  const entidad = emp.rut ? await repo.getEntidadPorRutEmpresa(emp.rut) : null
  let entidadesEmisor = entidadesEmbarque
  if (entidad) {
    const yaEsta = entidadesEmbarque.some((e) => e.id === entidad.id)
    entidadesEmisor = yaEsta
      ? entidadesEmbarque.map((e) => (e.id === entidad.id ? { ...e, alias: nombresEmpresa } : e))
      : [...entidadesEmbarque, { ...entidad, alias: nombresEmpresa }]
  }
  const mensajeNoEncontrado: MensajeEmisorNoEncontrado = (texto) => {
    if (!esEmpresa(texto)) return null
    return emp.rut
      ? `el Emisor de la Guía "${texto}" es la empresa, que no emite guías desde el sistema: crea una Entidad con su RUT (${emp.rut}) para registrarla como emisor`
      : `el Emisor de la Guía "${texto}" es la empresa, que no emite guías desde el sistema: configura el RUT de la empresa y crea una Entidad con ese RUT para registrarla como emisor`
  }
  return { esAgrosan: () => false, entidadesEmisor, mensajeNoEncontrado, etiquetaEmpresa }
}

export async function subirPackingList(
  embarqueId: number,
  templateCargaId: number,
  archivo: { nombre: string; mime: string; datos: Buffer },
  userId: string,
) {
  const embarque = await obtenerEmbarque(embarqueId)
  if (embarque.despachadoEn && !embarque.despachoAnuladoEn) {
    throw new ValidationError('Este Embarque ya fue despachado — no admite reconciliar un nuevo Packing List')
  }
  // 2026-09-28 (decisión de negocio Christian): el Packing List de despacho
  // solo se puede cargar una vez emitido(s) el/los Instructivo(s) de Embarque
  // (InstructivoHijo generados por planta).
  const instructivos = await repo.contarInstructivosHijos(embarqueId)
  if (instructivos === 0) {
    throw new ValidationError('Debes generar el/los Instructivo(s) de Embarque antes de cargar el Packing List de despacho')
  }
  if (!MIMES_EXCEL_PERMITIDOS.has(archivo.mime)) {
    throw new ValidationError('Tipo de archivo no permitido. Se acepta solo Excel (.xlsx)')
  }
  if (archivo.datos.length > MAX_PACKING_LIST_BYTES) {
    throw new ValidationError('El archivo supera el tamaño máximo de 10 MB')
  }

  const template = await validarTemplateCargaPackingList(templateCargaId)

  const palletsStock = await repo.getPalletsReservadosParaReconciliar(embarqueId)
  if (palletsStock.length === 0) {
    throw new ValidationError('Este Embarque no tiene pallets reservados — no hay nada que reconciliar contra el Packing List')
  }

  // Emisores válidos de la Guía (2026-10-23): productores/plantas del embarque.
  // + la empresa: emite desde el sistema (pendiente) o es un tercero (Entidad con su RUT).
  const { esAgrosan, entidadesEmisor, mensajeNoEncontrado } = await construirEmisorEmpresa(
    await repo.getEntidadesEmisorEmbarque(embarqueId),
  )

  const resultado = await reconciliarPackingList(
    template,
    archivo.datos,
    palletsStock,
    entidadesEmisor,
    esAgrosan,
    mensajeNoEncontrado,
  )

  return repo.guardarPackingList(embarqueId, {
    templateCargaId,
    nombreArchivo: archivo.nombre,
    mime: archivo.mime,
    tamano: archivo.datos.length,
    contenido: archivo.datos,
    estado: resultado.estado,
    discrepancias: resultado.discrepancias,
    numerosPallet: resultado.numerosPallet,
    termografos: resultado.termografos,
    datosPorPallet: resultado.datosPorPallet,
    cargadoPor: userId,
  })
}

// Descarga el formato base del Packing List ESPECÍFICO del embarque, GUIADO por
// los pallets reservados (2026-12-03, mismo patrón que el formato guiado por OC
// de la Recepción): N° Pallet, cajas y fecha de embalaje quedan en blanco;
// especie, variedad, categoría, calibre, artículo, productor (CSG) y etiqueta se
// precargan si hay un solo valor entre los pallets, o llevan dropdown con los
// valores posibles si hay varios. N° de guía, emisor, termógrafo y temperatura
// quedan vacíos. La columna Emisor de la Guía lleva dropdown de los productores/
// plantas del embarque + la empresa activa. Hoja "Embarque" informativa con la
// cabecera (el cargador solo lee la primera hoja).
export async function descargarFormatoPackingList(embarqueId: number, templateCargaId: number) {
  await obtenerEmbarque(embarqueId)
  const template = await validarTemplateCargaPackingList(templateCargaId)
  const [entidadesEmbarque, datos] = await Promise.all([
    repo.getEntidadesEmisorEmbarque(embarqueId),
    repo.getDatosFormatoPackingList(embarqueId),
  ])
  if (!datos) throw new NotFoundError('Embarque', String(embarqueId))
  const { etiquetaEmpresa } = await construirEmisorEmpresa(entidadesEmbarque)
  // Opciones del dropdown: productores/plantas del embarque como "código - razón
  // social" (lo que reconoce matchEmisor) + el nombre de la empresa activa. Si la
  // empresa es tercero, ese nombre resuelve a su Entidad por alias en la carga.
  const opciones = [...entidadesEmbarque.map((e) => `${e.codigo} - ${e.razonSocial}`), etiquetaEmpresa]
  const { lineas, guia } = construirGuiaFormatoPackingList(datos.pallets)
  // Tantas filas guiadas como líneas de pallet reservadas; sin pallets, 50
  // filas en blanco. El cargador se detiene en la primera fila sin N° de
  // pallet, así que las filas sobrantes con la precarga no se leen.
  const filas = lineas > 0 ? lineas : 50

  const sr = datos.solicitudReserva
  const booking = datos.reservaManual ? datos.numeroBookingManual : sr?.numeroBooking ?? null
  const nave = datos.reservaManual ? datos.naveManual : sr?.nave ?? null
  const contenedor = datos.numeroContenedorManual ?? sr?.numeroContenedor ?? null
  const sello = datos.numeroSelloManual ?? sr?.numeroSello ?? null
  const hojaInfo = {
    nombre: 'Embarque',
    filas: [
      ['N° Instructivo', datos.numeroInstructivo],
      ['Cierre Comercial', datos.notaVenta?.folio != null ? String(datos.notaVenta.folio) : ''],
      ['Cliente', datos.notaVenta?.cliente?.razonSocial ?? ''],
      ['Booking', booking ?? ''],
      ['Nave', nave ?? ''],
      ['Contenedor', contenedor ?? ''],
      ['Sello', sello ?? ''],
      ['Puerto de embarque', datos.puertoZarpe?.descripcion ?? ''],
      ['Puerto de destino', datos.puertoDestino?.descripcion ?? ''],
      ['Pallets', String(new Set(datos.pallets.map((p) => p.numeroPallet)).size)],
    ] as Array<[string, string]>,
  }

  const buffer = await generarFormatoBase(template as Parameters<typeof generarFormatoBase>[0], {
    filas,
    guia: { ...guia, EMISOR_GUIA: { opciones }, FECHA_EMBALAJE: { formatoFecha: true } },
    hojaInfo,
  })
  const sufijo = (datos.numeroInstructivo || String(embarqueId)).replace(/[^\w.-]+/g, '_')
  return { buffer, nombreArchivo: `packing-list-formato-${sufijo}.xlsx` }
}

export async function descargarPackingList(embarqueId: number, packingListId?: number) {
  await obtenerEmbarque(embarqueId)
  const resultado = await repo.getPackingListParaDescarga(embarqueId, packingListId)
  if (!resultado) throw new NotFoundError('Packing List', String(embarqueId))
  return resultado
}

// Emisión del Packing List (reporte Excel, 2026-10-25): genera el .xlsx con los
// datos del Embarque (cabecera + pallets/líneas). No depende de que se haya
// subido un Packing List — emite el estado actual de los pallets reservados.
export async function emitirPackingList(embarqueId: number) {
  const datos = await repo.getDatosEmisionPackingList(embarqueId)
  if (!datos) throw new NotFoundError('Embarque', String(embarqueId))
  const empresa = await getEmpresaParaDocumento(datos.empresaId)
  const buffer = await generarPackingListExcel(datos, {
    razonSocial: empresa?.razonSocial ?? '—',
    rut: empresa?.rut ?? null,
  })
  return { buffer, nombreArchivo: `packing-list-${datos.numeroInstructivo}.xlsx` }
}

// Eliminar Embarque generado por error (2026-12-03): solo si está vacío
// (repo.eliminarEmbarque detalla qué lo bloquea). Su N° queda libre y lo toma
// el próximo Embarque del mismo prefijo.
export async function eliminarEmbarque(embarqueId: number, userId: string) {
  const resultado = await repo.eliminarEmbarque(embarqueId, userId)
  if (!resultado.ok && resultado.motivo === 'NO_ENCONTRADO') throw new NotFoundError('Embarque', String(embarqueId))
  if (!resultado.ok && resultado.motivo === 'TIENE_DATOS') {
    throw new ValidationError(`No se puede eliminar el Embarque porque tiene: ${resultado.detalle.join(', ')}.`)
  }
}

export async function eliminarPackingList(embarqueId: number, packingListId: number, userId: string) {
  const resultado = await repo.eliminarPackingList(embarqueId, packingListId, userId)
  if (resultado === 'NO_ENCONTRADO') throw new NotFoundError('Packing List', String(packingListId))
  if (resultado === 'DESPACHADO') {
    throw new ValidationError('No se puede eliminar un Packing List de un Embarque ya despachado')
  }
  return repo.getEmbarqueById(embarqueId)
}

// ─── Guía de Despacho electrónica (DTE 52, vía LibreDTE) ────────────────────
// Se emite OPCIONALMENTE tras el despacho efectivo del Embarque ("para algunos
// casos"). Flujo de 2 pasos, igual que la Factura de Exportación: emitir
// borrador temporal → firmar (timbrar folio real + XML). El DTE se registra en
// DocumentoDte con origenTipo='embarque'. Receptor = la propia Empresa emisora
// (traslado de fruta a puerto); si se necesita un receptor distinto para
// ventas, es una extensión posterior.

const ORIGEN_TIPO_GUIA = 'embarque'
const TIPO_DTE_GUIA = 52

type EmbarqueParaGuia = NonNullable<Awaited<ReturnType<typeof repo.getEmbarqueParaGuia>>>

function estaDespachadoEfectivo(e: { despachadoEn: Date | null; despachoAnuladoEn: Date | null }): boolean {
  return e.despachadoEn != null && e.despachoAnuladoEn == null
}

// Detalle de la carga agrupado por especie/variedad/categoría/calibre, sumando
// cajas y peso neto (cajas × kgNetoEnvase del artículo).
function construirDetalleGuia(pallets: EmbarqueParaGuia['pallets']): EmbarqueGuiaLineaMapeo[] {
  const map = new Map<string, EmbarqueGuiaLineaMapeo>()
  for (const p of pallets) {
    for (const l of p.lineas) {
      const partes = [l.especie?.descripcion, l.variedad?.descripcion, l.categoria?.descripcion, l.calibre?.descripcion].filter(Boolean)
      const descripcion = partes.join(' ') || 'Fruta'
      const kgNeto = Number(l.articulo?.kgNetoEnvase ?? 0)
      const prev = map.get(descripcion)
      if (prev) {
        prev.cajas += l.cajas
        prev.pesoNetoKg += l.cajas * kgNeto
      } else {
        map.set(descripcion, { descripcion, cajas: l.cajas, pesoNetoKg: l.cajas * kgNeto })
      }
    }
  }
  return [...map.values()].map((d) => ({ ...d, pesoNetoKg: Math.round(d.pesoNetoKg * 100) / 100 }))
}

// Valores a precargar en el popup: los ya guardados si la guía fue iniciada, o
// los defaults (origen = dirección de la Planta de retiro; destino = Puerto de
// zarpe) si es la primera vez.
function construirDatosGuia(e: EmbarqueParaGuia) {
  const plantaDir = e.instructivosHijos[0]?.planta?.direcciones[0]
  return {
    indTraslado: e.guiaIndTraslado,
    transporteId: e.guiaTransporteId,
    choferChileno: e.guiaChoferChileno,
    choferRut: e.guiaChoferRut ?? '',
    choferNombre: e.guiaChoferNombre ?? '',
    patenteCamion: e.guiaPatenteCamion ?? '',
    patenteRemolque: e.guiaPatenteRemolque ?? '',
    dirOrigen: e.guiaDirOrigen ?? plantaDir?.direccion ?? '',
    comunaOrigen: e.guiaComunaOrigen ?? plantaDir?.comuna?.descripcion ?? '',
    dirDestino: e.guiaDirDestino ?? e.puertoZarpe?.descripcion ?? '',
    comunaDestino: e.guiaComunaDestino ?? '',
  }
}

export async function obtenerGuiaDespacho(embarqueId: number) {
  const embarque = await repo.getEmbarqueParaGuia(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  const documento = await dteService.obtenerDocumentoDte(ORIGEN_TIPO_GUIA, embarqueId)
  const dirAgente = resolverDireccionAgente(embarque)
  return {
    despachado: estaDespachadoEfectivo(embarque),
    documento: documento ?? null,
    datos: construirDatosGuia(embarque),
    // Plantas de origen del Embarque, para elegir desde cuál se despacha la guía
    // (el frontend precarga origen con la dirección de la planta elegida).
    plantas: embarque.instructivosHijos.map((h) => ({
      instructivoHijoId: h.id,
      nombre: h.planta?.razonSocial ?? 'Planta',
      direccion: h.planta?.direcciones[0]?.direccion ?? null,
      comuna: h.planta?.direcciones[0]?.comuna?.descripcion ?? null,
      // Todas las direcciones de la planta, para elegir el origen en el popup.
      direcciones: (h.planta?.direcciones ?? []).map((d) => ({
        id: d.id,
        direccion: d.direccion,
        comuna: d.comuna?.descripcion ?? null,
      })),
    })),
    // Agente de aduana = receptor en exportación (IndTraslado 8); dirección
    // resuelta según el puerto de zarpe. null si el Embarque no tiene agente.
    agente: embarque.agenteAduana
      ? {
          id: embarque.agenteAduana.id,
          razonSocial: embarque.agenteAduana.razonSocial,
          rut: embarque.agenteAduana.identificador,
          direccion: dirAgente?.direccion ?? null,
          comuna: dirAgente?.comuna?.descripcion ?? null,
        }
      : null,
    // Resumen pre-vuelo del bloque Aduana + receptor, con los faltantes marcados
    // (el popup lo muestra en rojo antes de emitir).
    validacion: construirValidacionGuia(embarque, dirAgente),
  }
}

// Traslado para exportación (no constituye venta): la Guía va dirigida al Agente
// de Aduana, a $1/caja exento, con bloque Aduana (ejemplo real Agrosan, 2026-10-19).
const INDTRASLADO_EXPORTACION = 8

// Dirección del Agente de Aduana a usar como receptor: ESTRICTAMENTE la asociada
// al puerto de zarpe (decisión de negocio: sin fallback, 2026-10-19). null si no
// hay agente, no hay puerto de zarpe, o el agente no tiene una dirección con ese
// puerto — el emit bloquea en ese caso.
function resolverDireccionAgente(e: EmbarqueParaGuia) {
  const agente = e.agenteAduana
  if (!agente || e.puertoZarpe == null) return null
  return agente.direcciones.find((d) => d.puertoId === e.puertoZarpe!.id) ?? null
}

// Bloque Aduana de la Guía de exportación — derivado de la Nota de Venta del
// Embarque (sus codigoAduana) + totales de la carga. Mismo criterio que el DTE 110.
function construirAduanaGuia(e: EmbarqueParaGuia, detalle: EmbarqueGuiaLineaMapeo[]) {
  const nv = e.notaVenta
  let pesoNeto = 0
  let pesoBruto = 0
  let totalCajas = 0
  for (const p of e.pallets) {
    for (const l of p.lineas) {
      totalCajas += l.cajas
      pesoNeto += l.cajas * Number(l.articulo?.kgNetoEnvase ?? 0)
      pesoBruto += l.cajas * Number(l.articulo?.kgBrutoEnvase ?? 0)
    }
  }
  return {
    codModVenta: e.modalidadVenta?.codigoAduana ?? null,
    codClauVenta: e.clausulaVenta?.codigoAduana ?? null,
    totClauVenta: totalCajas, // nominal: $1 por caja (traslado sin venta)
    codViaTransp: nv?.tipoEmbarque?.codigoAduana ?? null,
    codPtoEmbarque: e.puertoZarpe?.codigoAduana ?? null,
    codPtoDesembarque: e.puertoDestino?.codigoAduana ?? null,
    paisDestinoCodigo: e.paisDestino?.codigoAduana ?? null,
    pesoBruto: Math.round(pesoBruto * 100) / 100,
    pesoNeto: Math.round(pesoNeto * 100) / 100,
    totItems: detalle.length,
    totBultos: e.pallets.length,
  }
}

// Valida que los mantenedores del bloque Aduana tengan su codigoAduana (SII) —
// mismo criterio que la Factura de Exportación DTE 110: no se emite un bloque
// Aduana a medias. Devuelve la lista de faltantes (vacía si todo OK).
function faltantesCodigoAduanaGuia(e: EmbarqueParaGuia): string[] {
  const nv = e.notaVenta
  const faltantes: string[] = []
  if (!e.clausulaVenta?.codigoAduana) faltantes.push('Cláusula de Venta (Incoterm)')
  if (!nv?.tipoEmbarque?.codigoAduana) faltantes.push('Tipo de Embarque (vía de transporte)')
  if (!e.puertoZarpe?.codigoAduana) faltantes.push('Puerto de Zarpe')
  if (!e.paisDestino?.codigoAduana) faltantes.push('País de Destino')
  return faltantes
}

// Resumen "pre-vuelo" de lo que irá en la Guía (bloque Aduana + receptor), para
// mostrarlo en el popup y marcar en rojo lo que falta ANTES de emitir. La lista
// de bloqueadores (`faltantes`) reusa faltantesCodigoAduanaGuia + la dirección
// del Agente por puerto, de modo que el panel y el gate del emit nunca difieran.
function construirValidacionGuia(e: EmbarqueParaGuia, dirAgente: ReturnType<typeof resolverDireccionAgente>) {
  const nv = e.notaVenta
  const item = (etiqueta: string, valor: string | null, codigoAduana: string | null, requerido: boolean) => ({
    etiqueta,
    valor: valor ?? null,
    codigoAduana: codigoAduana ?? null,
    requerido,
    // Falta = es requerido y no tiene Código de Aduana (SII) — mismo criterio que
    // el gate del emit. Los no requeridos nunca se marcan en rojo.
    falta: requerido && !(codigoAduana && codigoAduana.trim()),
  })
  const bloqueAduana = [
    item('Modalidad de Venta', e.modalidadVenta?.descripcion ?? null, e.modalidadVenta?.codigoAduana ?? null, false),
    item('Cláusula de Venta (Incoterm)', e.clausulaVenta?.descripcion ?? null, e.clausulaVenta?.codigoAduana ?? null, true),
    item('Vía de Transporte (Tipo de Embarque)', nv?.tipoEmbarque?.descripcion ?? null, nv?.tipoEmbarque?.codigoAduana ?? null, true),
    item('Puerto de Embarque (Zarpe)', e.puertoZarpe?.descripcion ?? null, e.puertoZarpe?.codigoAduana ?? null, true),
    item('Puerto de Desembarque', e.puertoDestino?.descripcion ?? null, e.puertoDestino?.codigoAduana ?? null, false),
    item('País de Destino', e.paisDestino?.descripcion ?? null, e.paisDestino?.codigoAduana ?? null, true),
  ]
  // Receptor = Agente de Aduana. El emit exige agente + su RUT (identificador) +
  // la dirección asociada al puerto de zarpe (ver emitirGuiaDespacho). El panel
  // refleja los tres para no habilitar Emitir si falta alguno (IMP-QA-R1-050).
  const agente = e.agenteAduana
  const agenteRut = agente?.identificador ?? null
  const receptor = {
    etiqueta: 'Receptor (Agente de Aduana) con RUT y dirección del puerto de zarpe',
    razonSocial: agente?.razonSocial ?? null,
    rut: agenteRut,
    direccion: dirAgente?.direccion ?? null,
    comuna: dirAgente?.comuna?.descripcion ?? null,
    ok: agente != null && !!(agenteRut && agenteRut.trim()) && dirAgente != null,
    falta: agente == null || !(agenteRut && agenteRut.trim()) || dirAgente == null,
  }
  const faltantes = [
    ...faltantesCodigoAduanaGuia(e),
    ...(agente == null ? ['Agente de Aduana (receptor)'] : []),
    ...(agente != null && !(agenteRut && agenteRut.trim()) ? ['RUT del Agente de Aduana'] : []),
    ...(agente != null && dirAgente == null ? ['Dirección del Agente de Aduana para el puerto de zarpe'] : []),
  ]
  return { bloqueAduana, receptor, faltantes }
}

export async function emitirGuiaDespacho(embarqueId: number, input: EmitirGuiaDespachoInput, userId: string) {
  await exigirGuiaHabilitada()
  const embarque = await repo.getEmbarqueParaGuia(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  if (!estaDespachadoEfectivo(embarque)) {
    throw new ValidationError('El Embarque debe estar despachado para emitir la Guía de Despacho')
  }
  // La Guía de Despacho desde el Embarque es SIEMPRE de exportación
  // (IndTraslado 8, "Traslado para exportación — no venta"): decisión de negocio
  // (ventas.md R13). Los demás motivos (venta, consignación, traslado interno,
  // etc.) no aplican a este flujo y se rechazan — el popup ya lo fija no elegible.
  if (input.indTraslado !== INDTRASLADO_EXPORTACION) {
    throw new ValidationError('La Guía de Despacho desde el Embarque es siempre de exportación (Traslado para exportación, IndTraslado 8)')
  }
  let transportista: Awaited<ReturnType<typeof repo.getTransportistaParaGuia>> = null
  if (input.transporteId != null) {
    transportista = await repo.getTransportistaParaGuia(input.transporteId)
    if (!transportista) throw new ValidationError('La empresa de transporte seleccionada no existe')
    if (!transportista.tipos.includes('EMPRESA_TRANSPORTE')) {
      throw new ValidationError('La entidad seleccionada no tiene tipo Empresa de Transporte')
    }
  }

  // El RUT del chofer solo se exige/valida si el chofer es chileno (flag del
  // popup): obligatorio + formato/dígito verificador válido (FAS-GCD-R2-003).
  if (input.choferChileno) {
    if (!input.choferRut?.trim()) {
      throw new ValidationError('El RUT del chofer es obligatorio para un chofer chileno (o marca el chofer como no chileno)')
    }
    if (!validarRutChileno(input.choferRut.trim())) {
      throw new ValidationError('El RUT del chofer no es un RUT chileno válido (revisa el formato y el dígito verificador)')
    }
  }

  const empresaId = getEmpresaIdActual()!
  const empresa = await dteRepo.getEmpresaParaDte(empresaId)
  if (!empresa?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de emitir DTE')
  }

  // Receptor de la Guía. Para traslados internos/consignación/etc. el receptor
  // es la propia Empresa (traslado a sí misma). Para EXPORTACIÓN (IndTraslado 8)
  // la Guía va dirigida al Agente de Aduana, a su dirección asociada al puerto
  // de zarpe, y lleva el bloque Aduana.
  const esExportacion = input.indTraslado === INDTRASLADO_EXPORTACION
  const detalleGuia = construirDetalleGuia(embarque.pallets)
  let receptor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null } = {
    rut: empresa.rut,
    razonSocial: empresa.razonSocial,
    giro: empresa.giro ?? null,
    direccion: empresa.direccion ?? null,
    comuna: empresa.comuna ?? null,
  }
  let rutReceptor = empresa.rut
  let aduana: ReturnType<typeof construirAduanaGuia> | null = null
  // Destino del transporte. Por defecto los campos libres del popup; en
  // EXPORTACIÓN se fuerza a la dirección del agente asociada al puerto (R13).
  let destino: { direccion: string | null; comuna: string | null } = {
    direccion: input.dirDestino ?? null,
    comuna: input.comunaDestino ?? null,
  }
  // Origen del transporte. Por defecto los campos libres (legacy); en EXPORTACIÓN
  // se deriva server-side de la dirección de planta validada (R13 / FAS-GCD-R1-002).
  let origen: { direccion: string | null; comuna: string | null } = {
    direccion: input.dirOrigen ?? null,
    comuna: input.comunaOrigen ?? null,
  }

  if (esExportacion) {
    // Origen = dirección de una PLANTA del Embarque, validada server-side (no se
    // confía en el texto libre del popup): se recibe `direccionOrigenId` y se
    // deriva DirOrigen/CmnaOrigen de esa dirección (FAS-GCD-R1-002).
    if (input.direccionOrigenId == null) {
      throw new ValidationError('Selecciona la dirección de origen de la planta antes de emitir la Guía de exportación')
    }
    const dirsPlantas = embarque.instructivosHijos.flatMap((h) =>
      (h.planta?.direcciones ?? []).map((d) => ({
        instructivoHijoId: h.id,
        id: d.id,
        direccion: d.direccion,
        comuna: d.comuna?.descripcion ?? null,
      })),
    )
    const dirOrigenSel = dirsPlantas.find(
      (d) =>
        d.id === input.direccionOrigenId &&
        (input.instructivoHijoId == null || d.instructivoHijoId === input.instructivoHijoId),
    )
    if (!dirOrigenSel) {
      throw new ValidationError('La dirección de origen no corresponde a ninguna planta del Embarque — elígela desde las direcciones de la planta')
    }
    origen = { direccion: dirOrigenSel.direccion, comuna: dirOrigenSel.comuna }
    const agente = embarque.agenteAduana
    if (!agente) {
      throw new ValidationError('El Embarque no tiene Agente de Aduana asignado — complétalo en la Solicitud de Reserva / Instructivo antes de emitir la Guía de exportación')
    }
    if (!agente.identificador) {
      throw new ValidationError('El Agente de Aduana no tiene RUT (identificador) configurado — complétalo en el maestro de Entidades')
    }
    if (!embarque.puertoZarpe) {
      throw new ValidationError('El Embarque no tiene Puerto de Zarpe asignado — complétalo antes de emitir la Guía de exportación')
    }
    // Dirección del agente ESTRICTAMENTE asociada al puerto de zarpe (sin fallback).
    const dirResuelta = resolverDireccionAgente(embarque)
    if (!dirResuelta) {
      throw new ValidationError(`El Agente de Aduana no tiene una dirección asociada al puerto de zarpe "${embarque.puertoZarpe.descripcion}" — asóciala en el maestro de Entidades (campo "Puerto" de la dirección)`)
    }
    // No emitir un bloque Aduana incompleto: exigir los codigoAduana requeridos.
    const faltantes = faltantesCodigoAduanaGuia(embarque)
    if (faltantes.length > 0) {
      throw new ValidationError(`Faltan códigos de Aduana (SII) para la Guía de exportación: ${faltantes.join(', ')}. Complétalos en los mantenedores correspondientes.`)
    }
    receptor = {
      rut: agente.identificador,
      razonSocial: agente.razonSocial,
      giro: agente.giro ?? null,
      direccion: dirResuelta.direccion,
      comuna: dirResuelta.comuna?.descripcion ?? null,
    }
    // R13 / FAS-GDE-R2-003: el destino del transporte es la MISMA dirección del
    // agente por puerto (estricto, server-side — no se confía en el input).
    destino = { direccion: dirResuelta.direccion, comuna: dirResuelta.comuna?.descripcion ?? null }
    rutReceptor = agente.identificador
    aduana = construirAduanaGuia(embarque, detalleGuia)
  }

  const datosGuia = {
    guiaIndTraslado: input.indTraslado,
    guiaTransporteId: input.transporteId ?? null,
    guiaChoferChileno: input.choferChileno,
    guiaChoferRut: input.choferRut ?? null,
    guiaChoferNombre: input.choferNombre ?? null,
    guiaPatenteCamion: input.patenteCamion ?? null,
    guiaPatenteRemolque: input.patenteRemolque ?? null,
    // Origen derivado server-side de la dirección de planta validada (no el input).
    guiaDirOrigen: origen.direccion,
    guiaComunaOrigen: origen.comuna,
    guiaDirDestino: input.dirDestino ?? null,
    guiaComunaDestino: input.comunaDestino ?? null,
  }

  const payload = mapEmbarqueAGuiaDespacho({
    fechaEmision: new Date().toISOString().slice(0, 10),
    indTraslado: input.indTraslado,
    emisor: { ...empresa, rut: empresa.rut },
    receptor,
    transporte: {
      transportistaRut: transportista?.identificador ?? null,
      transportistaRazonSocial: transportista?.razonSocial ?? null,
      choferRut: input.choferRut ?? null,
      choferNombre: input.choferNombre ?? null,
      patenteCamion: input.patenteCamion ?? null,
      patenteRemolque: input.patenteRemolque ?? null,
    },
    origen,
    destino,
    detalle: detalleGuia,
    aduana,
  })

  // verificarVigencia corre DENTRO del lock del origen DTE (FAS-GD-R1-001 /
  // R3-004): descarta el borrador anterior, revalida despacho y persiste los
  // datos — atómico con la creación del nuevo temporal.
  return dteService.emitirDteTemporal({
    origenTipo: ORIGEN_TIPO_GUIA,
    origenId: embarqueId,
    tipoDte: TIPO_DTE_GUIA,
    payload,
    rutEmisor: empresa.rut,
    rutReceptor,
    creadoPor: userId,
    verificarVigencia: (tx) => repo.prepararEmisionGuiaEnTx(tx, embarqueId, datosGuia, userId),
  })
}

export async function firmarGuiaDespacho(embarqueId: number, userId: string) {
  await exigirGuiaHabilitada()
  const embarque = await repo.getEmbarqueParaGuia(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  if (!estaDespachadoEfectivo(embarque)) {
    throw new ValidationError('El Embarque debe estar despachado para timbrar la Guía de Despacho')
  }
  const empresaId = getEmpresaIdActual()!
  const empresa = await dteRepo.getEmpresaParaDte(empresaId)
  if (!empresa?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de emitir DTE')
  }
  // El receptor timbrado = snapshot del temporal (DocumentoDte.rutReceptor), NO
  // se recalcula desde el Embarque: si el agente cambió entre emitir y firmar, el
  // timbrado coincide exactamente con el temporal revisado (FAS-GDE-R1-002).
  const documento = await dteService.obtenerDocumentoDte(ORIGEN_TIPO_GUIA, embarqueId)
  if (!documento?.libredteCodigoTemporal) {
    throw new ValidationError('La Guía de Despacho aún no tiene un borrador emitido en LibreDTE — emítelo antes de timbrar')
  }
  return dteService.generarDteReal({
    origenTipo: ORIGEN_TIPO_GUIA,
    origenId: embarqueId,
    tipoDte: TIPO_DTE_GUIA,
    rutEmisor: empresa.rut,
    rutReceptor: documento.rutReceptor,
    creadoPor: userId,
    // Revalida despacho vigente bajo el lock del origen DTE (FAS-GD-R3-004).
    verificarVigencia: (tx) => repo.verificarEmbarqueDespachadoEnTx(tx, embarqueId),
  })
}

export async function obtenerPdfGuiaDespacho(embarqueId: number): Promise<Buffer> {
  const documento = await dteService.obtenerDocumentoDte(ORIGEN_TIPO_GUIA, embarqueId)
  if (!documento?.libredteCodigoTemporal) {
    throw new ValidationError('La Guía de Despacho aún no tiene un documento emitido en LibreDTE')
  }
  const empresaId = getEmpresaIdActual()!
  const empresa = await dteRepo.getEmpresaParaDte(empresaId)
  if (!empresa?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')
  // Timbrada (GENERADO con folio) → PDF tributario oficial del SII (con timbre y
  // folio); mientras siga en borrador → PDF del DTE temporal. Mismo criterio que
  // la Factura de Exportación.
  if (documento.estado === 'GENERADO' && documento.folio != null) {
    const r = await dteService.obtenerPdfEmitido({
      tipoDte: TIPO_DTE_GUIA,
      folio: documento.folio,
      rutEmisor: empresa.rut,
    })
    if (!r.ok) throw new ValidationError(r.error)
    return r.pdf
  }
  const r = await dteService.obtenerPdfTemporal({
    tipoDte: TIPO_DTE_GUIA,
    codigo: documento.libredteCodigoTemporal,
    rutEmisor: empresa.rut,
    // Receptor = snapshot del temporal (puede ser el Agente de Aduana en
    // exportación): la URL del PDF en LibreDTE incluye el receptor (FAS-GDE-R1-001).
    rutReceptor: documento.rutReceptor,
  })
  if (!r.ok) throw new ValidationError(r.error)
  return r.pdf
}
