import { NotFoundError, ValidationError, ConflictError } from '../../../shared/errors.js'
import { normalizarRut, validarRutChileno } from '../../../shared/rut-validator.js'
import * as repo from './entidades.repository.js'
import type {
  EntidadCreateInput,
  EntidadUpdateInput,
  DireccionCreateInput,
  DireccionUpdateInput,
  ContactoCreateInput,
  ContactoUpdateInput,
} from './entidades.schema.js'
import type { TipoEntidad } from '@prisma/client'

// ─── Packing (2026-12-17) ─────────────────────────────────────────────────────
// - Todo Packing exige Nombre (descripción), Nombre SAG y CSP. CSP y Nombre SAG
//   solo aplican a Packing: en otros tipos no se guardan (la Planta deja de
//   pedir CSP; los valores antiguos quedan en BD, sin tocarlos).
// - Una Entidad no puede ser Productor y Packing a la vez: si un Productor marca
//   Packing como función adicional, se crea una Entidad Packing APARTE con su
//   mismo RUT (packingPropio) asociada a él (ProductorPacking).
// - Un Packing no valida unicidad de RUT (puede repetir el de su Productor).
const MENSAJE_PRODUCTOR_PACKING =
  'Un Productor no puede ser también Packing en la misma entidad: ingrese Nombre, Nombre SAG y CSP del packing para crearlo como entidad aparte, asociada al Productor'

function resolverTiposPacking(tipos: TipoEntidad[], conPackingPropio: boolean): TipoEntidad[] {
  const productorConPacking = tipos.includes('PRODUCTOR') && tipos.includes('PACKING')
  if (productorConPacking && !conPackingPropio) throw new ValidationError(MENSAJE_PRODUCTOR_PACKING)
  if (conPackingPropio && !productorConPacking) {
    throw new ValidationError('Los datos de packing propio solo aplican a un Productor que marca Packing como función adicional')
  }
  return productorConPacking ? tipos.filter((t) => t !== 'PACKING') : tipos
}

// RUT genérico de un Packing puro sin RUT (decisión 2026-09-21).
const RUT_GENERICO_PACKING = '1-9'

function esSoloPacking(tipos: TipoEntidad[]): boolean {
  return tipos.length === 1 && tipos[0] === 'PACKING'
}

function validarDatosPacking(tipos: TipoEntidad[], csp: string | null | undefined, nombreSag: string | null | undefined) {
  if (!tipos.includes('PACKING')) return
  if (!csp?.trim()) throw new ValidationError('El CSP es obligatorio para entidades de tipo Packing')
  if (!nombreSag?.trim()) throw new ValidationError('El Nombre SAG es obligatorio para entidades de tipo Packing')
}

// Código del Packing propio: "{código del Productor}-PK" (+ "-PK-2", "-PK-3"…
// si existe). El código del Productor se recorta ANTES de agregar el sufijo,
// para que el resultado no pase de 50 caracteres y el sufijo nunca se pierda
// (FAS-PP-R5-005).
const MAX_CODIGO_ENTIDAD = 50
async function codigoPackingPropio(codigoProductor: string): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const sufijo = n === 1 ? '-PK' : `-PK-${n}`
    const codigo = `${codigoProductor.slice(0, MAX_CODIGO_ENTIDAD - sufijo.length)}${sufijo}`
    if (!(await repo.findEntidadByCodigo(codigo))) return codigo
  }
  throw new ValidationError('No se pudo generar un código para el packing propio')
}

// RUT chileno: DV válido, forma canónica sin puntos y único entre las entidades
// que no son Packing. Devuelve el RUT normalizado.
async function validarRut(rut: string, tiposFinal: TipoEntidad[], excludeId?: number): Promise<string> {
  if (!validarRutChileno(rut)) {
    throw new ValidationError(`El identificador "${rut}" no es un RUT chileno válido`)
  }
  const normalizado = normalizarRut(rut)
  if (!tiposFinal.includes('PACKING')) {
    const existente = await repo.findEntidadByIdentificador(normalizado, excludeId)
    if (existente) throw new ValidationError(`Ya existe una entidad con identificador "${normalizado}"`)
  }
  return normalizado
}

