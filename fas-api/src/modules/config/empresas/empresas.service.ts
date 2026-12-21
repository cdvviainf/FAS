import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { validarRutChileno } from '../../../shared/rut-validator.js'
import * as repo from './empresas.repository.js'
import { obtenerReglasCalce } from './reglas-calce.js'
import type {
  EmpresaCreateInput,
  EmpresaUpdateInput,
  DireccionCreateInput,
  DireccionUpdateInput,
  ContactoCreateInput,
  ContactoUpdateInput,
  TerminosOcInput,
  ReglasCalceInput,
  ConfigDespachoInput,
} from './empresas.schema.js'
import { obtenerConfigDespacho } from './despacho.js'
import {
  CAMPOS_CALCE_FIJOS,
  ETIQUETAS_CAMPO_CALCE,
  VALIDACIONES_CALCE,
  esCampoCalceValido,
  reglasDesdeFilas,
  type ValidacionCalce,
} from '../../../shared/reglas-calce.js'

// ─── Empresas ─────────────────────────────────────────────────────────────────

export async function listarEmpresas(page: number, limit: number, q?: string, activo?: boolean) {
  const { data, total } = await repo.findAllEmpresas(page, limit, q, activo)
  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  }
}

export async function obtenerEmpresa(id: number) {
  const empresa = await repo.findEmpresaById(id)
  if (!empresa) throw new NotFoundError('Empresa', String(id))
  return empresa
}

export async function crearEmpresa(input: EmpresaCreateInput, userId: string) {
  const existente = await repo.findEmpresaByCodigo(input.codigo)
  if (existente) {
    throw new ValidationError(`Ya existe una empresa con código "${input.codigo}"`)
  }

  await validarDireccionesNuevas(input.direcciones)
  validarContactosNuevos(input.contactos)

  // Empresa + direcciones + contactos se crean en una única escritura Prisma
  // (atómica) para no dejar la empresa en un estado parcial ni "quemar" su
  // código único si un hijo falla a mitad de camino.
  return repo.createEmpresaCompleta(input, userId)
}

async function validarDireccionesNuevas(direcciones: DireccionCreateInput[]) {
  const codigosVistos = new Set<string>()
  let defectosVistos = 0

  for (const dir of direcciones) {
    if (codigosVistos.has(dir.codigo)) {
      throw new ValidationError(`Código de dirección duplicado: "${dir.codigo}"`)
    }
    codigosVistos.add(dir.codigo)

    const pais = await repo.findPaisById(dir.paisId)
    if (!pais) throw new NotFoundError('País', String(dir.paisId))

    if (dir.comunaId) {
      if (!pais.esPaisNacional) {
        throw new ValidationError('La comuna solo puede asignarse en direcciones de Chile')
      }
      const comuna = await repo.findComunaById(dir.comunaId)
      if (!comuna) throw new NotFoundError('Comuna', String(dir.comunaId))
    }

    if (dir.esPorDefecto) defectosVistos++
  }

  if (defectosVistos > 1) {
    throw new ValidationError('Solo una dirección puede marcarse como principal')
  }
}

function validarContactosNuevos(contactos: ContactoCreateInput[]) {
  const codigosVistos = new Set<string>()
  let representantesVistos = 0

  for (const con of contactos) {
    if (codigosVistos.has(con.codigo)) {
      throw new ValidationError(`Código de contacto duplicado: "${con.codigo}"`)
    }
    codigosVistos.add(con.codigo)

    if (con.esRepresentanteLegal) {
      validarRutRepresentanteLegal(con.rut)
      representantesVistos++
    }
  }

  if (representantesVistos > 1) {
    throw new ValidationError('Solo un contacto puede marcarse como representante legal')
  }
}

export async function actualizarEmpresa(id: number, input: EmpresaUpdateInput, userId: string) {
  const empresa = await repo.findEmpresaById(id)
  if (!empresa) throw new NotFoundError('Empresa', String(id))

  if (input.codigo && input.codigo !== empresa.codigo) {
    const existente = await repo.findEmpresaByCodigo(input.codigo, id)
    if (existente) {
      throw new ValidationError(`Ya existe una empresa con código "${input.codigo}"`)
    }
  }

  return repo.updateEmpresa(id, input, userId)
}

export async function eliminarEmpresa(id: number, userId: string) {
  const empresa = await repo.findEmpresaById(id)
  if (!empresa) throw new NotFoundError('Empresa', String(id))
  await repo.softDeleteEmpresa(id, userId)
}

// ─── Direcciones ──────────────────────────────────────────────────────────────

