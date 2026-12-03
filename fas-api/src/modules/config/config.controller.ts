import type { FastifyRequest, FastifyReply } from 'fastify'
import * as service from './config.service.js'
import { NotFoundError } from '../../shared/errors.js'
import { prisma } from '../../lib/prisma.js'
import {
  mantenedorListQuerySchema,
  mantenedorParamsSchema,
  mantenedorBaseSchema,
  mantenedorUpdateSchema,
  paisBodySchema,
  paisUpdateSchema,
  provinciaBodySchema,
  provinciaUpdateSchema,
  comunaBodySchema,
  comunaUpdateSchema,
  grupoVariedadBodySchema,
  grupoVariedadUpdateSchema,
  variedadBodySchema,
  variedadUpdateSchema,
  defectoBodySchema,
  defectoUpdateSchema,
  caracteristicaMadurezBodySchema,
  caracteristicaMadurezUpdateSchema,
  especieBodySchema,
  especieUpdateSchema,
  categoriaBodySchema,
  categoriaUpdateSchema,
  calibreBodySchema,
  calibreUpdateSchema,
  parametroBodySchema,
  parametroUpdateSchema,
  clausulaVentaBodySchema,
  clausulaVentaUpdateSchema,
  tipoReclamoBodySchema,
  tipoReclamoUpdateSchema,
  tipoEmbarqueBodySchema,
  tipoEmbarqueUpdateSchema,
  mercadoBodySchema,
  mercadoUpdateSchema,
  puertoBodySchema,
  puertoUpdateSchema,
  monedaBodySchema,
  monedaUpdateSchema,
  conceptoCtaCteBodySchema,
  conceptoCtaCteUpdateSchema,
  temporadaBodySchema,
  temporadaUpdateSchema,
  bodegaBodySchema,
  bodegaUpdateSchema,
} from './config.schema.js'
import type { MantenedorModelo, MantenedorCreateInput } from './config.types.js'
import type { ZodTypeAny } from 'zod'

// Map of schema key → [createSchema, updateSchema]
const schemaRegistry: Record<string, [ZodTypeAny, ZodTypeAny]> = {
  pais: [paisBodySchema, paisUpdateSchema],
  provincia: [provinciaBodySchema, provinciaUpdateSchema],
  comuna: [comunaBodySchema, comunaUpdateSchema],
  especie: [especieBodySchema, especieUpdateSchema],
  grupoVariedad: [grupoVariedadBodySchema, grupoVariedadUpdateSchema],
  variedad: [variedadBodySchema, variedadUpdateSchema],
  defecto: [defectoBodySchema, defectoUpdateSchema],
  caracteristicaMadurez: [caracteristicaMadurezBodySchema, caracteristicaMadurezUpdateSchema],
  categoria: [categoriaBodySchema, categoriaUpdateSchema],
  calibre: [calibreBodySchema, calibreUpdateSchema],
  parametro: [parametroBodySchema, parametroUpdateSchema],
  clausulaVenta: [clausulaVentaBodySchema, clausulaVentaUpdateSchema],
  tipoReclamo: [tipoReclamoBodySchema, tipoReclamoUpdateSchema],
  tipoEmbarque: [tipoEmbarqueBodySchema, tipoEmbarqueUpdateSchema],
  mercado: [mercadoBodySchema, mercadoUpdateSchema],
  puerto: [puertoBodySchema, puertoUpdateSchema],
  moneda: [monedaBodySchema, monedaUpdateSchema],
  conceptoCtaCte: [conceptoCtaCteBodySchema, conceptoCtaCteUpdateSchema],
  temporada: [temporadaBodySchema, temporadaUpdateSchema],
  bodega: [bodegaBodySchema, bodegaUpdateSchema],
}

export async function getTemporadaPredeterminada(_req: FastifyRequest, reply: FastifyReply) {
  const temporada = await service.obtenerTemporadaPredeterminada()
  return reply.send(temporada ?? null)
}

