import { Prisma } from '@prisma/client'
import { ForbiddenError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import { variedadesCubren } from '../../../shared/variedades-linea-cierre.js'
import * as repo from './notas-venta.repository.js'
import type { NotaVentaCreateInput, NotaVentaDetalleCreateInput, NotaVentaDetalleUpdateInput, NotaVentaUpdateInput } from './notas-venta.types.js'
import { rechazarCambioTemporada, temporadaDelRegistro } from '../../../shared/temporada-documento.js'

const TIPOS_CLIENTE = new Set(['CLIENTE_NACIONAL', 'CLIENTE_EXTRANJERO'])

// R4 (Docs/ventas.md): campos que se heredan y quedan bloqueados una vez
// asociado un Embarque a la NV. Comparación por clave/label — el valor no
// necesita cambiar realmente para listar el campo, la función de abajo ya
// filtra por diferencia real.
const CAMPOS_HEREDADOS_R4: { campo: keyof NotaVentaUpdateInput; label: string }[] = [
  { campo: 'clienteId', label: 'Cliente' },
  { campo: 'tipoEmbarqueId', label: 'Tipo de Embarque' },
  { campo: 'mercadoId', label: 'Mercado' },
  { campo: 'paisDestinoId', label: 'País Destino' },
  { campo: 'puertoDestinoId', label: 'Puerto Destino' },
  { campo: 'compradorContactoId', label: 'Comprador' },
  { campo: 'notifyId', label: 'Notify' },
  { campo: 'direccionId', label: 'Dirección' },
  { campo: 'direccionDetalle', label: 'Detalle de Dirección' },
  { campo: 'tipoFleteId', label: 'Tipo de Flete' },
  { campo: 'clausulaVentaId', label: 'Cláusula de Venta' },
  { campo: 'monedaId', label: 'Moneda' },
  { campo: 'tipoBlId', label: 'Tipo de BL' },
]

export interface ReferenciasHeader {
  clienteId: number
  exportadorId?: number | null
  compradorContactoId?: number | null
  notifyId?: number | null
  consignatarioId?: number | null
  tipoEmbarqueId: number
  mercadoId: number
  paisDestinoId: number
  puertoDestinoId?: number | null
  direccionId?: number | null
  monedaId: number
  modalidadVentaId?: number | null
  clausulaVentaId?: number | null
  tipoFleteId?: number | null
  tipoBlId?: number | null
  condicionPagoId?: number | null
  formaPagoId?: number | null
}

// Calidad / Condición "hasta" (2026-11-05; por línea desde 2026-11-09): cada
// una debe existir y estar vigente en la empresa activa. null/undefined = sin
// restricción. NotaVentaDetalle no es tenant: esta validación (consulta
// tenant-scoped) es la que impide referenciar una nota de otra empresa.
export async function validarCalidadHasta(notaCalidadHastaId?: number | null, notaCondicionHastaId?: number | null) {
  if (notaCalidadHastaId != null && !(await repo.getNotaCalidad(notaCalidadHastaId))) {
    throw new ValidationError('La Nota de Calidad "hasta" seleccionada no existe o está bloqueada')
  }
  if (notaCondicionHastaId != null && !(await repo.getNotaCondicion(notaCondicionHastaId))) {
    throw new ValidationError('La Nota de Condición "hasta" seleccionada no existe o está bloqueada')
  }
}

// Responsable de venta (2026-11-05): usuario vigente con acceso a la empresa
// activa, que sea responsable de venta (esResponsableVenta) o bien el propio
// usuario digitador (default). `vigente` = valor ya persistido: mantenerlo no
// se re-valida contra el flag (un usuario puede dejar de ser responsable sin
// romper la edición de Cierres antiguos).
async function validarResponsableVenta(responsableVentaId: string | null | undefined, userId: string, vigente?: string | null) {
  if (responsableVentaId == null || responsableVentaId === vigente) return
  const usuario = await repo.getUsuarioParaResponsable(responsableVentaId)
  if (!usuario) throw new ValidationError('El responsable de venta seleccionado no existe o no tiene acceso a la empresa')
  if (!usuario.esResponsableVenta && usuario.id !== userId) {
    throw new ValidationError('El usuario seleccionado no está marcado como responsable de venta')
  }
}

// NV-IE-004: valida existencia + vigencia (no eliminado/bloqueado) de cada
// referencia del encabezado, y consistencia cruzada (dirección↔cliente,
// puerto↔país/tipo de embarque).
// `validar.notify` / `validar.consignatario`: el tipo y la pertenencia a la
// lista del cliente (2026-11-05, rev.: Notify/Consignatario = el propio
// cliente si tiene ese tipo, o una entidad de EntidadRelacionCliente) se
// exigen solo cuando el valor se fija o cambia, o cambia el cliente — Cierres
// antiguos no deben quedar ineditables por datos previos a la regla.
interface ValidarRelaciones {
  notify: boolean
  consignatario: boolean
}
const VALIDAR_TODO: ValidarRelaciones = { notify: true, consignatario: true }

async function validarDelCliente(clienteId: number, entidadId: number, rol: 'NOTIFY' | 'CONSIGNATARIO', clienteTipos: string[]) {
  if (entidadId === clienteId && clienteTipos.includes(rol)) return
  if (entidadId !== clienteId && (await repo.esRelacionDeCliente(clienteId, entidadId, rol))) return
  const label = rol === 'NOTIFY' ? 'notify' : 'consignatario'
  throw new ValidationError(`El ${label} seleccionado no está asociado al cliente (revisa la ficha del cliente)`)
}

export async function validarReferenciasHeader(r: ReferenciasHeader, validar: ValidarRelaciones = VALIDAR_TODO) {
  const entidadIds = [r.clienteId, r.exportadorId, r.notifyId, r.consignatarioId].filter(
    (v): v is number => v != null,
  )
  const entidades = await repo.getEntidadTipos(entidadIds)
  const encontrados = new Map(entidades.map((e) => [e.id, e]))
  const faltantes = entidadIds.filter((id) => !encontrados.has(id))
  if (faltantes.length > 0) {
    throw new ValidationError(
      `Una o más entidades (cliente/exportador/notify/consignatario) no existen o están inactivas: ${faltantes.join(', ')}`,
    )
  }
  if (r.exportadorId != null) {
    const exportador = encontrados.get(r.exportadorId)
    if (exportador && !exportador.tipos.includes('EXPORTADORA')) {
      throw new ValidationError('La entidad seleccionada como exportador no tiene tipo Exportador')
    }
  }
  const cliente = encontrados.get(r.clienteId)
  if (cliente && !cliente.tipos.some((t) => TIPOS_CLIENTE.has(t))) {
    throw new ValidationError('La entidad seleccionada como cliente no tiene tipo Cliente Nacional/Extranjero')
  }
  if (validar.notify && r.notifyId != null) {
    const notify = encontrados.get(r.notifyId)
    if (notify && !notify.tipos.includes('NOTIFY')) {
      throw new ValidationError('La entidad seleccionada como notify no tiene tipo Notify')
    }
    await validarDelCliente(r.clienteId, r.notifyId, 'NOTIFY', cliente?.tipos ?? [])
  }
  // Supersesión 2026-08-13: antes "Cliente Final" sin validar tipo — ahora
  // exige CONSIGNATARIO, mismo criterio que el cliente.
  if (r.consignatarioId != null) {
    const consignatario = encontrados.get(r.consignatarioId)
    if (consignatario && !consignatario.tipos.includes('CONSIGNATARIO')) {
      throw new ValidationError('La entidad seleccionada como consignatario no tiene tipo Consignatario')
    }
    if (validar.consignatario) {
      await validarDelCliente(r.clienteId, r.consignatarioId, 'CONSIGNATARIO', cliente?.tipos ?? [])
    }
  }

  const [tipoEmbarque, mercado, paisDestino, moneda] = await Promise.all([
    repo.getTipoEmbarque(r.tipoEmbarqueId),
    repo.getMercado(r.mercadoId),
    repo.getPais(r.paisDestinoId),
    repo.getMoneda(r.monedaId),
  ])
  if (!tipoEmbarque) throw new ValidationError('El tipo de embarque seleccionado no existe o está bloqueado')
  if (!mercado) throw new ValidationError('El mercado seleccionado no existe o está bloqueado')
  if (!paisDestino) throw new ValidationError('El país destino seleccionado no existe o está bloqueado')
  if (!moneda) throw new ValidationError('La moneda seleccionada no existe o está bloqueada')

  // NV-IE-009: el país destino debe pertenecer al mercado seleccionado, para
  // la empresa activa (Fase 2b: MercadoPais, ya no un FK directo país->mercado).
  if (paisDestino && !(await repo.paisPerteneceAMercado(r.paisDestinoId, r.mercadoId))) {
    throw new ValidationError('El país destino no pertenece al mercado seleccionado')
  }

  if (r.puertoDestinoId != null) {
    const puerto = await repo.getPuerto(r.puertoDestinoId)
    if (!puerto) throw new ValidationError('El puerto destino seleccionado no existe o está bloqueado')
    if (puerto.paisId !== r.paisDestinoId) {
      throw new ValidationError('El puerto destino no pertenece al país destino seleccionado')
    }
    if (puerto.tipoEmbarqueId !== r.tipoEmbarqueId) {
      throw new ValidationError('El puerto destino no corresponde al tipo de embarque seleccionado')
    }
  }

  if (r.direccionId != null) {
    const direccion = await repo.getDireccion(r.direccionId)
    if (!direccion) throw new ValidationError('La dirección seleccionada no existe')
    if (direccion.entidadId !== r.clienteId) {
      throw new ValidationError('La dirección seleccionada no pertenece al cliente')
    }
  }

  if (r.compradorContactoId != null) {
    const contacto = await repo.getContactoDeEntidad(r.compradorContactoId, r.clienteId)
    if (!contacto) throw new ValidationError('El comprador (contacto) seleccionado no pertenece al cliente')
  }

  if (r.modalidadVentaId != null) {
    const modalidadVenta = await repo.getParametro(r.modalidadVentaId, 'MODALIDAD_VENTA')
    if (!modalidadVenta) throw new ValidationError('La modalidad de venta seleccionada no existe o está bloqueada')
  }

  if (r.clausulaVentaId != null) {
    const clausulaVenta = await repo.getClausulaVenta(r.clausulaVentaId)
    if (!clausulaVenta) throw new ValidationError('La cláusula de venta (Incoterm) seleccionada no existe o está bloqueada')
  }

  if (r.tipoFleteId != null) {
    const tipoFlete = await repo.getParametro(r.tipoFleteId, 'TIPO_FLETE')
    if (!tipoFlete) throw new ValidationError('El tipo de flete seleccionado no existe o está bloqueado')
  }

  if (r.tipoBlId != null) {
    const tipoBl = await repo.getParametro(r.tipoBlId, 'TIPO_BL')
    if (!tipoBl) throw new ValidationError('El tipo de BL seleccionado no existe o está bloqueado')
  }

  if (r.condicionPagoId != null) {
    const condicionPago = await repo.getCondicionPago(r.condicionPagoId)
    if (!condicionPago) throw new ValidationError('La forma de pago (condición de pago) seleccionada no existe o está bloqueada')
  }

  if (r.formaPagoId != null) {
    const formaPago = await repo.getFormaPago(r.formaPagoId)
    if (!formaPago) throw new ValidationError('La forma de pago seleccionada no existe o está bloqueada')
  }
}

// Devuelve la etiqueta (Marca) ya resuelta para persistir en la línea.
export async function validarDetalle(data: Omit<NotaVentaDetalleCreateInput, 'precio'>): Promise<{ etiquetaId: number }> {
  const especie = await repo.getEspecie(data.especieId)
  if (!especie) throw new ValidationError('La especie seleccionada no existe o está bloqueada')

  const articulo = await repo.getArticuloTipo(data.articuloId)
  if (!articulo) throw new ValidationError('El artículo de embalaje seleccionado no existe')
  if (articulo.tipo !== 'EMBALAJE') {
    throw new ValidationError('El artículo de la línea debe ser de tipo Embalaje')
  }
  if (!articulo.activo) throw new ValidationError('El artículo de embalaje seleccionado está inactivo')

  // Etiqueta (Marca) de la línea: una sola, dentro del set permitido del artículo
  // (principal ∪ adicionales). FIJA (1 permitida) → se autocompleta; DINÁMICA
  // (>1) → debe venir elegida. Mismo criterio que OrdenCompraLinea.
  const permitidas = new Set<number>()
  if (articulo.etiquetaId != null) permitidas.add(articulo.etiquetaId)
  for (const a of articulo.etiquetasAdicionales) permitidas.add(a.etiquetaId)
  if (permitidas.size === 0) {
    throw new ValidationError(`El artículo "${articulo.descripcion}" no tiene etiqueta configurada — defínela en el maestro de Artículos`)
  }
  let etiquetaIdResuelta: number
  if (data.etiquetaId != null) {
    if (!permitidas.has(data.etiquetaId)) {
      throw new ValidationError(`La etiqueta seleccionada no está permitida para el artículo "${articulo.descripcion}"`)
    }
    etiquetaIdResuelta = data.etiquetaId
  } else if (permitidas.size === 1) {
    etiquetaIdResuelta = [...permitidas][0] // etiqueta fija heredada del maestro
  } else {
    throw new ValidationError(`El artículo "${articulo.descripcion}" tiene etiqueta dinámica — selecciona la etiqueta`)
  }

  // Varias variedades (2026-12-14): "Todas" no necesita lista; si no, al
  // menos una, todas vigentes y de la especie de la línea.
  if (!data.variedadesTodas) {
    const ids = [...new Set(data.variedadIds)]
    if (ids.length === 0) throw new ValidationError('Selecciona al menos una variedad (o Todas)')
    const variedades = await repo.getVariedades(ids)
    if (variedades.length !== ids.length) throw new ValidationError('Una o más variedades seleccionadas no existen o están bloqueadas')
    if (variedades.some((v) => v.especieId !== data.especieId)) {
      throw new ValidationError('Una variedad seleccionada no pertenece a la especie de la línea')
    }
  }

  if (data.categoriaId != null) {
    const categoria = await repo.getCategoria(data.categoriaId)
    if (!categoria) throw new ValidationError('La categoría seleccionada no existe o está bloqueada')
    if (categoria.especieId !== data.especieId) {
      throw new ValidationError('La categoría seleccionada no pertenece a la especie de la línea')
    }
  }

  if (data.tipoPalletId != null) {
    const tipoPallet = await repo.getTipoPallet(data.tipoPalletId)
    if (!tipoPallet) throw new ValidationError('El tipo de pallet seleccionado no existe o está bloqueado')
  }

  const calibres = await repo.getCalibresActivos(data.calibreIds)
  if (calibres.length !== new Set(data.calibreIds).size) {
    throw new ValidationError('Uno o más calibres seleccionados no existen o están bloqueados')
  }
  if (calibres.some((c) => c.especieId !== data.especieId)) {
    throw new ValidationError('Uno o más calibres no pertenecen a la especie de la línea')
  }

  return { etiquetaId: etiquetaIdResuelta }
}

// Las FK a mantenedores/entidades opcionales (comprador, notify, dirección, etc.)
// no se validan una a una: se deja que la restricción de BD las rechace y se
// traduce a un error de negocio tipado (evita listar ~15 checks de existencia).
async function ejecutarConFkTraducida<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
      throw new ValidationError('Una o más referencias (cliente, mercado, país, moneda, etc.) no son válidas')
    }
    throw err
  }
}

