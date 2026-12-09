import { prisma } from '../../../lib/prisma.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'

// Plantas habituales del Productor (D14). ProductorPlanta es tenant: la
// extensión de tenencia acota a la empresa activa. Soft delete: toda lectura
// filtra eliminadoEn = null.

const plantaSelect = {
  id: true,
  codigo: true,
  descripcion: true,
  razonSocial: true,
  activo: true,
  tipos: true,
} as const

export async function listPlantasDeProductor(productorId: number) {
  const filas = await prisma.productorPlanta.findMany({
    where: { productorId, eliminadoEn: null, planta: { eliminadoEn: null } },
    select: { planta: { select: plantaSelect } },
    orderBy: { id: 'asc' },
  })
  return filas.map((f) => f.planta)
}

// Plantas habituales de varios productores (cabecera de Recepción).
export async function listPlantaIdsDeProductores(productorIds: number[]) {
  if (productorIds.length === 0) return []
  const filas = await prisma.productorPlanta.findMany({
    where: { productorId: { in: productorIds }, eliminadoEn: null },
    select: { plantaId: true },
  })
  return [...new Set(filas.map((f) => f.plantaId))]
}

export async function getEntidadesPlanta(ids: number[]) {
  if (ids.length === 0) return []
  return prisma.entidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: plantaSelect,
  })
}

// Reemplaza el conjunto vigente: anula (soft delete) las que salen y crea las
// que entran, en una transacción. Las que se mantienen no se tocan.
export async function reemplazarPlantas(productorId: number, plantaIds: number[], userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "entidades" WHERE "id" = ${productorId} FOR UPDATE`
    const vigentes = await tx.productorPlanta.findMany({
      where: { productorId, eliminadoEn: null },
      select: { id: true, plantaId: true },
    })
    const nuevas = new Set(plantaIds)
    const salen = vigentes.filter((v) => !nuevas.has(v.plantaId)).map((v) => v.id)
    const yaEstan = new Set(vigentes.map((v) => v.plantaId))
    const entran = [...nuevas].filter((id) => !yaEstan.has(id))
    if (salen.length > 0) {
      await tx.productorPlanta.updateMany({
        where: { id: { in: salen } },
        data: { eliminadoEn: new Date(), eliminadoPor: userId },
      })
    }
    for (const plantaId of entran) {
      await tx.productorPlanta.create({
        data: { empresaId: getEmpresaIdActual()!, productorId, plantaId, creadoPor: userId },
      })
    }
  })
}

// Agrega una planta (idempotente: si ya está vigente no hace nada).
export async function agregarPlanta(productorId: number, plantaId: number, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "entidades" WHERE "id" = ${productorId} FOR UPDATE`
    const existente = await tx.productorPlanta.findFirst({
      where: { productorId, plantaId, eliminadoEn: null },
      select: { id: true },
    })
    if (existente) return
    await tx.productorPlanta.create({
      data: { empresaId: getEmpresaIdActual()!, productorId, plantaId, creadoPor: userId },
    })
  })
}
