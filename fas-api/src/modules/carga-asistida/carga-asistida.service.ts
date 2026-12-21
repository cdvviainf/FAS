import {
  ErrorDataNorm,
  FirmaWebhookInvalida,
  leerNotificacionSesionRevision,
  leerSolicitudValidacion,
  datosRevisadosSchema,
  type DatosRevisados,
  type MensajeValidacion,
} from '@agtechlive/data-norm'
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError, BusinessError } from '../../shared/errors.js'
import { empresaContext } from '../../lib/empresa-context.js'
import * as repo from './carga-asistida.repository.js'
import * as recepcionesService from '../compras/recepciones/recepciones.service.js'
import { productoresEsperadosRecepcion } from '../compras/recepciones/recepciones.repository.js'
import { clienteDataNorm, espacioDeEmpresa, obtenerConfigExtraccion, type ConfigExtraccion } from './cliente-datanorm.js'
import { armarValoresValidos } from './valores-validos.js'
import { validarEnSeco } from './validar-en-seco.js'
import { clasificarNoReconocidos, lecturasDeResultado, type Lecturas } from './clasificar-no-reconocidos.js'
import { logger } from '../../lib/logger.js'
import { generarExcelSistema, templateSistema } from './excel-sistema.js'
import { obtenerConfigDespacho } from '../config/empresas/despacho.js'
import { CLAVE_PERFIL_RECEPCION_DESPACHO } from './perfil-recepcion.js'
import { encolarCargaLineas } from './carga-asistida.queue.js'

// Carga asistida con DataNorm — Etapa 1 web (Docs/carga-asistida/fas-integracion.md
// §5). La cabecera de la Recepción ya existe; DataNorm muestra la pantalla de
// revisión (subir archivo, corregir, confirmar) y FAS valida y carga las líneas.

async function configRequerida(): Promise<ConfigExtraccion> {
  const config = await obtenerConfigExtraccion()
  if (!config) throw new ValidationError('La carga asistida no está habilitada en esta empresa (Configuración → Integraciones → EXTRACCION)')
  return config
}

function mensajeDataNorm(err: unknown): string {
  if (err instanceof ErrorDataNorm) return `${err.code}: ${err.message}`
  return err instanceof Error ? err.message : String(err)
}

class DataNormNoDisponibleError extends BusinessError {
  constructor(detalle: string) {
    super('DATANORM_NO_DISPONIBLE', `No se pudo abrir la carga asistida: ${detalle}`, 502)
  }
}

export async function disponible() {
  return { disponible: (await obtenerConfigExtraccion()) !== null }
}

export async function listarSesiones(recepcionId: number) {
  await recepcionesService.obtenerRecepcion(recepcionId)
  return repo.listSesionesDeRecepcion(recepcionId)
}

export async function obtenerSesion(id: number) {
  const sesion = await repo.getSesion(id)
  if (!sesion) throw new NotFoundError('Sesión de carga', String(id))
  return sesion
}

// CSG de los predios de los productores esperados (OC o Instructivos), D12.
async function csgsEsperados(recepcion: Awaited<ReturnType<typeof recepcionesService.obtenerRecepcion>>) {
  const productorIds = await productoresEsperadosRecepcion(recepcion.ordenCompraId, recepcion.instructivos.map((i) => i.instructivo.id))
  const predios = await repo.getPrediosConCsg(productorIds)
  return new Set(predios.map((p) => p.codigoCsg!))
}

function exigirCreador(sesion: { usuarioId: string }, userId: string) {
  // D7: solo el creador retoma, descarta o reintenta su sesión.
  if (sesion.usuarioId !== userId) throw new ForbiddenError('Solo quien inició la carga asistida puede continuarla')
}

// ─── Crear o retomar (§5.2 paso 5.1) ─────────────────────────────────────────