// Retorna el nivel de acceso del perfil del usuario para TODOS los ítems de menú
// activos (2026-10-14): los no otorgados vienen con nivel SIN_ACCESO, no se
// omiten. El frontend necesita la fila SIN_ACCESO para ocultar el ítem del menú
// (si no llega, el filtro del sidebar lo trata como "sin match" = mostrar). Mismo
// patrón que obtenerPerfil (findAllItemsMenu + completar faltantes).
export async function getMiMenu(req: FastifyRequest, reply: FastifyReply) {
  const perfilId = req.fasUserPerfilId
  if (!perfilId) return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sin sesión.' } })

  const [itemsMenu, accesos] = await Promise.all([
    prisma.itemMenu.findMany({
      where: { activo: true },
      select: { id: true, codigo: true, nombre: true, seccion: true, ruta: true, esAccion: true, orden: true },
      orderBy: { orden: 'asc' },
    }),
    prisma.perfilAcceso.findMany({ where: { perfilId }, select: { itemMenuId: true, nivel: true } }),
  ])

  const nivelPorItem = new Map(accesos.map((a) => [a.itemMenuId, a.nivel]))
  const items = itemsMenu.map(({ id, ...rest }) => ({
    ...rest,
    nivel: nivelPorItem.get(id) ?? 'SIN_ACCESO',
  }))

  return reply.send(items)
}

// Retorna las empresas a las que tiene acceso el usuario autenticado + su
// empresa predeterminada (multi-empresa, Fase 1 — usado por el selector de
// empresa del frontend).
export async function getMisEmpresas(req: FastifyRequest, reply: FastifyReply) {
  const usuarioId = req.fasUserId
  if (!usuarioId) return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sin sesión.' } })

  const [membresias, usuario] = await Promise.all([
    prisma.usuarioEmpresa.findMany({
      where: { usuarioId, empresa: { activo: true, eliminadoEn: null } },
      select: {
        empresa: { select: { id: true, codigo: true, razonSocial: true } },
      },
      orderBy: { empresa: { razonSocial: 'asc' } },
    }),
    prisma.usuario.findFirst({
      where: { id: usuarioId },
      select: { empresaPredeterminadaId: true },
    }),
  ])

  return reply.send({
    empresas: membresias.map((m) => m.empresa),
    empresaPredeterminadaId: usuario?.empresaPredeterminadaId ?? null,
  })
}

export function makeControllers(modelo: MantenedorModelo, schemaKey?: string, filtroFijo?: Record<string, string>) {
  const [createSchema, updateSchema] = schemaKey && schemaRegistry[schemaKey]
    ? schemaRegistry[schemaKey]
    : [mantenedorBaseSchema, mantenedorUpdateSchema]

  // filtroFijo (2026-12-03): un registro de otro subconjunto no existe para
  // esta ruta (404), así un permiso no alcanza los registros del otro.
  async function obtenerDelSubconjunto(id: number) {
    const item = await service.obtenerMantenedor(modelo, id)
    if (filtroFijo) {
      const registro = item as unknown as Record<string, unknown>
      for (const [campo, valor] of Object.entries(filtroFijo)) {
        if (registro[campo] !== valor) throw new NotFoundError(modelo, String(id))
      }
    }
    return item
  }

  return {
    async list(req: FastifyRequest, reply: FastifyReply) {
      const query = mantenedorListQuerySchema.parse(req.query)
      const result = await service.listarMantenedor(modelo, { ...query, ...(filtroFijo ? { filtroFijo } : {}) })
      return reply.send(result)
    },

    async getById(req: FastifyRequest, reply: FastifyReply) {
      const { id } = mantenedorParamsSchema.parse(req.params)
      const item = await obtenerDelSubconjunto(id)
      return reply.send(item)
    },

    async create(req: FastifyRequest, reply: FastifyReply) {
      const data = { ...(createSchema.parse(req.body) as MantenedorCreateInput), ...filtroFijo } as MantenedorCreateInput
      const item = await service.crearMantenedor(modelo, data, req.fasUserId!)
      return reply.status(201).send(item)
    },

    async update(req: FastifyRequest, reply: FastifyReply) {
      const { id } = mantenedorParamsSchema.parse(req.params)
      await obtenerDelSubconjunto(id)
      const data = { ...(updateSchema.parse(req.body) as Partial<MantenedorCreateInput>), ...filtroFijo } as Partial<MantenedorCreateInput>
      const item = await service.actualizarMantenedor(modelo, id, data, req.fasUserId!)
      return reply.send(item)
    },

    async remove(req: FastifyRequest, reply: FastifyReply) {
      const { id } = mantenedorParamsSchema.parse(req.params)
      await obtenerDelSubconjunto(id)
      await service.eliminarMantenedor(modelo, id, req.fasUserId!)
      return reply.status(204).send()
    },
  }
}
