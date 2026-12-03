import { randomBytes } from 'node:crypto'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { EmpresaRequeridaError, ForbiddenError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import { hashSecretoCliente } from '../../../plugins/auth-guard.js'
import { ENDPOINTS_EXTERNOS, MAESTROS_CATALOGO } from '../../externo/externo.catalogo.js'
import * as repo from './clientes-api.repository.js'
import type { ClienteApiCreateBody, ClienteApiUpdateBody } from './clientes-api.schema.js'

type Nivel = 'SIN_ACCESO' | 'LECTURA' | 'TOTAL'
type Accesos = Map<string, Nivel>
const RANGO: Record<Nivel, number> = { SIN_ACCESO: 0, LECTURA: 1, TOTAL: 2 }

function empresaActiva(): number {
  const empresaId = getEmpresaIdActual()
  if (!empresaId) throw new EmpresaRequeridaError()
  return empresaId
}

function tiene(accesos: Accesos, item: string, nivel: Nivel) {
  return RANGO[accesos.get(item) ?? 'SIN_ACCESO'] >= RANGO[nivel]
}

// Sin escalamiento (api-externa.md §3.4): solo se otorga lo que el propio
// administrador tiene — endpoint con su ítem/nivel; maestro con LECTURA en su
// mantenedor.
function endpointOtorgable(codigo: string, accesos: Accesos) {
  const e = ENDPOINTS_EXTERNOS.find((x) => x.codigo === codigo)
  return !!e && (e.itemMenu == null || tiene(accesos, e.itemMenu, e.nivel as Nivel))
}
function maestroOtorgable(codigo: string, accesos: Accesos) {
  const m = MAESTROS_CATALOGO.find((x) => x.codigo === codigo)
  return !!m && tiene(accesos, m.itemMenu, 'LECTURA')
}

function validarOtorgables(endpoints: string[], maestros: string[], accesos: Accesos) {
  const noEndpoints = endpoints.filter((e) => !endpointOtorgable(e, accesos))
  const noMaestros = maestros.filter((m) => !maestroOtorgable(m, accesos))
  if (noEndpoints.length || noMaestros.length) {
    throw new ForbiddenError(
      `No puedes otorgar permisos que no tienes: ${[...noEndpoints, ...noMaestros].join(', ')}.`,
    )
  }
}

// Los maestros solo tienen sentido con MAESTROS_GET habilitado.
function normalizarMaestros(endpoints: string[], maestros: string[]) {
  return endpoints.includes('MAESTROS_GET') ? [...new Set(maestros)] : []
}

function estado(c: { revocadoEn: Date | null; expiraEn: Date | null; activo: boolean }): 'ACTIVO' | 'INACTIVO' | 'REVOCADO' | 'EXPIRADO' {
  if (c.revocadoEn) return 'REVOCADO'
  if (c.expiraEn && c.expiraEn <= new Date()) return 'EXPIRADO'
  return c.activo ? 'ACTIVO' : 'INACTIVO'
}

function fechaExpiracion(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const d = new Date(`${iso}T23:59:59.999Z`)
  if (d <= new Date()) throw new ValidationError('La fecha de expiración debe ser futura')
  return d
}

function nuevoSecreto() {
  return randomBytes(32).toString('base64url')
}

export function catalogo(accesos: Accesos) {
  return {
    endpoints: ENDPOINTS_EXTERNOS.map((e) => ({
      codigo: e.codigo, etiqueta: e.etiqueta, metodo: e.metodo, ruta: e.ruta, descripcion: e.descripcion, otorgable: endpointOtorgable(e.codigo, accesos),
    })),
    maestros: MAESTROS_CATALOGO.map((m) => ({
      codigo: m.codigo, descripcion: m.descripcion, grupo: m.grupo, otorgable: maestroOtorgable(m.codigo, accesos),
    })),
  }
}

export async function listarClientes() {
  const clientes = await repo.listClientes(empresaActiva())
  const ids = new Set<string>()
  for (const c of clientes) {
    ids.add(c.creadoPor)
    if (c.revocadoPor) ids.add(c.revocadoPor)
  }
  const nombres = await repo.getNombresUsuarios([...ids])
  return clientes.map((c) => ({
    ...c,
    estado: estado(c),
    creadoPorNombre: nombres.get(c.creadoPor) ?? c.creadoPor,
    revocadoPorNombre: c.revocadoPor ? (nombres.get(c.revocadoPor) ?? c.revocadoPor) : null,
  }))
}

export async function listarUsuarios() {
  return repo.listUsuariosEmpresa(empresaActiva())
}

async function requireUsuarioEmpresa(usuarioId: string, empresaId: number) {
  if (!(await repo.usuarioDeEmpresa(usuarioId, empresaId))) {
    throw new ValidationError('El usuario responsable no existe o no tiene acceso a la empresa activa')
  }
}

/** Crea el cliente y devuelve client_id + client_secret (el secreto, una sola vez). */
export async function crearCliente(body: ClienteApiCreateBody, creadoPor: string, accesos: Accesos) {
  const empresaId = empresaActiva()
  await requireUsuarioEmpresa(body.usuarioId, empresaId)
  const endpoints = [...new Set(body.endpoints)]
  const maestros = normalizarMaestros(endpoints, body.maestros)
  validarOtorgables(endpoints, maestros, accesos)

  const clientId = `cli_${randomBytes(8).toString('hex')}`
  const secreto = nuevoSecreto()
  const creado = await repo.createCliente({
    empresaId, usuarioId: body.usuarioId, nombre: body.nombre, clientId, secretoHash: hashSecretoCliente(secreto),
    endpoints, maestros, expiraEn: fechaExpiracion(body.expiraEn), creadoPor,
  })
  return { ...creado, estado: estado(creado), clientSecret: secreto }
}

async function obtenerVigente(id: number, empresaId: number) {
  const c = await repo.getCliente(id, empresaId)
  if (!c) throw new NotFoundError('Cliente API', String(id))
  if (c.revocadoEn) throw new ValidationError('El cliente API está revocado; crea uno nuevo')
  return c
}

export async function actualizarCliente(id: number, body: ClienteApiUpdateBody, actualizadoPor: string, accesos: Accesos) {
  const empresaId = empresaActiva()
  const actual = await obtenerVigente(id, empresaId)
  if (body.usuarioId !== undefined) await requireUsuarioEmpresa(body.usuarioId, empresaId)

  const endpoints = body.endpoints ? [...new Set(body.endpoints)] : actual.endpoints
  const maestros = normalizarMaestros(endpoints, body.maestros ?? actual.maestros)
  // Solo se valida lo que se AGREGA: quitar permisos siempre se puede.
  validarOtorgables(
    endpoints.filter((e) => !actual.endpoints.includes(e)),
    maestros.filter((m) => !actual.maestros.includes(m)),
    accesos,
  )

  const actualizado = await repo.updateCliente(id, {
    nombre: body.nombre,
    usuarioId: body.usuarioId,
    activo: body.activo,
    expiraEn: body.expiraEn === undefined ? undefined : fechaExpiracion(body.expiraEn),
    endpoints,
    maestros,
    actualizadoPor,
  })
  return { ...actualizado, estado: estado(actualizado) }
}

/** Nuevo secreto: el anterior y todos los tokens emitidos dejan de valer. */
export async function regenerarSecreto(id: number, actualizadoPor: string) {
  const empresaId = empresaActiva()
  await obtenerVigente(id, empresaId)
  const secreto = nuevoSecreto()
  const actualizado = await repo.rotarSecreto(id, hashSecretoCliente(secreto), actualizadoPor)
  return { ...actualizado, estado: estado(actualizado), clientSecret: secreto }
}

export async function revocarCliente(id: number, revocadoPor: string) {
  const empresaId = empresaActiva()
  await obtenerVigente(id, empresaId)
  await repo.revocarCliente(id, empresaId, revocadoPor)
  const c = (await repo.getCliente(id, empresaId))!
  return { ...c, estado: estado(c) }
}
