import { prisma } from '../../../lib/prisma.js'

// ClienteApi NO es modelo tenant (api-externa.md §3.1): toda consulta filtra
// por la empresa activa explícitamente. Nunca se selecciona `secretoHash`.

const clienteSelect = {
  id: true, nombre: true, clientId: true, endpoints: true, maestros: true, activo: true,
  expiraEn: true, ultimoUsoEn: true, revocadoEn: true, revocadoPor: true, secretoRotadoEn: true,
  creadoEn: true, creadoPor: true, actualizadoEn: true,
  usuario: { select: { id: true, nombre: true, email: true } },
}

export async function listClientes(empresaId: number) {
  return prisma.clienteApi.findMany({ where: { empresaId }, select: clienteSelect, orderBy: { creadoEn: 'desc' } })
}

export async function getCliente(id: number, empresaId: number) {
  return prisma.clienteApi.findFirst({ where: { id, empresaId }, select: clienteSelect })
}

export async function getNombresUsuarios(ids: string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const usuarios = await prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })
  return new Map(usuarios.map((u) => [u.id, u.nombre]))
}

// Usuarios vigentes con acceso a la empresa activa (candidatos a responsable).
export async function listUsuariosEmpresa(empresaId: number) {
  return prisma.usuario.findMany({
    where: { eliminadoEn: null, empresas: { some: { empresaId } } },
    select: { id: true, nombre: true, email: true },
    orderBy: { nombre: 'asc' },
  })
}

export async function usuarioDeEmpresa(id: string, empresaId: number) {
  const u = await prisma.usuario.findFirst({ where: { id, eliminadoEn: null, empresas: { some: { empresaId } } }, select: { id: true } })
  return !!u
}

export async function createCliente(data: {
  empresaId: number; usuarioId: string; nombre: string; clientId: string; secretoHash: string
  endpoints: string[]; maestros: string[]; expiraEn: Date | null; creadoPor: string
}) {
  return prisma.clienteApi.create({ data, select: clienteSelect })
}

export async function updateCliente(
  id: number,
  data: { nombre?: string; usuarioId?: string; expiraEn?: Date | null; activo?: boolean; endpoints?: string[]; maestros?: string[]; actualizadoPor: string },
) {
  return prisma.clienteApi.update({ where: { id }, data, select: clienteSelect })
}

export async function rotarSecreto(id: number, secretoHash: string, actualizadoPor: string) {
  return prisma.clienteApi.update({
    where: { id },
    data: { secretoHash, secretoRotadoEn: new Date(), actualizadoPor },
    select: clienteSelect,
  })
}

export async function revocarCliente(id: number, empresaId: number, revocadoPor: string) {
  const r = await prisma.clienteApi.updateMany({
    where: { id, empresaId, revocadoEn: null },
    data: { revocadoEn: new Date(), revocadoPor, activo: false },
  })
  return r.count
}
