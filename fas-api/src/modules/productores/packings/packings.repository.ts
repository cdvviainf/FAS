import { prisma } from '../../../lib/prisma.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'

// Packings del Productor (2026-12-17, "tal como Plantas"). ProductorPacking es tenant: la
// extensión de tenencia acota a la empresa activa. Soft delete: toda lectura
// filtra eliminadoEn = null.

const packingSelect = {
  id: true,
  codigo: true,
  descripcion: true,
  razonSocial: true,
  activo: true,
  tipos: true,
  csp: true,
  nombreSag: true,
} as const

export async function listPackingsDeProductor(productorId: number) {
  const filas = await prisma.productorPacking.findMany({
    where: { productorId, eliminadoEn: null, packing: { eliminadoEn: null } },
    select: { packing: { select: packingSelect } },
    orderBy: { id: 'asc' },
  })
  return filas.map((f) => f.packing)
}

// Packings de varios productores (carga de stock / carga asistida).
export async function listPackingIdsDeProductores(productorIds: number[]) {
  if (productorIds.length === 0) return []
  const filas = await prisma.productorPacking.findMany({
    where: { productorId: { in: productorIds }, eliminadoEn: null },
    select: { packingId: true },
  })
  return [...new Set(filas.map((f) => f.packingId))]
}

export async function getEntidadesPacking(ids: number[]) {
  if (ids.length === 0) return []
  return prisma.entidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: packingSelect,
  })
}

// Reemplaza el conjunto vigente: anula (soft delete) las que salen y crea las
// que entran, en una transacción. Las que se mantienen no se tocan.
export async function reemplazarPackings(productorId: number, packingIds: number[], userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "entidades" WHERE "id" = ${productorId} FOR UPDATE`
    const vigentes = await tx.productorPacking.findMany({
      where: { productorId, eliminadoEn: null },
      select: { id: true, packingId: true },
    })
    const nuevas = new Set(packingIds)
    const salen = vigentes.filter((v) => !nuevas.has(v.packingId)).map((v) => v.id)
    const yaEstan = new Set(vigentes.map((v) => v.packingId))
    const entran = [...nuevas].filter((id) => !yaEstan.has(id))
    if (salen.length > 0) {
      await tx.productorPacking.updateMany({
        where: { id: { in: salen } },
        data: { eliminadoEn: new Date(), eliminadoPor: userId },
      })
    }
    for (const packingId of entran) {
      await tx.productorPacking.create({
        data: { empresaId: getEmpresaIdActual()!, productorId, packingId, creadoPor: userId },
      })
    }
  })
}

// Agrega un packing (idempotente: si ya está vigente no hace nada).
export async function agregarPacking(productorId: number, packingId: number, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "entidades" WHERE "id" = ${productorId} FOR UPDATE`
    const existente = await tx.productorPacking.findFirst({
      where: { productorId, packingId, eliminadoEn: null },
      select: { id: true },
    })
    if (existente) return
    await tx.productorPacking.create({
      data: { empresaId: getEmpresaIdActual()!, productorId, packingId, creadoPor: userId },
    })
  })
}