export async function crearORetomarSesion(recepcionId: number, userId: string) {
  const config = await configRequerida()
  const recepcion = await recepcionesService.obtenerRecepcion(recepcionId)
  if (!(await recepcionesService.admiteCarga(recepcion))) {
    throw new ConflictError('La Recepción ya fue procesada: no admite una nueva carga de líneas')
  }

  const activa = await repo.getSesionActivaDeRecepcion(recepcionId)
  if (activa) {
    exigirCreador(activa, userId)
    if (activa.estado === 'CONFIRMANDO') throw new ConflictError('La carga asistida ya fue confirmada y se están cargando las líneas')
  }

  const instructivoIds = recepcion.instructivos.map((i) => i.instructivo.id)
  const productorIds = await productoresEsperadosRecepcion(recepcion.ordenCompraId, instructivoIds)
  // Modo de despacho RECEPCION (2026-12-20, empresas.md "Fase 2"): perfil
  // ampliado con los datos de despacho y lista de Emisores de la Guía.
  const conDespacho = (await obtenerConfigDespacho()).modo === 'RECEPCION'
  const valoresValidos = await armarValoresValidos({
    ordenCompraId: recepcion.ordenCompraId,
    instructivoIds,
    productorIds,
    ...(conDespacho ? { emisores: { recepcionId: recepcion.id } } : {}),
  })
  const predios = valoresValidos.find((v) => v.campo === 'PRODUCTOR')
  if (!predios || predios.valores.length === 0) {
    throw new ValidationError('Los productores de la OC o de los Instructivos no tienen predios con CSG: complete el CSG en la ficha del Productor')
  }

  // Ámbito: la especie, solo si la OC o los Instructivos fijan una sola (§5.2).
  const especies = await repo.especiesDeReferencia(recepcion.ordenCompraId, instructivoIds)
  const contexto = {
    ...(especies.length === 1 ? { ambito: { ESPECIE: especies[0] } } : {}),
    usuarioRef: userId,
  }

  // Continuar una revisión guardada (DataNorm 0.8.0, "Guardar y salir"): se
  // reabre la MISMA revisión con un token nuevo (el anterior deja de valer) y
  // con las listas y el contexto al día — DataNorm re-normaliza lo leído sin
  // tocar lo que el usuario ya corrigió. Nunca se cancela para abrir otra: el
  // borrador vive 7 días en DataNorm.
  if (activa?.sesionRevisionId) {
    return reabrirRevision(config, activa, recepcion.empresaId, { valoresValidos, contexto }, userId)
  }

  const sesion = activa ?? (await repo.createSesion({ recepcionId, temporadaId: recepcion.temporadaId, usuarioId: userId }))
  const cliente = clienteDataNorm(config)

  let creada
  try {
    creada = await cliente.crearSesionRevision({
      perfil: conDespacho ? CLAVE_PERFIL_RECEPCION_DESPACHO : config.perfil,
      espacio: espacioDeEmpresa(recepcion.empresaId),
      referencia: sesion.codigo,
      contexto,
      valoresValidos,
    })
  } catch (err) {
    await repo.updateSesion(sesion.id, { estado: 'ERROR', resultado: { etapa: 'CREAR_REVISION', mensaje: mensajeDataNorm(err) } }, userId)
    throw new DataNormNoDisponibleError(mensajeDataNorm(err))
  }

  const actualizada = await repo.updateSesion(
    sesion.id,
    { estado: 'EN_REVISION', sesionRevisionId: creada.id, revisionVenceEn: await venceEnDeRevision(cliente, creada), resultado: undefined },
    userId,
  )
  // El token se entrega solo en esta respuesta (nunca se persiste ni se loguea).
  return { sesion: actualizada!, url: creada.url, token: creada.token, venceEn: creada.venceEn }
}

// `venceEn` de crear/reabrir es el del token (2 h, se extiende con el uso); la
// revisión vale 7 días sin confirmar (DataNorm 0.8.0). Se guarda el de la
// revisión, que es el que manda para descartar la sesión (job de respaldo).
async function venceEnDeRevision(cliente: ReturnType<typeof clienteDataNorm>, creada: { id: string; venceEn: string }): Promise<Date> {
  try {
    return new Date((await cliente.obtenerSesionRevision(creada.id)).venceEn)
  } catch {
    return new Date(creada.venceEn) // el respaldo la corrige en su próxima pasada
  }
}