export async function crearDireccion(empresaId: number, input: DireccionCreateInput, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const existente = await repo.findDireccionByCodigo(input.codigo, empresaId)
  if (existente) {
    throw new ValidationError(`Ya existe una dirección con código "${input.codigo}" en esta empresa`)
  }

  const pais = await repo.findPaisById(input.paisId)
  if (!pais) throw new NotFoundError('País', String(input.paisId))

  if (input.comunaId) {
    if (!pais.esPaisNacional) {
      throw new ValidationError('La comuna solo puede asignarse en direcciones de Chile')
    }
    const comuna = await repo.findComunaById(input.comunaId)
    if (!comuna) throw new NotFoundError('Comuna', String(input.comunaId))
  }

  if (input.esPorDefecto) {
    await repo.clearDireccionPorDefecto(empresaId)
  }

  return repo.createDireccion(empresaId, input, userId)
}

export async function actualizarDireccion(
  empresaId: number,
  dirId: number,
  input: DireccionUpdateInput,
  userId: string,
) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const dir = await repo.findDireccionById(dirId, empresaId)
  if (!dir) throw new NotFoundError('Dirección', String(dirId))

  if (input.codigo && input.codigo !== dir.codigo) {
    const existente = await repo.findDireccionByCodigo(input.codigo, empresaId, dirId)
    if (existente) {
      throw new ValidationError(`Ya existe una dirección con código "${input.codigo}" en esta empresa`)
    }
  }

  const paisId = input.paisId ?? dir.paisId
  const pais = await repo.findPaisById(paisId)
  if (!pais) throw new NotFoundError('País', String(paisId))

  const comunaId = input.comunaId !== undefined ? input.comunaId : dir.comunaId
  if (comunaId) {
    if (!pais.esPaisNacional) {
      throw new ValidationError('La comuna solo puede asignarse en direcciones de Chile')
    }
    const comuna = await repo.findComunaById(comunaId)
    if (!comuna) throw new NotFoundError('Comuna', String(comunaId))
  }

  if (input.esPorDefecto) {
    await repo.clearDireccionPorDefecto(empresaId, dirId)
  }

  return repo.updateDireccion(dirId, input, userId)
}

export async function eliminarDireccion(empresaId: number, dirId: number, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const dir = await repo.findDireccionById(dirId, empresaId)
  if (!dir) throw new NotFoundError('Dirección', String(dirId))

  await repo.softDeleteDireccion(dirId, userId)
}

// ─── Contactos ────────────────────────────────────────────────────────────────

function validarRutRepresentanteLegal(rut: string | null | undefined) {
  if (!rut || !rut.trim()) {
    throw new ValidationError('El RUT es requerido para el representante legal')
  }
  if (!validarRutChileno(rut.trim())) {
    throw new ValidationError('RUT inválido para el representante legal')
  }
}

export async function crearContacto(empresaId: number, input: ContactoCreateInput, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const existente = await repo.findContactoByCodigo(input.codigo, empresaId)
  if (existente) {
    throw new ValidationError(`Ya existe un contacto con código "${input.codigo}" en esta empresa`)
  }

  if (input.esRepresentanteLegal) {
    validarRutRepresentanteLegal(input.rut)
    const repActual = await repo.findRepresentanteLegalActivo(empresaId)
    if (repActual) {
      throw new ValidationError('Ya existe un representante legal activo para esta empresa')
    }
  }

  return repo.createContacto(empresaId, input, userId)
}

export async function actualizarContacto(
  empresaId: number,
  conId: number,
  input: ContactoUpdateInput,
  userId: string,
) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const contacto = await repo.findContactoById(conId, empresaId)
  if (!contacto) throw new NotFoundError('Contacto', String(conId))

  if (input.codigo && input.codigo !== contacto.codigo) {
    const existente = await repo.findContactoByCodigo(input.codigo, empresaId, conId)
    if (existente) {
      throw new ValidationError(`Ya existe un contacto con código "${input.codigo}" en esta empresa`)
    }
  }

  const esRepLegal = input.esRepresentanteLegal !== undefined
    ? input.esRepresentanteLegal
    : contacto.esRepresentanteLegal
  if (esRepLegal) {
    const rutEfectivo = input.rut !== undefined ? input.rut : contacto.rut
    validarRutRepresentanteLegal(rutEfectivo)
    const repActual = await repo.findRepresentanteLegalActivo(empresaId, conId)
    if (repActual) {
      throw new ValidationError('Ya existe un representante legal activo para esta empresa')
    }
  }

  return repo.updateContacto(conId, input, userId)
}

export async function eliminarContacto(empresaId: number, conId: number, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  const contacto = await repo.findContactoById(conId, empresaId)
  if (!contacto) throw new NotFoundError('Contacto', String(conId))

  await repo.softDeleteContacto(conId, userId)
}

// ─── Logo ─────────────────────────────────────────────────────────────────────

// Playwright renderiza el HTML del documento sin red (Etapa 4 §6) — el logo
// tiene que viajar embebido como data URI dentro del payload, no como URL.
// SVG entra igual: Chromium headless lo rasteriza sin problema como <img>.
const MIMES_LOGO_PERMITIDOS = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
const LOGO_TAMANO_MAX = 2 * 1024 * 1024 // 2MB — de sobra para un logo, el límite global de multipart es 10MB