// ─── Notify / Consignatarios del Cliente Extranjero (2026-11-05, rev.) ───────

type RolRelacion = 'NOTIFY' | 'CONSIGNATARIO'
const ROLES_RELACION: { rol: RolRelacion; campo: 'notifyIds' | 'consignatarioIds'; label: string }[] = [
  { rol: 'NOTIFY', campo: 'notifyIds', label: 'Notify' },
  { rol: 'CONSIGNATARIO', campo: 'consignatarioIds', label: 'Consignatario' },
]

export interface RelacionesCliente {
  notifyIds: number[]
  consignatarioIds: number[]
}

// Regla: un Cliente Extranjero tiene al menos un Notify y un Consignatario. Él
// mismo actúa como tal si tiene el TipoEntidad NOTIFY/CONSIGNATARIO; si no lo
// tiene, debe tener al menos otra entidad en ese rol. Cuando no tiene ninguna
// otra (p. ej. Carga Masiva, que no trae relaciones) se le agrega el tipo: "el
// mismo actuará como tal". Las entidades relacionadas deben existir en la
// empresa activa, estar activas, tener el tipo del rol y no ser el cliente.
// Si la entidad deja de ser Cliente Extranjero, sus relaciones se vacían.
async function normalizarRelacionesCliente(
  clienteId: number | null,
  tipos: TipoEntidad[],
  relaciones: RelacionesCliente,
): Promise<{ tipos: TipoEntidad[]; relaciones: RelacionesCliente }> {
  if (!tipos.includes('CLIENTE_EXTRANJERO')) {
    return { tipos, relaciones: { notifyIds: [], consignatarioIds: [] } }
  }
  const tiposEf = [...tipos]
  for (const { rol, campo, label } of ROLES_RELACION) {
    const ids = relaciones[campo]
    if (new Set(ids).size !== ids.length) throw new ValidationError(`Hay entidades ${label} repetidas`)
    if (clienteId != null && ids.includes(clienteId)) {
      throw new ValidationError(`El cliente no se agrega a sí mismo como ${label}: marca el tipo ${label} en la entidad`)
    }
    if (ids.length === 0 && !tiposEf.includes(rol)) tiposEf.push(rol)
    if (ids.length === 0) continue
    const encontradas = await repo.findEntidadesRelacionables(ids)
    const porId = new Map(encontradas.map((e) => [e.id, e]))
    for (const id of ids) {
      const e = porId.get(id)
      if (!e) throw new ValidationError(`La entidad ${label} ${id} no existe o está inactiva`)
      if (!e.tipos.includes(rol)) throw new ValidationError(`La entidad "${e.descripcion}" no tiene tipo ${label}`)
    }
  }
  return { tipos: tiposEf, relaciones }
}

// ─── Entidades ────────────────────────────────────────────────────────────────

export async function listarEntidades(
  page: number,
  limit: number,
  q?: string,
  tipo?: TipoEntidad,
  activo?: boolean,
  sort?: string,
) {
  const { data, total } = await repo.findAllEntidades(page, limit, q, tipo, activo, sort)
  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  }
}

export async function obtenerEntidad(id: number) {
  const entidad = await repo.findEntidadById(id)
  if (!entidad) throw new NotFoundError('Entidad', String(id))
  return entidad
}