class RevisionNoEditableError extends BusinessError {
  constructor() {
    super(
      'REVISION_NO_EDITABLE',
      'La revisión guardada ya no se puede continuar (venció o fue cancelada en DataNorm). Abra la carga asistida de nuevo para volver a subir el archivo.',
      409,
    )
  }
}

async function reabrirRevision(
  config: ConfigExtraccion,
  sesion: { id: number; sesionRevisionId: string | null },
  empresaId: number,
  solicitud: Parameters<ReturnType<typeof clienteDataNorm>['reabrirSesionRevision']>[1],
  userId: string,
) {
  const sesionRevisionId = sesion.sesionRevisionId!
  const cliente = clienteDataNorm(config)
  let reabierta
  try {
    reabierta = await cliente.reabrirSesionRevision(sesionRevisionId, solicitud)
  } catch (err) {
    if (err instanceof ErrorDataNorm && err.code === 'SESION_NO_EDITABLE') {
      // Ya no está en revisión: se mira su estado real antes de decidir.
      const estado = await estadoRevision(cliente, sesionRevisionId)
      if (estado === 'CONFIRMADA') {
        await encolarCargaLineas(sesion.id, empresaId)
        throw new ConflictError('La carga asistida ya fue confirmada y se están cargando las líneas')
      }
      if (estado === 'CONFIRMANDO') {
        throw new ConflictError('DataNorm está confirmando la carga asistida: espere unos segundos y vuelva a intentar')
      }
      if (ESTADOS_TERMINALES_REVISION.includes(estado)) {
        await repo.transicionarSesion(sesion.id, ['EN_REVISION'], { estado: 'DESCARTADA' }, userId)
        throw new RevisionNoEditableError()
      }
    }
    if (err instanceof ErrorDataNorm && err.code === 'FUENTE_MAESTROS_NO_DISPONIBLE') {
      throw new DataNormNoDisponibleError('DataNorm no pudo leer los maestros para continuar la revisión; intente nuevamente en unos minutos')
    }
    // Falla transitoria: la sesión sigue en revisión (el borrador no se pierde).
    throw new DataNormNoDisponibleError(mensajeDataNorm(err))
  }

  // Lo leído se re-normalizó con las listas nuevas: la clasificación de lo no
  // reconocido (§5.1.c) se vuelve a leer.
  olvidarLecturas(sesionRevisionId)
  const actualizada = await repo.updateSesion(
    sesion.id,
    { revisionVenceEn: await venceEnDeRevision(cliente, reabierta), resultado: undefined },
    userId,
  )
  return { sesion: actualizada!, url: reabierta.url, token: reabierta.token, venceEn: reabierta.venceEn }
}

const ESTADOS_TERMINALES_REVISION = ['CANCELADA', 'VENCIDA']

async function estadoRevision(cliente: ReturnType<typeof clienteDataNorm>, id: string) {
  try {
    return (await cliente.obtenerSesionRevision(id)).estado
  } catch (err) {
    throw new DataNormNoDisponibleError(`no se pudo consultar la revisión guardada (${mensajeDataNorm(err)}); intente nuevamente`)
  }
}

// ─── Descartar / reintentar ──────────────────────────────────────────────────

export async function descartarSesion(id: number, userId: string) {
  const sesion = await obtenerSesion(id)
  exigirCreador(sesion, userId)
  if (sesion.estado !== 'EN_REVISION') throw new ConflictError('Solo se puede descartar una carga asistida en revisión')
  if (sesion.sesionRevisionId) {
    const config = await configRequerida()
    const cliente = clienteDataNorm(config)
    try {
      await cliente.cancelarSesionRevision(sesion.sesionRevisionId)
    } catch (err) {
      // Si DataNorm ya no la deja cancelar, se mira su estado real.
      const real = await cliente.obtenerSesionRevision(sesion.sesionRevisionId).catch(() => null)
      if (real?.estado === 'CONFIRMADA') {
        await encolarCargaLineas(sesion.id, (await empresaDeSesionActual())!)
        throw new ConflictError('La carga asistida ya fue confirmada: se están cargando las líneas')
      }
      if (!real) throw new DataNormNoDisponibleError(mensajeDataNorm(err))
    }
  }
  await repo.transicionarSesion(id, ['EN_REVISION'], { estado: 'DESCARTADA' }, userId)
  return obtenerSesion(id)
}