export async function listarNotasVenta(
  page: number,
  limit: number,
  userId: string,
  clienteId?: number,
  temporadaId?: number,
  especieId?: number,
  q?: string,
  estadoOc?: repo.EstadoListadoCierre[],
  incluirEliminados = false,
) {
  const [{ data, total }, editaAjenos] = await Promise.all([
    repo.listNotasVenta(page, limit, clienteId, temporadaId, especieId, q, estadoOc, incluirEliminados),
    repo.usuarioPuedeEditarCierresAjenos(userId),
  ])
  // puedeEditar por fila (2026-11-09): la UI ofrece Editar/Cerrar/Eliminar
  // solo si el usuario es el creador o tiene el permiso de editar ajenos.
  // Un Cierre eliminado es solo vista (2026-12-10).
  const conPermiso = data.map((d) => ({ ...d, puedeEditar: d.eliminadoEn == null && (d.creadoPor === userId || editaAjenos) }))
  return { data: conPermiso, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

export async function obtenerNotaVenta(id: number) {
  const notaVenta = await repo.getNotaVentaById(id)
  if (!notaVenta) throw new NotFoundError('Nota de Venta', String(id))
  return notaVenta
}

// Bloqueo del Cierre (2026-09-28): con la NV cerrada no se edita nada (encabezado,
// líneas, ni se borra) hasta reabrirla (permiso VENTAS_REABRIR_CIERRE).
function requireAbierta(nv: { cerradoEn: Date | null }) {
  if (nv.cerradoEn) {
    throw new ValidationError('Este Cierre Comercial está cerrado (bloqueado). Reábrelo para poder modificarlo.')
  }
}

// Edición restringida al creador (2026-11-09): mientras el Cierre está abierto,
// solo quien lo creó puede modificarlo (encabezado, líneas, eliminar, cerrar),
// salvo un usuario con el permiso de USUARIO `puedeEditarCierresAjenos`. Se
// suma al nivel TOTAL del perfil (requireLevel en las rutas). Ver, duplicar y
// reabrir no se restringen (reabrir sigue con VENTAS_REABRIR_CIERRE).
export async function puedeEditarCierre(nv: { creadoPor: string }, userId: string): Promise<boolean> {
  if (nv.creadoPor === userId) return true
  return repo.usuarioPuedeEditarCierresAjenos(userId)
}

async function requireEditorCierre(nv: { creadoPor: string }, userId: string) {
  if (await puedeEditarCierre(nv, userId)) return
  const nombre = await repo.getNombreUsuario(nv.creadoPor)
  throw new ForbiddenError(
    `Este Cierre Comercial fue creado por ${nombre ?? 'otro usuario'}; solo quien lo creó (o un usuario autorizado para editar Cierres de otros) puede modificarlo.`,
  )
}

// GET de un Cierre para la pantalla: agrega el nombre del creador y si el
// usuario actual puede editarlo (la UI deja el Cierre en solo lectura si no).
// Con incluirEliminado (2026-12-10) devuelve también un Cierre eliminado, en
// solo lectura (puedeEditar=false). Las mutaciones siguen usando obtenerNotaVenta.
export async function obtenerNotaVentaParaUsuario(id: number, userId: string, incluirEliminado = false) {
  const nv = await repo.getNotaVentaById(id, incluirEliminado)
  if (!nv) throw new NotFoundError('Nota de Venta', String(id))
  const [creadoPorNombre, puedeEditar] = await Promise.all([repo.getNombreUsuario(nv.creadoPor), puedeEditarCierre(nv, userId)])
  return { ...nv, creadoPorNombre, puedeEditar: nv.eliminadoEn == null && puedeEditar }
}

export async function cerrarNotaVenta(id: number, userId: string) {
  const nv = await obtenerNotaVenta(id)
  if (nv.cerradoEn) throw new ValidationError('Este Cierre Comercial ya está cerrado')
  await requireEditorCierre(nv, userId)
  return repo.cerrarNotaVenta(id, userId)
}

export async function reabrirNotaVenta(id: number, userId: string) {
  const nv = await obtenerNotaVenta(id)
  if (!nv.cerradoEn) throw new ValidationError('Este Cierre Comercial no está cerrado')
  return repo.reabrirNotaVenta(id, userId)
}

// Exportador por defecto (EXPORTADORA de la empresa activa) — para que el form
// del Cierre lo precargue.
export async function obtenerExportadorPorDefecto() {
  return repo.getExportadorPorDefecto()
}

export async function listarResponsablesVenta() {
  return repo.listResponsablesVenta()
}

export async function crearNotaVenta(body: NotaVentaCreateInput, creadoPor: string) {
  // Exportador OBLIGATORIO (2026-11-30): si no viene, se usa el de la empresa
  // activa. Supersede AVR-QA-R1-001 ("Sin exportador" ya no existe).
  if (body.exportadorId == null) {
    body = { ...body, exportadorId: await exportadorPorDefectoObligatorio() }
  }
  // Responsable de venta: por defecto el usuario digitador (si se omite).
  if (body.responsableVentaId === undefined) body = { ...body, responsableVentaId: creadoPor }
  // Temporada (2026-11-16): la del selector superior (cabecera X-Temporada-Id).
  const temporadaId = await temporadaDelRegistro(body.fecha, body.temporadaId)
  body = { ...body, temporadaId }
  await validarReferenciasHeader(body)
  await validarResponsableVenta(body.responsableVentaId, creadoPor)
  return ejecutarConFkTraducida(() => repo.createNotaVenta({ ...body, temporadaId }, creadoPor))
}

// Exportador por defecto obligatorio (2026-11-30): la entidad EXPORTADORA de la
// empresa activa. Si no existe, el error indica cómo resolverlo.
export async function exportadorPorDefectoObligatorio(): Promise<number> {
  const porDefecto = await repo.getExportadorPorDefecto()
  if (!porDefecto) {
    throw new ValidationError(
      'El exportador es obligatorio y no se encontró la exportadora de la empresa activa: crea (o marca con tipo Exportador) la entidad con el RUT de la empresa en Entidades, o selecciona un exportador.',
    )
  }
  return porDefecto.id
}

export async function actualizarNotaVenta(id: number, body: NotaVentaUpdateInput, actualizadoPor: string) {
  const existente = await obtenerNotaVenta(id)
  // Exportador obligatorio (2026-11-30): no se puede quitar. Los Cierres antiguos
  // sin exportador lo toman de la empresa activa al editarse.
  if (body.exportadorId === null || (body.exportadorId === undefined && existente.exportadorId == null)) {
    body = { ...body, exportadorId: await exportadorPorDefectoObligatorio() }
  }
  requireAbierta(existente)
  await requireEditorCierre(existente, actualizadoPor)
  rechazarCambioTemporada(body.temporadaId, existente.temporadaId)

  // Instructivo de Embalaje (compras.md) no bloquea edición/borrado de la
  // Nota de Venta: es un documento independiente, sin relación de herencia
  // definida. El Instructivo de Embarque (ventas.md R3/R4) sí bloquea — el
  // módulo Embarque tiene una versión mínima implementada (id, notaVentaId,
  // numeroInstructivo) que ya sostiene "Generar Embarque"; el folio
  // autogenerado (R10, 2026-08-13) usa el Tipo de Embarque de la NV en ese
  // momento, así que dejar sin bloquear estos campos podía dejar el folio
  // ya emitido con un prefijo que ya no correspondía (IMP-QA-R1-004).
  const embarques = await repo.countEmbarques(id)
  if (embarques > 0) {
    const camposModificados = CAMPOS_HEREDADOS_R4.filter(
      ({ campo }) => body[campo] !== undefined && body[campo] !== existente[campo],
    )
    if (camposModificados.length > 0) {
      throw new ValidationError(
        `No se puede modificar ${camposModificados.map((c) => c.label).join(', ')}: este Cierre Comercial ya tiene un Embarque asociado (campos heredados, ventas.md R4).`,
      )
    }
  }

  const efectivo: ReferenciasHeader = {
    clienteId: body.clienteId ?? existente.clienteId,
    exportadorId: body.exportadorId ?? existente.exportadorId,
    compradorContactoId: body.compradorContactoId !== undefined ? body.compradorContactoId : existente.compradorContactoId,
    notifyId: body.notifyId !== undefined ? body.notifyId : existente.notifyId,
    consignatarioId: body.consignatarioId !== undefined ? body.consignatarioId : existente.consignatarioId,
    tipoEmbarqueId: body.tipoEmbarqueId ?? existente.tipoEmbarqueId,
    mercadoId: body.mercadoId ?? existente.mercadoId,
    paisDestinoId: body.paisDestinoId ?? existente.paisDestinoId,
    puertoDestinoId: body.puertoDestinoId !== undefined ? body.puertoDestinoId : existente.puertoDestinoId,
    direccionId: body.direccionId !== undefined ? body.direccionId : existente.direccionId,
    monedaId: body.monedaId ?? existente.monedaId,
    modalidadVentaId: body.modalidadVentaId !== undefined ? body.modalidadVentaId : existente.modalidadVentaId,
    clausulaVentaId: body.clausulaVentaId !== undefined ? body.clausulaVentaId : existente.clausulaVentaId,
    tipoFleteId: body.tipoFleteId !== undefined ? body.tipoFleteId : existente.tipoFleteId,
    tipoBlId: body.tipoBlId !== undefined ? body.tipoBlId : existente.tipoBlId,
    condicionPagoId: body.condicionPagoId !== undefined ? body.condicionPagoId : existente.condicionPagoId,
    formaPagoId: body.formaPagoId !== undefined ? body.formaPagoId : existente.formaPagoId,
  }
  const cambiaCliente = body.clienteId !== undefined && body.clienteId !== existente.clienteId
  await validarReferenciasHeader(efectivo, {
    notify: cambiaCliente || (body.notifyId !== undefined && body.notifyId !== existente.notifyId),
    consignatario: cambiaCliente || (body.consignatarioId !== undefined && body.consignatarioId !== existente.consignatarioId),
  })
  if (body.responsableVentaId !== undefined) {
    await validarResponsableVenta(body.responsableVentaId, actualizadoPor, existente.responsableVentaId)
  }

  return ejecutarConFkTraducida(() => repo.updateNotaVenta(id, body, actualizadoPor))
}

// Duplicar (2026-11-05): no exige que el origen esté abierto (duplicar un
// Cierre cerrado es justamente el caso típico). El responsable del nuevo
// Cierre es el usuario que duplica (regla "digitador"). Las referencias del
// origen se re-validan: si algún maestro quedó bloqueado/eliminado desde
// entonces, se rechaza con el mismo mensaje que al crear.
export async function duplicarNotaVenta(id: number, userId: string) {
  const origen = await obtenerNotaVenta(id)
  await validarReferenciasHeader(origen, { notify: false, consignatario: false })
  for (const d of origen.detalles) {
    await validarCalidadHasta(d.notaCalidadHasta?.id ?? null, d.notaCondicionHasta?.id ?? null)
  }
  // El duplicado es un Cierre nuevo: toma la temporada del selector superior.
  const temporadaId = await temporadaDelRegistro(new Date(), origen.temporadaId)
  // Exportador obligatorio (2026-11-30): si el origen no tenía, el de la empresa.
  const exportadorId = origen.exportadorId ?? (await exportadorPorDefectoObligatorio())
  return ejecutarConFkTraducida(() => repo.duplicarNotaVenta(id, userId, userId, temporadaId, exportadorId))
}

export async function eliminarNotaVenta(id: number, eliminadoPor: string) {
  const nv = await obtenerNotaVenta(id)
  requireAbierta(nv)
  await requireEditorCierre(nv, eliminadoPor)
  // R3 (Docs/ventas.md): no se puede eliminar una NV con Embarque asociado.
  const embarques = await repo.countEmbarques(id)
  if (embarques > 0) {
    throw new ValidationError('No se puede eliminar un Cierre Comercial que ya tiene un Embarque asociado')
  }
  await repo.softDeleteNotaVenta(id, eliminadoPor)
}

export async function agregarDetalle(notaVentaId: number, body: NotaVentaDetalleCreateInput, userId: string) {
  const nv = await obtenerNotaVenta(notaVentaId)
  requireAbierta(nv)
  await requireEditorCierre(nv, userId)
  const { etiquetaId } = await validarDetalle(body)
  await validarCalidadHasta(body.notaCalidadHastaId, body.notaCondicionHastaId)
  return repo.addDetalle(notaVentaId, { ...body, etiquetaId })
}

async function obtenerDetalleDeNotaVenta(notaVentaId: number, detalleId: number, userId: string) {
  // La Nota de Venta se valida primero vía la consulta tenant-scoped
  // (obtenerNotaVenta) — NotaVentaDetalle no es un modelo tenant, así que sin
  // esto una línea de otra empresa sería alcanzable si el atacante conoce
  // ambos IDs (FAS-EMP-F3-VEN-R1-001).
  const nv = await obtenerNotaVenta(notaVentaId)
  requireAbierta(nv)
  await requireEditorCierre(nv, userId)
  const detalle = await repo.getDetalleById(detalleId)
  if (!detalle || detalle.notaVentaId !== notaVentaId) {
    throw new NotFoundError('Línea de detalle', String(detalleId))
  }
}

function calibresIguales(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return b.every((id) => setA.has(id))
}

// Una vez que una línea del Cierre tiene cajas comprometidas por alguna
// OrdenCompraLinea vigente (2026-08-23), especie/variedad/categoría/
// artículo/tipoPallet/calibres quedan bloqueados — esas OC ya copiaron esos
// valores server-side (ordenes-compra.service.ts resolverLineaDesdeCierre) y
// cambiarlos acá los dejaría desincronizados. `cajas` sigue editable, pero
// nunca por debajo de lo ya comprometido.
export async function actualizarDetalle(notaVentaId: number, detalleId: number, body: NotaVentaDetalleUpdateInput, userId: string) {
  await obtenerDetalleDeNotaVenta(notaVentaId, detalleId, userId)
  const comprometido = await repo.getCajasComprometidas(detalleId)
  if (comprometido > 0) {
    const actual = await repo.getDetalleParaComparar(detalleId)
    if (!actual) throw new NotFoundError('Línea de detalle', String(detalleId))
    const calibresActuales = actual.calibres.map((c) => c.calibreId)
    const cambiaIdentidad =
      body.especieId !== actual.especieId ||
      // Variedades (2026-12-14): se pueden agregar, no quitar (las OC ya
      // tomaron alguna de las actuales).
      !variedadesCubren(body, actual) ||
      (body.categoriaId ?? null) !== actual.categoriaId ||
      body.articuloId !== actual.articuloId ||
      (body.tipoPalletId ?? null) !== actual.tipoPalletId ||
      !calibresIguales(body.calibreIds, calibresActuales)
    if (cambiaIdentidad) {
      throw new ValidationError(
        'No se puede modificar especie, quitar variedades, ni cambiar categoría, artículo, tipo de pallet o calibres: esta línea ya tiene cajas comprometidas por una Orden de Compra',
      )
    }
    if (body.cajas < comprometido) {
      throw new ValidationError(`No se pueden reducir las cajas por debajo de lo ya comprometido por Orden de Compra (${comprometido})`)
    }
  }
  const { etiquetaId } = await validarDetalle(body)
  // Solo se re-valida la nota que cambia: una línea cuya nota se bloqueó
  // después puede seguir editándose en sus otros campos (mismo criterio que
  // tenía el encabezado).
  const hastaActual = await repo.getDetalleCalidadHasta(detalleId)
  await validarCalidadHasta(
    body.notaCalidadHastaId != null && body.notaCalidadHastaId !== hastaActual?.notaCalidadHastaId ? body.notaCalidadHastaId : null,
    body.notaCondicionHastaId != null && body.notaCondicionHastaId !== hastaActual?.notaCondicionHastaId ? body.notaCondicionHastaId : null,
  )
  return repo.updateDetalle(detalleId, { ...body, etiquetaId }, userId)
}

export async function eliminarDetalle(notaVentaId: number, detalleId: number, userId: string) {
  await obtenerDetalleDeNotaVenta(notaVentaId, detalleId, userId)
  const comprometido = await repo.getCajasComprometidas(detalleId)
  if (comprometido > 0) {
    throw new ValidationError('No se puede eliminar una línea del Cierre Comercial que ya tiene cajas comprometidas por una Orden de Compra')
  }
  await repo.removeDetalle(detalleId, notaVentaId, userId)
}
