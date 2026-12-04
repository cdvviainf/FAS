import { PrismaClient } from '@prisma/client'
import { withTenancy } from './prisma-tenancy.js'
import { withAuditoria } from './auditoria/prisma-auditoria.js'
import { withSinBorradoFisico } from './prisma-sin-borrado.js'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient
  prismaBase: PrismaClient
}

// Cliente base SIN extensiones — uso interno de la auditoría (pre-reads y
// escritura del propio AuditLog), para no re-disparar tenancy ni auditoría.
const base =
  globalForPrisma.prismaBase ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

export const prismaBase = base

// Orden de extensiones: auditoría INNER (ve los args ya scoped por tenancy),
// tenancy (inyecta/filtra empresaId antes de llegar a auditoría) y, la más
// externa, el candado sin borrado físico (rechaza delete/deleteMany antes de
// cualquier otra cosa — ver prisma-sin-borrado.ts).
export const prisma = globalForPrisma.prisma ?? withSinBorradoFisico(withTenancy(withAuditoria(base)))

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
  globalForPrisma.prismaBase = base
}