export async function subirLogo(
  empresaId: number,
  archivo: { mime: string; datos: Buffer },
  subidoPor: string,
) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))

  if (!MIMES_LOGO_PERMITIDOS.has(archivo.mime)) {
    throw new ValidationError(`Formato de imagen no soportado: "${archivo.mime}". Usa PNG, JPEG, WebP o SVG.`)
  }
  if (archivo.datos.length > LOGO_TAMANO_MAX) {
    throw new ValidationError('El logo no puede superar los 2MB')
  }

  await repo.upsertLogo(empresaId, archivo, subidoPor)
}

export async function descargarLogo(empresaId: number) {
  const logo = await repo.findLogoConDatos(empresaId)
  if (!logo) throw new NotFoundError('Logo de la empresa', String(empresaId))
  return logo
}

export async function eliminarLogo(empresaId: number, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
  await repo.deleteLogo(empresaId, userId)
}

// ─── Términos de la Orden de Compra (2026-11-06, PDF OC v3) ───────────────────
export async function reemplazarTerminosOc(empresaId: number, input: TerminosOcInput, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
  const vacioANull = (t: string | null | undefined) => t?.trim() || null
  const reclamosCierre = input.reclamosCierre
    ? {
        textoEs: vacioANull(input.reclamosCierre.textoEs),
        textoEn: vacioANull(input.reclamosCierre.textoEn),
        refEs: vacioANull(input.reclamosCierre.refEs),
        refEn: vacioANull(input.reclamosCierre.refEn),
      }
    : undefined
  const clausulas = await repo.reemplazarTerminosOc(
    empresaId,
    { notaEs: vacioANull(input.notaEs), notaEn: vacioANull(input.notaEn), clausulas: input.clausulas, reclamosCierre },
    userId,
  )
  return { notaTerminosOcEs: vacioANull(input.notaEs), notaTerminosOcEn: vacioANull(input.notaEn), clausulasOc: clausulas, reclamosCierre }
}

// ─── Reglas de validación por empresa (2026-12-20, Docs/empresas.md) ─────────
// Catálogo completo con el estado de cada campo (sin fila = activo). Especie y
// Artículo se informan como fijos (siempre activos, no editables).
function catalogoReglasCalce(filas: { validacion: string; campo: string; activo: boolean }[]) {
  const reglas = reglasDesdeFilas(filas)
  return (Object.keys(VALIDACIONES_CALCE) as ValidacionCalce[]).map((validacion) => ({
    validacion,
    descripcion: VALIDACIONES_CALCE[validacion].descripcion,
    campos: [
      ...CAMPOS_CALCE_FIJOS.map((campo) => ({ campo, etiqueta: ETIQUETAS_CAMPO_CALCE[campo], fijo: true, activo: true })),
      ...VALIDACIONES_CALCE[validacion].campos.map((campo) => ({
        campo,
        etiqueta: ETIQUETAS_CAMPO_CALCE[campo] ?? campo,
        fijo: false,
        activo: !reglas.inactivos.has(`${validacion}.${campo}`),
      })),
    ],
  }))
}

export async function listarReglasCalce(empresaId: number) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
  return catalogoReglasCalce(await repo.getReglasCalce(empresaId))
}

export async function guardarReglasCalce(empresaId: number, input: ReglasCalceInput, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
  const invalidos = input.reglas.filter((r) => !esCampoCalceValido(r.validacion, r.campo))
  if (invalidos.length > 0) {
    throw new ValidationError(
      `Campos no configurables: ${invalidos.map((r) => `${r.validacion}.${r.campo}`).join(', ')} (Especie y Artículo se validan siempre)`,
    )
  }
  const claves = input.reglas.map((r) => `${r.validacion}.${r.campo}`)
  if (new Set(claves).size !== claves.length) throw new ValidationError('Hay campos repetidos en las reglas')
  return catalogoReglasCalce(await repo.guardarReglasCalce(empresaId, input.reglas, userId))
}

// Reglas efectivas de la empresa del request: solo los campos INACTIVOS, como
// "VALIDACION.CAMPO" (vacío = todo activo).
export async function reglasCalceActual() {
  const reglas = await obtenerReglasCalce()
  return { inactivos: [...reglas.inactivos] }
}

// ─── Modo de despacho (2026-12-20, Docs/empresas.md "Fase 2") ────────────────
export async function guardarConfigDespacho(empresaId: number, input: ConfigDespachoInput, userId: string) {
  const empresa = await repo.findEmpresaById(empresaId)
  if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
  return repo.guardarConfigDespacho(
    empresaId,
    { modoDespacho: input.modoDespacho, datosDespachoObligatorios: [...new Set(input.datosDespachoObligatorios)] },
    userId,
  )
}

// Configuración de despacho de la empresa del request (para la UI).
export async function configDespachoActual() {
  const config = await obtenerConfigDespacho()
  return { modoDespacho: config.modo, datosDespachoObligatorios: [...config.obligatorios] }
}