export async function crearEntidad(
  input: EntidadCreateInput,
  userId: string,
  // Carga Masiva (2026-11-05): permitirSinTaxId deja crear un CLIENTE_EXTRANJERO sin
  // TaxID (se completa después); el alta manual por pantalla lo sigue exigiendo.
  opts?: { permitirSinTaxId?: boolean },
) {
  // R1: tipos.length >= 1 (ya validado por Zod, pero reforzamos)
  if (input.tipos.length < 1) {
    throw new ValidationError('Debe especificar al menos un tipo de entidad')
  }

  // R2: codigo único entre no eliminados
  const existenteCodigo = await repo.findEntidadByCodigo(input.codigo)
  if (existenteCodigo) {
    throw new ValidationError(`Ya existe una entidad con código "${input.codigo}"`)
  }

  // Validar país
  const pais = await repo.findPaisById(input.paisId)
  if (!pais) throw new NotFoundError('País', String(input.paisId))

  // Productor + Packing → Packing aparte (2026-12-17).
  const tiposFinal = resolverTiposPacking(input.tipos, !!input.packingPropio)

  // R3: DV y unicidad del identificador SOLO para entidades chilenas. Las
  // extranjeras (país ≠ Chile) pueden repetir el identificador —no tienen RUT
  // chileno y suelen compartir un placeholder (ej. 55555555-5). El RUT se
  // guarda sin puntos (2026-12-17) y un Packing puede repetir el de otra entidad.
  // Packing puro sin RUT → "1-9" (R3c e; FAS-PP-R2-003: no depende del cliente).
  let identificador = input.identificador?.trim() ? input.identificador : esSoloPacking(tiposFinal) ? RUT_GENERICO_PACKING : input.identificador
  if (identificador && pais.esPaisNacional) {
    identificador = await validarRut(identificador, tiposFinal)
  }

  // Giro obligatorio si el país es Chile, salvo un Packing puro (2026-09-21 /
  // 2026-12-17: identifica dónde se embaló la fruta; rara vez trae giro).
  if (pais.esPaisNacional && !input.giro && !esSoloPacking(tiposFinal)) {
    throw new ValidationError('El giro es obligatorio para entidades nacionales (Chile)')
  }

  // CSP y Nombre SAG obligatorios si es PACKING; TAXID si es CLIENTE_EXTRANJERO
  validarDatosPacking(tiposFinal, input.csp, input.nombreSag)
  if (input.tipos.includes('CLIENTE_EXTRANJERO') && !input.taxId && !opts?.permitirSinTaxId) {
    throw new ValidationError('El TAXID es obligatorio para entidades de tipo Cliente Extranjero')
  }
  const esPacking = tiposFinal.includes('PACKING')
  const packingPropio = input.packingPropio
    ? { ...input.packingPropio, codigo: await codigoPackingPropio(input.codigo) }
    : undefined

  const { notifyIds, consignatarioIds, packingPropio: _pp, ...datos } = input
  const norm = await normalizarRelacionesCliente(null, tiposFinal, {
    notifyIds: notifyIds ?? [],
    consignatarioIds: consignatarioIds ?? [],
  })
  return repo.createEntidad(
    {
      ...datos,
      identificador,
      csp: esPacking ? datos.csp : undefined,
      nombreSag: esPacking ? datos.nombreSag : undefined,
      tipos: norm.tipos,
    },
    norm.relaciones,
    userId,
    packingPropio,
  )
}