export async function reintentarSesion(id: number, userId: string) {
  const sesion = await repo.getSesionConDatos(id)
  if (!sesion) throw new NotFoundError('Sesión de carga', String(id))
  exigirCreador(sesion, userId)
  if (sesion.estado !== 'ERROR' || !sesion.sesionRevisionId || sesion.datosConfirmados == null) {
    throw new ConflictError('Solo se puede reintentar una carga asistida confirmada que terminó con error')
  }
  if (sesion.recepcionId != null && (await repo.getSesionActivaDeRecepcion(sesion.recepcionId))) {
    throw new ConflictError('La Recepción tiene otra carga asistida en curso')
  }
  await repo.transicionarSesion(id, ['ERROR'], { estado: 'CONFIRMANDO', resultado: undefined }, userId)
  await encolarCargaLineas(id, (await empresaDeSesionActual())!)
  return obtenerSesion(id)
}

async function empresaDeSesionActual() {
  return empresaContext.getStore()?.empresaId ?? null
}

// ─── Webhooks de DataNorm (§5.2 paso 5.3 y §5.4) ─────────────────────────────
// Sin sesión de usuario: se ubica la sesión (y su empresa) por el id de la
// sesión de revisión, se fija el contexto de empresa y recién ahí se verifica
// la firma X-Firma con el secreto de la integración de esa empresa.

function leerIdSinVerificar(cuerpo: Buffer): string {
  try {
    const json = JSON.parse(cuerpo.toString('utf8')) as { id?: unknown }
    if (typeof json.id === 'string' && /^[0-9a-f-]{36}$/i.test(json.id)) return json.id
  } catch {
    /* cuerpo no JSON: se rechaza abajo */
  }
  throw new UnauthorizedError('Webhook inválido')
}

async function fijarEmpresaDeRevision(sesionRevisionId: string) {
  const empresaId = await repo.findEmpresaDeSesionRevision(sesionRevisionId)
  if (empresaId == null) throw new NotFoundError('Sesión de carga')
  const store = empresaContext.getStore()
  if (store) store.empresaId = empresaId
  return empresaId
}

async function verificar<T>(lector: () => Promise<T>): Promise<T> {
  try {
    return await lector()
  } catch (err) {
    if (err instanceof FirmaWebhookInvalida) throw new UnauthorizedError('Firma de webhook inválida')
    throw err
  }
}

// ─── Lo leído y no reconocido (§5.1.c) ──────────────────────────────────────
// DataNorm no manda en la validación lo que leyó del archivo: se toma del
// resultado de la extracción de la revisión (no cambia durante la revisión,
// así que se guarda en memoria por revisión). Es una ayuda: si DataNorm no
// responde a tiempo, la validación sigue sin ella (el webhook tiene 10 s).

const LECTURAS_TTL_MS = 3 * 60 * 60_000
const LECTURAS_MAX = 300
const LECTURAS_TIEMPO_LIMITE_MS = 4_000
const cacheLecturas = new Map<string, { en: number; lecturas: Lecturas }>()

// Caché en memoria (no es un borrado de datos): al reabrir una revisión se
// re-normaliza lo leído y hay que volver a pedirlo.
function olvidarLecturas(sesionRevisionId: string) {
  cacheLecturas.delete(sesionRevisionId)
}

