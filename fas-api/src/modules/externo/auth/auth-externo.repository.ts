import { prisma } from '../../../lib/prisma.js'

export async function getClientePorClientId(clientId: string) {
  return prisma.clienteApi.findUnique({
    where: { clientId },
    select: {
      id: true, secretoHash: true, secretoRotadoEn: true, activo: true, expiraEn: true, revocadoEn: true,
      empresa: { select: { activo: true, eliminadoEn: true } },
    },
  })
}