export async function actualizarEntidad(
  id: number,
  input: EntidadUpdateInput,
  userId: string,
) {
  const entidad = await repo.findEntidadById(id)
  if (!entidad) throw new NotFoundError('Entidad', String(id))

  // R1: tipos
  if (input.tipos !== undefined && input.tipos.length < 1) {
    throw new ValidationError('Debe especificar al menos un tipo de entidad')
  }

  // R2: codigo único
  if (input.codigo && input.codigo !== entidad.codigo) {
    const existente = await repo.findEntidadByCodigo(input.codigo, id)
    if (existente) {
      throw new ValidationError(`Ya existe una entidad con código "${input.codigo}"`)
    }
  }

  // País efectivo (el nuevo o el actual)
  const paisId = input.paisId ?? entidad.paisId
  const pais = await repo.findPaisById(paisId)
  if (!pais) throw new NotFoundError('País', String(paisId))

  // Productor + Packing → Packing aparte (2026-12-17). Una entidad antigua con
  // ambos tipos no se puede editar hasta separarlos.
  const tiposEntrada = input.tipos ?? entidad.tipos
  const tiposEfectivos = resolverTiposPacking(tiposEntrada, !!input.packingPropio)
  const tiposCambian = input.tipos !== undefined || tiposEfectivos.length !== tiposEntrada.length

  // R3: DV y unicidad del identificador SOLO para entidades chilenas (ver
  // crearEntidad). Si el request trae el RUT, se guarda normalizado.
  let identificadorEfectivo =
    input.identificador !== undefined ? input.identificador : entidad.identificador
  let identificadorNormalizado: string | null | undefined = input.identificador
  // Packing puro sin RUT → "1-9" (R3c e; FAS-PP-R2-003), también al editar.
  if (!identificadorEfectivo?.trim() && esSoloPacking(tiposEfectivos)) {
    identificadorEfectivo = RUT_GENERICO_PACKING
    identificadorNormalizado = RUT_GENERICO_PACKING
  }
  if (identificadorEfectivo && pais.esPaisNacional) {
    const normalizado = await validarRut(identificadorEfectivo, tiposEfectivos, id)
    if (identificadorNormalizado !== undefined) identificadorNormalizado = normalizado
  }

  // Giro obligatorio si país es Chile
  const giroEfectivo = input.giro !== undefined ? input.giro : entidad.giro
  if (pais.esPaisNacional && !giroEfectivo && !esSoloPacking(tiposEfectivos)) {
    throw new ValidationError('El giro es obligatorio para entidades nacionales (Chile)')
  }

  // CSP y Nombre SAG obligatorios si es PACKING; TAXID si es CLIENTE_EXTRANJERO
  // (valor efectivo: el nuevo si viene en el request, el actual en BD si no).
  const esPacking = tiposEfectivos.includes('PACKING')
  const cspEfectivo = input.csp !== undefined ? input.csp : entidad.csp
  const nombreSagEfectivo = input.nombreSag !== undefined ? input.nombreSag : entidad.nombreSag
  const taxIdEfectivo = input.taxId !== undefined ? input.taxId : entidad.taxId
  validarDatosPacking(tiposEfectivos, cspEfectivo, nombreSagEfectivo)
  if (tiposEfectivos.includes('CLIENTE_EXTRANJERO') && !taxIdEfectivo) {
    throw new ValidationError('El TAXID es obligatorio para entidades de tipo Cliente Extranjero')
  }
  const packingPropio = input.packingPropio
    ? { ...input.packingPropio, codigo: await codigoPackingPropio(input.codigo ?? entidad.codigo) }
    : undefined

  // Relaciones: estado EFECTIVO (lo que llega o lo persistido). Solo se
  // reescriben si el request las trae o cambian los tipos.
  const { notifyIds, consignatarioIds, packingPropio: _pp, ...datosEntrada } = input
  const datos = {
    ...datosEntrada,
    ...(identificadorNormalizado !== undefined ? { identificador: identificadorNormalizado } : {}),
    // CSP / Nombre SAG solo se guardan en un Packing.
    csp: esPacking ? datosEntrada.csp : undefined,
    nombreSag: esPacking ? datosEntrada.nombreSag : undefined,
  }
  let relaciones: RelacionesCliente | undefined
  let tipos = tiposCambian ? tiposEfectivos : undefined
  if (notifyIds !== undefined || consignatarioIds !== undefined || tiposCambian) {
    const actuales = entidad.relacionesComoCliente
    const norm = await normalizarRelacionesCliente(id, tiposEfectivos, {
      notifyIds: notifyIds ?? actuales.filter((r) => r.rol === 'NOTIFY').map((r) => r.entidadId),
      consignatarioIds: consignatarioIds ?? actuales.filter((r) => r.rol === 'CONSIGNATARIO').map((r) => r.entidadId),
    })
    relaciones = norm.relaciones
    if (norm.tipos.length !== tiposEfectivos.length) tipos = norm.tipos
  }

  return repo.updateEntidad(id, { ...datos, ...(tipos !== undefined ? { tipos } : {}) }, relaciones, userId, packingPropio)
}