async function conTiempoLimite<T>(promesa: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const limite = new Promise<never>((_, rechazar) => {
    timer = setTimeout(() => rechazar(new Error(`DataNorm no respondió en ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([promesa, limite])
  } finally {
    clearTimeout(timer)
  }
}

async function lecturasDeRevision(config: ConfigExtraccion, sesionRevisionId: string): Promise<Lecturas> {
  const guardada = cacheLecturas.get(sesionRevisionId)
  if (guardada && Date.now() - guardada.en < LECTURAS_TTL_MS) return guardada.lecturas
  try {
    const lecturas = await conTiempoLimite(
      (async () => {
        const cliente = clienteDataNorm(config)
        const revision = await cliente.obtenerSesionRevision(sesionRevisionId)
        if (revision.extraccionId == null) return null
        const extraccion = await cliente.obtenerExtraccion(revision.extraccionId)
        return extraccion.estado === 'COMPLETADA' && extraccion.resultado ? lecturasDeResultado(extraccion.resultado) : null
      })(),
      LECTURAS_TIEMPO_LIMITE_MS,
    )
    if (!lecturas) return new Map()
    if (cacheLecturas.size >= LECTURAS_MAX) {
      const ahora = Date.now()
      for (const [id, v] of cacheLecturas) if (ahora - v.en >= LECTURAS_TTL_MS) cacheLecturas.delete(id)
      if (cacheLecturas.size >= LECTURAS_MAX) cacheLecturas.delete(cacheLecturas.keys().next().value!)
    }
    cacheLecturas.set(sesionRevisionId, { en: Date.now(), lecturas })
    return lecturas
  } catch (err) {
    logger.warn({ sesionRevisionId, err: mensajeDataNorm(err) }, 'Carga asistida: no se pudo leer la extracción para clasificar lo no reconocido')
    return new Map()
  }
}

async function clasificarLoNoReconocido(
  config: ConfigExtraccion,
  sesionRevisionId: string,
  recepcion: Awaited<ReturnType<typeof recepcionesService.obtenerRecepcion>>,
  filas: DatosRevisados['filas'],
) {
  const lecturas = await lecturasDeRevision(config, sesionRevisionId)
  if (lecturas.size === 0) return { errores: [], advertencias: [] }
  const instructivoIds = recepcion.instructivos.map((i) => i.instructivo.id)
  const [referencia, productoresEsperados] = await Promise.all([
    repo.getReferenciaParaValores(recepcion.ordenCompraId, instructivoIds),
    productoresEsperadosRecepcion(recepcion.ordenCompraId, instructivoIds),
  ])
  return clasificarNoReconocidos(filas, lecturas, { referencia, productoresEsperados })
}

export async function webhookValidacion(cuerpo: Buffer, firma: string | undefined) {
  const sesionRevisionId = leerIdSinVerificar(cuerpo)
  const empresaId = await fijarEmpresaDeRevision(sesionRevisionId)
  const config = await obtenerConfigExtraccion()
  if (!config) throw new UnauthorizedError('Carga asistida no habilitada')
  const solicitud = await verificar(() => leerSolicitudValidacion(cuerpo, firma, config.secretoWebhook))

  const sesion = await repo.getSesionPorRevision(solicitud.id)
  if (!sesion) throw new NotFoundError('Sesión de carga')
  if (solicitud.espacio !== espacioDeEmpresa(empresaId) || solicitud.referencia !== sesion.codigo) {
    throw new UnauthorizedError('La solicitud no corresponde a esta sesión')
  }
  if (sesion.estado !== 'EN_REVISION' || sesion.recepcionId == null) {
    throw new ConflictError('La carga asistida ya no está en revisión')
  }

  const recepcion = await recepcionesService.obtenerRecepcion(sesion.recepcionId)
  let respuesta: { errores: MensajeValidacion[]; advertencias: MensajeValidacion[] }
  if (!(await recepcionesService.admiteCarga(recepcion))) {
    respuesta = { errores: [{ mensaje: 'La Recepción ya fue procesada: no admite una nueva carga de líneas' }], advertencias: [] }
  } else {
    const [csgs, previos] = await Promise.all([csgsEsperados(recepcion), clasificarLoNoReconocido(config, solicitud.id, recepcion, solicitud.filas)])
    respuesta = await validarEnSeco(recepcionesService.paraMotor(recepcion), solicitud.filas, csgs, previos)
  }
  await repo.updateSesion(
    sesion.id,
    { ultimaValidacion: { errores: respuesta.errores.length, advertencias: respuesta.advertencias.length, en: new Date().toISOString() } },
    'datanorm',
  )
  return respuesta
}

export async function webhookResultado(cuerpo: Buffer, firma: string | undefined) {
  const sesionRevisionId = leerIdSinVerificar(cuerpo)
  const empresaId = await fijarEmpresaDeRevision(sesionRevisionId)
  const config = await obtenerConfigExtraccion()
  if (!config) throw new UnauthorizedError('Carga asistida no habilitada')
  const notificacion = await verificar(() => leerNotificacionSesionRevision(cuerpo, firma, config.secretoWebhook))

  const sesion = await repo.getSesionPorRevision(notificacion.id)
  if (!sesion) throw new NotFoundError('Sesión de carga')
  if (notificacion.estado === 'CANCELADA') {
    await repo.transicionarSesion(sesion.id, ['EN_REVISION'], { estado: 'DESCARTADA' }, 'datanorm')
  } else if (sesion.estado === 'EN_REVISION') {
    await encolarCargaLineas(sesion.id, empresaId)
  }
}

// ─── Carga de las líneas (job; §5.4) ─────────────────────────────────────────
// Corre dentro de empresaContext.run({ empresaId }) (ver carga-asistida.queue.ts).
// Idempotente: una sesión CARGADA no vuelve a cargar; la transición
// EN_REVISION/ERROR → CONFIRMANDO es compare-and-set.

export type ResultadoJob = 'CARGADA' | 'ERROR' | 'DESCARTADA' | 'SIN_CAMBIO'

export async function procesarSesion(id: number, ultimoIntento: boolean): Promise<ResultadoJob> {
  const sesion = await repo.getSesionConDatos(id)
  if (!sesion || !sesion.sesionRevisionId || sesion.recepcionId == null) return 'SIN_CAMBIO'
  if (['CARGADA', 'DESCARTADA'].includes(sesion.estado)) return 'SIN_CAMBIO'

  // Solo una sesión que ya está cargando (CONFIRMANDO) pasa a ERROR cuando se
  // agotan los intentos; una en revisión sigue abierta (el respaldo reintenta).
  let confirmando = sesion.estado === 'CONFIRMANDO'
  try {
    let datos: DatosRevisados | null = sesion.datosConfirmados ? datosRevisadosSchema.parse(sesion.datosConfirmados) : null
    let aceptadas = (sesion.advertenciasAceptadas as { mensaje: string }[] | null) ?? []

    if (sesion.estado === 'EN_REVISION') {
      const config = await obtenerConfigExtraccion()
      if (!config) throw new Error('La integración EXTRACCION no está activa')
      const real = await clienteDataNorm(config).obtenerSesionRevision(sesion.sesionRevisionId)
      if (real.estado === 'CANCELADA' || real.estado === 'VENCIDA') {
        await repo.transicionarSesion(id, ['EN_REVISION'], { estado: 'DESCARTADA' }, 'datanorm')
        return 'DESCARTADA'
      }
      if (real.estado !== 'CONFIRMADA') {
        // Sigue abierta: si DataNorm la reporta vencida por fecha, se descarta.
        // Manda el `venceEn` de la revisión (7 días sin confirmar, DataNorm
        // 0.8.0), no el del token; se sincroniza el guardado en FAS.
        const venceEn = new Date(real.venceEn)
        if (venceEn.getTime() < Date.now() - 60_000) {
          await repo.transicionarSesion(id, ['EN_REVISION'], { estado: 'DESCARTADA' }, 'datanorm')
          return 'DESCARTADA'
        }
        if (sesion.revisionVenceEn?.getTime() !== venceEn.getTime()) {
          await repo.updateSesion(id, { revisionVenceEn: venceEn }, 'datanorm')
        }
        return 'SIN_CAMBIO'
      }
      if (real.referencia !== sesion.codigo || !real.resultado) {
        await repo.transicionarSesion(id, ['EN_REVISION'], { estado: 'ERROR', resultado: { mensaje: 'Lo confirmado en DataNorm no corresponde a esta sesión' } }, 'datanorm')
        return 'ERROR'
      }
      datos = real.resultado
      aceptadas = real.advertenciasAceptadas
      const tomada = await repo.transicionarSesion(
        id,
        ['EN_REVISION'],
        {
          estado: 'CONFIRMANDO',
          datosConfirmados: datos,
          advertenciasAceptadas: aceptadas,
          extraccionId: real.extraccionId,
        },
        'datanorm',
      )
      if (!tomada) return 'SIN_CAMBIO'
      confirmando = true
    } else if (sesion.estado === 'CONFIRMANDO') {
      // Recuperación (§5.5): si la Recepción ya tiene pallets, la carga terminó.
      const recepcion = await recepcionesService.obtenerRecepcion(sesion.recepcionId)
      if (!(await recepcionesService.admiteCarga(recepcion)) && recepcion.estado === 'VALIDADA') {
        await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'CARGADA' }, 'datanorm')
        return 'CARGADA'
      }
    } else {
      return 'SIN_CAMBIO'
    }

    if (!datos) return 'SIN_CAMBIO'
    return await cargarLineas(id, sesion.recepcionId, sesion.usuarioId, datos, aceptadas)
  } catch (err) {
    if (ultimoIntento && confirmando) {
      await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'ERROR', resultado: { mensaje: mensajeDataNorm(err) } }, 'datanorm')
      return 'ERROR'
    }
    throw err
  }
}

async function cargarLineas(
  id: number,
  recepcionId: number,
  usuarioId: string,
  datos: DatosRevisados,
  aceptadas: { mensaje: string }[],
): Promise<ResultadoJob> {
  const recepcion = await recepcionesService.obtenerRecepcion(recepcionId)
  if (!(await recepcionesService.admiteCarga(recepcion))) {
    await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'ERROR', resultado: { mensaje: 'La Recepción ya no admite una carga de líneas' } }, usuarioId)
    return 'ERROR'
  }

  // Se revalida: los maestros o la OC pueden haber cambiado desde la validación.
  const validacion = await validarEnSeco(recepcionesService.paraMotor(recepcion), datos.filas, await csgsEsperados(recepcion))
  if (validacion.errores.length > 0) {
    await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'ERROR', resultado: { errores: validacion.errores } }, usuarioId)
    return 'ERROR'
  }
  const yaAceptadas = new Set(aceptadas.map((a) => a.mensaje))
  const nuevas = validacion.advertencias.filter((a) => !yaAceptadas.has(a.mensaje))
  if (nuevas.length > 0) {
    await repo.transicionarSesion(
      id,
      ['CONFIRMANDO'],
      { estado: 'ERROR', resultado: { mensaje: 'Aparecieron advertencias que no se aceptaron en la revisión', advertencias: nuevas } },
      usuarioId,
    )
    return 'ERROR'
  }

  const sesion = await repo.getSesion(id)
  const conDespacho = (await obtenerConfigDespacho()).modo === 'RECEPCION'
  const excel = await generarExcelSistema(datos.filas, conDespacho)
  try {
    await recepcionesService.cargarExcelAsistido(
      recepcionId,
      { nombre: `Carga_asistida_${sesion?.codigo ?? id}.xlsx`, datos: excel },
      templateSistema(conDespacho),
      { aceptarAdvertencias: validacion.advertencias.length > 0, userId: usuarioId },
    )
  } catch (err) {
    if (err instanceof BusinessError) {
      await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'ERROR', resultado: { mensaje: err.message, detalle: err.details ?? null } }, usuarioId)
      return 'ERROR'
    }
    throw err
  }
  await repo.transicionarSesion(id, ['CONFIRMANDO'], { estado: 'CARGADA', resultado: undefined }, usuarioId)
  return 'CARGADA'
}

// Job de respaldo: sesiones web abiertas o a medio cargar de todas las empresas.
export async function sesionesPendientes() {
  return repo.listSesionesPendientesTodas()
}
