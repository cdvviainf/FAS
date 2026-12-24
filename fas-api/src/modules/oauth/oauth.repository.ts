import { prisma } from '../../lib/prisma.js'

// Proveedor OAuth (fas-integracion.md §9.3). Modelos globales (no tenant): todas
// las consultas filtran a mano por cliente, usuario y empresa.

export async function getClientePorClientId(clientId: string) {
  return prisma.clienteOAuth.findUnique({
    where: { clientId },
    select: {
      id: true, codigo: true, nombre: true, clientId: true, secretoHash: true, redirectUris: true,
      activo: true, revocadoEn: true,
    },
  })
}

/** Clientes vigentes con su secreto de firma HMAC (cifrado) — plugin asistente-auth. */
export async function clientesVigentes() {
  return prisma.clienteOAuth.findMany({
    where: { activo: true, revocadoEn: null },
    select: { id: true, clientId: true, secretoFirmaCifrado: true },
  })
}

/** Contexto del usuario de un access token: perfil con accesos y empresas activas. */
export async function getUsuarioParaAsistente(usuarioId: string) {
  const [usuario, cuenta] = await Promise.all([
    prisma.usuario.findFirst({
      where: { id: usuarioId, eliminadoEn: null },
      select: {
        id: true,
        email: true,
        perfilId: true,
        asistenteTemporadaId: true,
        empresas: { where: { empresa: { activo: true, eliminadoEn: null } }, select: { empresaId: true } },
        perfil: { select: { accesos: { select: { nivel: true, itemMenu: { select: { codigo: true } } } } } },
      },
    }),
    prisma.user.findUnique({ where: { id: usuarioId }, select: { banned: true, banExpires: true } }),
  ])
  if (!usuario) return null
  const bloqueado = !!cuenta?.banned && (!cuenta.banExpires || cuenta.banExpires > new Date())
  return bloqueado ? null : usuario
}

/**
 * Usuario vigente con sus empresas activas. `bloqueado` = baneado en Better Auth
 * (admin plugin). Null si no existe o fue eliminado.
 */
export async function getUsuarioConEmpresas(usuarioId: string) {
  const [usuario, cuenta] = await Promise.all([
    prisma.usuario.findFirst({
      where: { id: usuarioId, eliminadoEn: null },
      select: {
        id: true,
        nombre: true,
        email: true,
        empresaPredeterminadaId: true,
        empresas: {
          where: { empresa: { activo: true, eliminadoEn: null } },
          select: { empresa: { select: { id: true, codigo: true, razonSocial: true, nombreFantasia: true } } },
          orderBy: { empresa: { razonSocial: 'asc' } },
        },
      },
    }),
    prisma.user.findUnique({ where: { id: usuarioId }, select: { banned: true, banExpires: true } }),
  ])
  if (!usuario) return null
  const bloqueado = !!cuenta?.banned && (!cuenta.banExpires || cuenta.banExpires > new Date())
  return { ...usuario, bloqueado, empresas: usuario.empresas.map((e) => e.empresa) }
}

export async function crearCodigo(data: {
  clienteId: number
  usuarioId: string
  empresaId: number
  codigoHash: string
  redirectUri: string
  codeChallenge: string
  expiraEn: Date
}) {
  return prisma.codigoAutorizacionOAuth.create({ data, select: { id: true } })
}

export async function getCodigoPorHash(codigoHash: string) {
  return prisma.codigoAutorizacionOAuth.findUnique({
    where: { codigoHash },
    select: {
      id: true, clienteId: true, usuarioId: true, empresaId: true, redirectUri: true, codeChallenge: true,
      expiraEn: true, usadoEn: true,
    },
  })
}

/** Reclamo atómico del código (un solo uso): true si este request lo consumió. */
export async function consumirCodigo(id: number, ahora: Date): Promise<boolean> {
  const r = await prisma.codigoAutorizacionOAuth.updateMany({
    where: { id, usadoEn: null, expiraEn: { gt: ahora } },
    data: { usadoEn: ahora },
  })
  return r.count === 1
}

export async function crearRefresh(data: {
  clienteId: number
  usuarioId: string
  empresaId: number
  tokenHash: string
  familia: string
  expiraEn: Date
}) {
  return prisma.refreshTokenOAuth.create({ data, select: { id: true } })
}

export async function getRefreshPorHash(tokenHash: string) {
  return prisma.refreshTokenOAuth.findUnique({
    where: { tokenHash },
    select: {
      id: true, clienteId: true, usuarioId: true, empresaId: true, familia: true, expiraEn: true,
      rotadoEn: true, revocadoEn: true,
    },
  })
}

/**
 * Rotación: marca el refresh usado y crea el nuevo de la misma familia, en una
 * transacción. Devuelve false si otro request lo rotó o revocó antes (carrera).
 */
export async function rotarRefresh(
  id: number,
  ahora: Date,
  nuevo: { clienteId: number; usuarioId: string; empresaId: number; tokenHash: string; familia: string; expiraEn: Date },
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const r = await tx.refreshTokenOAuth.updateMany({
      where: { id, rotadoEn: null, revocadoEn: null, expiraEn: { gt: ahora } },
      data: { rotadoEn: ahora },
    })
    if (r.count !== 1) return false
    await tx.refreshTokenOAuth.create({ data: nuevo, select: { id: true } })
    return true
  })
}

export async function revocarFamilia(familia: string, ahora: Date, por: string) {
  const r = await prisma.refreshTokenOAuth.updateMany({
    where: { familia, revocadoEn: null },
    data: { revocadoEn: ahora, revocadoPor: por },
  })
  return r.count
}

/** "Revocar acceso a la app de terreno": todos los refresh vigentes del usuario. */
export async function revocarRefreshDeUsuario(usuarioId: string, ahora: Date, por: string) {
  const r = await prisma.refreshTokenOAuth.updateMany({
    where: { usuarioId, revocadoEn: null, rotadoEn: null, expiraEn: { gt: ahora } },
    data: { revocadoEn: ahora, revocadoPor: por },
  })
  return r.count
}

export async function contarAccesosVigentes(usuarioId: string, ahora: Date) {
  return prisma.refreshTokenOAuth.count({
    where: { usuarioId, revocadoEn: null, rotadoEn: null, expiraEn: { gt: ahora } },
  })
}