export async function eliminarEntidad(id: number, userId: string) {
  const entidad = await repo.findEntidadById(id)
  if (!entidad) throw new NotFoundError('Entidad', String(id))

  // R7: verificar usos
  const usos = await repo.countEntidadUsos(id)
  if (usos > 0) {
    throw new ConflictError(
      `No se puede eliminar la entidad: está siendo utilizada en ${usos} documento${usos === 1 ? '' : 's'}`,
    )
  }

  await repo.softDeleteEntidad(id, userId)
}

// ─── Direcciones ──────────────────────────────────────────────────────────────

export async function crearDireccion(
  entidadId: number,
  input: DireccionCreateInput,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  // R2: codigo único por entidad entre no eliminados
  const existente = await repo.findDireccionByCodigo(input.codigo, entidadId)
  if (existente) {
    throw new ValidationError(
      `Ya existe una dirección con código "${input.codigo}" en esta entidad`,
    )
  }

  // Validar país de la dirección
  const pais = await repo.findPaisById(input.paisId)
  if (!pais) throw new NotFoundError('País', String(input.paisId))

  // R5: comunaId solo permitido si el país es Chile
  if (input.comunaId) {
    if (!pais.esPaisNacional) {
      throw new ValidationError(
        'La comuna solo puede asignarse en direcciones de Chile',
      )
    }
    const comuna = await repo.findComunaById(input.comunaId)
    if (!comuna) throw new NotFoundError('Comuna', String(input.comunaId))
  }

  // Puerto opcional: validar que exista en la empresa activa.
  if (input.puertoId != null) {
    const puerto = await repo.findPuertoActivo(input.puertoId)
    if (!puerto) throw new NotFoundError('Puerto', String(input.puertoId))
  }

  // R4 (D11, 2026-12-08): exactamente una dirección por defecto por entidad.
  // La primera queda por defecto aunque no venga marcada; marcar una desmarca
  // la anterior. Todo en una transacción con lock de la entidad (repo).
  return repo.createDireccionConDefecto(entidadId, input, userId)
}

export async function actualizarDireccion(
  entidadId: number,
  dirId: number,
  input: DireccionUpdateInput,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  const dir = await repo.findDireccionById(dirId, entidadId)
  if (!dir) throw new NotFoundError('Dirección', String(dirId))

  // R2: codigo único
  if (input.codigo && input.codigo !== dir.codigo) {
    const existente = await repo.findDireccionByCodigo(input.codigo, entidadId, dirId)
    if (existente) {
      throw new ValidationError(
        `Ya existe una dirección con código "${input.codigo}" en esta entidad`,
      )
    }
  }

  // País efectivo
  const paisId = input.paisId ?? dir.paisId
  const pais = await repo.findPaisById(paisId)
  if (!pais) throw new NotFoundError('País', String(paisId))

  // R5: comunaId
  const comunaId = input.comunaId !== undefined ? input.comunaId : dir.comunaId
  if (comunaId) {
    if (!pais.esPaisNacional) {
      throw new ValidationError(
        'La comuna solo puede asignarse en direcciones de Chile',
      )
    }
    const comuna = await repo.findComunaById(comunaId)
    if (!comuna) throw new NotFoundError('Comuna', String(comunaId))
  }

  // Puerto opcional: validar que exista en la empresa activa (si se envía).
  if (input.puertoId != null) {
    const puerto = await repo.findPuertoActivo(input.puertoId)
    if (!puerto) throw new NotFoundError('Puerto', String(input.puertoId))
  }

  // R4 (D11): la predeterminada no se desmarca sin marcar otra.
  if (input.esPorDefecto === false && dir.esPorDefecto) {
    throw new ValidationError(
      'La entidad debe tener una dirección por defecto: marque otra dirección como predeterminada en vez de desmarcar esta',
    )
  }

  return repo.updateDireccionConDefecto(entidadId, dirId, input, userId)
}

