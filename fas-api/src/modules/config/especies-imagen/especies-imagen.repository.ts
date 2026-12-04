import { prisma } from '../../../lib/prisma.js'

// Imagen de especie para el banner de los PDF — una por especie (upsert, sin
// historial), mismo patrón que EmpresaLogo.
export async function upsertImagenEspecie(
  especieId: number,
  data: { mime: string; datos: Buffer },
  subidoPor: string,
) {
  return prisma.especieImagen.upsert({
    where: { especieId },
    create: { especieId, mime: data.mime, datos: data.datos, subidoPor },
    // Subir de nuevo reactiva la fila si la imagen estaba eliminada (soft delete).
    update: { mime: data.mime, datos: data.datos, subidoPor, subidoEn: new Date(), eliminadoEn: null, eliminadoPor: null },
  })
}

export async function findImagenEspecie(especieId: number) {
  return prisma.especieImagen.findFirst({ where: { especieId, eliminadoEn: null } })
}

// Soft delete (2026-12-04).
export async function deleteImagenEspecie(especieId: number, eliminadoPor: string) {
  await prisma.especieImagen.updateMany({ where: { especieId, eliminadoEn: null }, data: { eliminadoEn: new Date(), eliminadoPor } })
}
