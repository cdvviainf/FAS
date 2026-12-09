import type { Job } from 'bullmq'
import { createQueue, createWorker } from '../../lib/queue.js'
import { empresaContext } from '../../lib/empresa-context.js'
import { logger } from '../../lib/logger.js'

// Cola de la carga asistida (Docs/carga-asistida/fas-integracion.md §5.4):
// - cargar-lineas: lee lo confirmado en DataNorm y carga las líneas en la
//   Recepción (jobId estable por sesión: un webhook repetido no duplica).
// - respaldo: cada 2 minutos revisa las sesiones web abiertas o a medio
//   cargar (webhook perdido, vencimiento, proceso caído en CONFIRMANDO).

const COLA = 'carga-asistida'
const JOB_CARGAR = 'cargar-lineas'
const JOB_RESPALDO = 'respaldo'
const INTENTOS = 3

export const cargaAsistidaQueue = createQueue(COLA)

// jobId estable por sesión (sin ':', BullMQ no lo acepta): mientras haya un
// job de esa sesión esperando o en curso, otro add se ignora — una sesión
// nunca se procesa en paralelo (webhook repetido + respaldo + reintentar).
// Al terminar se elimina, para poder volver a encolarla (reintentar).
export async function encolarCargaLineas(sesionId: number, empresaId: number) {
  await cargaAsistidaQueue.add(
    JOB_CARGAR,
    { sesionId, empresaId },
    {
      jobId: `sesion-${sesionId}`,
      attempts: INTENTOS,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  )
}

export async function programarRespaldo() {
  await cargaAsistidaQueue.upsertJobScheduler(
    'carga-asistida-respaldo',
    { every: 2 * 60 * 1000 },
    { name: JOB_RESPALDO, opts: { removeOnComplete: 50, removeOnFail: 50 } },
  )
}

// Los handlers se inyectan desde server.ts para no acoplar la cola al service
// (mismo criterio que dte-seguimiento-sii.queue.ts).
export interface HandlersCargaAsistida {
  procesarSesion: (sesionId: number, ultimoIntento: boolean) => Promise<string>
  sesionesPendientes: () => Promise<{ id: number; empresaId: number }[]>
}

export function iniciarWorkerCargaAsistida(handlers: HandlersCargaAsistida) {
  return createWorker(COLA, async (job: Job) => {
    if (job.name === JOB_CARGAR) {
      const { sesionId, empresaId } = job.data as { sesionId: number; empresaId: number }
      const ultimoIntento = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
      const resultado = await empresaContext.run({ empresaId }, () => handlers.procesarSesion(sesionId, ultimoIntento))
      logger.info({ sesionId, empresaId, resultado }, 'Carga asistida: sesión procesada')
      return resultado
    }
    if (job.name === JOB_RESPALDO) {
      // Encola (no procesa directo): el jobId por sesión evita correr en
      // paralelo con un job del webhook.
      const pendientes = await handlers.sesionesPendientes()
      for (const p of pendientes) await encolarCargaLineas(p.id, p.empresaId)
      return { encoladas: pendientes.length }
    }
    logger.warn({ jobName: job.name }, 'Carga asistida: job desconocido ignorado')
  })
}