export async function eliminarDireccion(
  entidadId: number,
  dirId: number,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  const dir = await repo.findDireccionById(dirId, entidadId)
  if (!dir) throw new NotFoundError('Dirección', String(dirId))

  // QAS-SI-001: no eliminar si hay solicitudes de inspección vigentes que la usan
  const usos = await repo.countDireccionUsos(dirId)
  if (usos > 0) {
    throw new ConflictError(
      `No se puede eliminar la dirección: está siendo utilizada en ${usos} solicitud${usos === 1 ? '' : 'es'} de inspección vigente${usos === 1 ? '' : 's'}.`,
    )
  }

  // R4 (D11): si era la predeterminada, pasa a la más antigua vigente (repo,
  // en la misma transacción).
  await repo.softDeleteDireccionReasignandoDefecto(entidadId, dirId, userId)
}

// ─── Contactos ────────────────────────────────────────────────────────────────

export async function crearContacto(
  entidadId: number,
  input: ContactoCreateInput,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  // R2: codigo único por entidad entre no eliminados
  const existente = await repo.findContactoByCodigo(input.codigo, entidadId)
  if (existente) {
    throw new ValidationError(
      `Ya existe un contacto con código "${input.codigo}" en esta entidad`,
    )
  }

  // R9: representante legal único y con RUT válido
  if (input.esRepresentanteLegal) {
    if (!input.rut) {
      throw new ValidationError('El representante legal debe tener RUT')
    }
    if (!validarRutChileno(input.rut)) {
      throw new ValidationError(`El RUT "${input.rut}" no es válido`)
    }
    const repActual = await repo.findRepresentanteLegalActivo(entidadId)
    if (repActual) {
      throw new ValidationError('Ya existe un representante legal activo para esta entidad')
    }
  }

  return repo.createContacto(entidadId, { ...input, esComprador: input.esComprador ?? false }, userId)
}

export async function actualizarContacto(
  entidadId: number,
  conId: number,
  input: ContactoUpdateInput,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  const contacto = await repo.findContactoById(conId, entidadId)
  if (!contacto) throw new NotFoundError('Contacto', String(conId))

  // R2: codigo único
  if (input.codigo && input.codigo !== contacto.codigo) {
    const existente = await repo.findContactoByCodigo(input.codigo, entidadId, conId)
    if (existente) {
      throw new ValidationError(
        `Ya existe un contacto con código "${input.codigo}" en esta entidad`,
      )
    }
  }

  // R9: representante legal único y con RUT válido
  const esRepLegal = input.esRepresentanteLegal !== undefined
    ? input.esRepresentanteLegal
    : contacto.esRepresentanteLegal
  if (esRepLegal) {
    const rutEfectivo = input.rut !== undefined ? input.rut : (contacto as Record<string, unknown>).rut as string | null
    if (!rutEfectivo) {
      throw new ValidationError('El representante legal debe tener RUT')
    }
    if (!validarRutChileno(rutEfectivo)) {
      throw new ValidationError(`El RUT "${rutEfectivo}" no es válido`)
    }
    const repActual = await repo.findRepresentanteLegalActivo(entidadId, conId)
    if (repActual) {
      throw new ValidationError('Ya existe un representante legal activo para esta entidad')
    }
  }

  return repo.updateContacto(conId, input, userId)
}

export async function eliminarContacto(
  entidadId: number,
  conId: number,
  userId: string,
) {
  const entidad = await repo.findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))

  const contacto = await repo.findContactoById(conId, entidadId)
  if (!contacto) throw new NotFoundError('Contacto', String(conId))

  // QAS-SI-001: no eliminar si hay solicitudes de inspección vigentes que lo usan
  const usos = await repo.countContactoUsos(conId)
  if (usos > 0) {
    throw new ConflictError(
      `No se puede eliminar el contacto: está siendo utilizado en ${usos} solicitud${usos === 1 ? '' : 'es'} de inspección vigente${usos === 1 ? '' : 's'}.`,
    )
  }

  await repo.softDeleteContacto(conId, userId)
}
