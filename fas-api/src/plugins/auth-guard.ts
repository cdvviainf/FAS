import type { preHandlerHookHandler } from 'fastify'
import { timingSafeEqual, createHmac, createHash } from 'node:crypto'
import { fromNodeHeaders } from 'better-auth/node'
import { auth } from '../lib/auth.js'
import { prisma } from '../lib/prisma.js'
import { empresaContext } from '../lib/empresa-context.js'
import { auditoriaContext } from '../lib/auditoria/auditoria-context.js'
import { env } from '../config/env.js'
import { verificarToken } from '../shared/api-token.js'
import type { EndpointExterno } from '../modules/externo/externo.catalogo.js'

declare module 'fastify' {
  interface FastifyRequest {
    fasUserId?: string
    fasUserPerfilId?: number
    // accesos del perfil indexados por código de ítem de menú (cargados en requireAuth)
    fasAccesos?: Map<string, 'SIN_ACCESO' | 'LECTURA' | 'TOTAL'>
    // empresa activa resuelta (multi-empresa, Fase 1). Null si el usuario no
    // tiene ninguna empresa asignada todavía (modo soft — no bloquea, ver
    // Docs/empresas.md §4 Fase 1).
    fasEmpresaId?: number | null
    // Body crudo (bytes exactos, antes de JSON.parse) — poblado en app.ts
    // para todo request; lo usa requireAglWebhookSignature para verificar el
    // HMAC contra lo que AGL360 realmente firmó, no un JSON.stringify propio
    // que podría no ser byte-a-byte igual (orden de claves, espacios, etc.).
    rawBody?: Buffer
    // Cliente de la API Externa autenticado por requireClienteApi (api-externa.md §3).
    fasClienteApi?: { id: number; clientId: string; maestros: string[] }
  }
}

/**
 * Verifica sesión activa y carga en una sola query:
 *   - fasUserId
 *   - fasUserPerfilId
 *   - fasAccesos (Map<codigoItemMenu, nivel>) — evita consulta adicional en requireLevel
 *   - fasEmpresaId — resuelto desde el header X-Empresa-Id (validado contra las
 *     membresías del usuario) o, en su ausencia, desde empresaPredeterminadaId
 */
export const requireAuth: preHandlerHookHandler = async (request, reply) => {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
  })
  if (!session?.user) {
    reply
      .status(401)
      .send({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida.' } })
    return
  }

  const usuario = await prisma.usuario.findFirst({
    where: { id: session.user.id, eliminadoEn: null },
    select: {
      id: true,
      perfilId: true,
      empresaPredeterminadaId: true,
      // Solo membresías a empresas activas y no eliminadas — una empresa
      // desactivada/soft-deleted no debe aceptarse en X-Empresa-Id ni como
      // fallback de predeterminada, aunque exista la fila de membresía.
      empresas: { where: { empresa: { activo: true, eliminadoEn: null } }, select: { empresaId: true } },
      perfil: {
        select: {
          accesos: {
            select: {
              nivel: true,
              itemMenu: { select: { codigo: true } },
            },
          },
        },
      },
    },
  })

  if (!usuario) {
    reply
      .status(401)
      .send({ error: { code: 'UNAUTHORIZED', message: 'Sesión inválida o usuario inactivo.' } })
    return
  }

  request.fasUserId = usuario.id
  request.fasUserPerfilId = usuario.perfilId
  request.fasAccesos = new Map(
    usuario.perfil.accesos.map((a) => [a.itemMenu.codigo, a.nivel]),
  )

  // Contexto de auditoría: quién/desde-dónde, para que la extensión Prisma
  // atribuya cada mutación al usuario del request en curso.
  const auditStore = auditoriaContext.getStore()
  if (auditStore) {
    auditStore.usuarioId = usuario.id
    auditStore.usuarioEmail = session.user.email ?? null
    auditStore.ip = request.ip ?? null
    auditStore.userAgent = (request.headers['user-agent'] as string | undefined) ?? null
    auditStore.ruta = request.url ?? null
  }

  const headerRaw = request.headers['x-empresa-id']
  let empresaId: number | null = null
  if (headerRaw != null) {
    const parsed = Number(Array.isArray(headerRaw) ? headerRaw[0] : headerRaw)
    if (!Number.isInteger(parsed)) {
      reply.status(400).send({ error: { code: 'EMPRESA_INVALIDA', message: 'X-Empresa-Id inválido.' } })
      return
    }
    const esMiembro = usuario.empresas.some((e) => e.empresaId === parsed)
    if (!esMiembro) {
      reply.status(403).send({ error: { code: 'EMPRESA_NO_AUTORIZADA', message: 'No tiene acceso a esta empresa.' } })
      return
    }
    empresaId = parsed
  } else {
    // La predeterminada solo es válida si sigue siendo una membresía activa
    // (empresas ya viene filtrado por activo/eliminadoEn arriba).
    const predeterminadaId = usuario.empresaPredeterminadaId
    empresaId = predeterminadaId != null && usuario.empresas.some((e) => e.empresaId === predeterminadaId)
      ? predeterminadaId
      : null
  }

  // Temporada activa del selector superior (2026-11-16): rige todo lo que se
  // registra. Aquí solo se parsea; la pertenencia a la empresa y su vigencia
  // se validan al usarla (shared/temporada-documento.ts).
  const temporadaRaw = request.headers['x-temporada-id']
  let temporadaId: number | null = null
  if (temporadaRaw != null && temporadaRaw !== '') {
    const parsed = Number(Array.isArray(temporadaRaw) ? temporadaRaw[0] : temporadaRaw)
    if (!Number.isInteger(parsed) || parsed <= 0) {
      reply.status(400).send({ error: { code: 'TEMPORADA_INVALIDA', message: 'X-Temporada-Id inválido.' } })
      return
    }
    temporadaId = parsed
  }

  request.fasEmpresaId = empresaId
  const store = empresaContext.getStore()
  if (store) {
    store.empresaId = empresaId
    store.temporadaId = temporadaId
  }
}

/**
 * Verifica nivel mínimo para un ítem de menú.
 * Debe usarse después de requireAuth — lee fasAccesos sin ir a la BD.
 */
export function requireLevel(
  itemMenuCodigo: string,
  minLevel: 'LECTURA' | 'TOTAL',
): preHandlerHookHandler {
  return async (request, reply) => {
    const nivel = request.fasAccesos?.get(itemMenuCodigo) ?? 'SIN_ACCESO'
    if (minLevel === 'LECTURA' && nivel === 'SIN_ACCESO') {
      reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'No tiene acceso a esta función.' } })
      return
    }
    if (minLevel === 'TOTAL' && nivel !== 'TOTAL') {
      reply
        .status(403)
        .send({ error: { code: 'FORBIDDEN', message: 'Se requiere acceso total para esta operación.' } })
      return
    }
  }
}

/**
 * Igual que requireLevel, pero satisfecho si el nivel mínimo se cumple en
 * CUALQUIERA de los ítems de menú listados — para recursos accesibles desde
 * más de un ítem (ej. Solicitud de Inspección: COMPRAS_SOLICITUDES o
 * CAL_SOLICITUDES).
 */
export function requireAnyLevel(
  itemMenuCodigos: string[],
  minLevel: 'LECTURA' | 'TOTAL',
): preHandlerHookHandler {
  return async (request, reply) => {
    const cumple = itemMenuCodigos.some((codigo) => {
      const nivel = request.fasAccesos?.get(codigo) ?? 'SIN_ACCESO'
      return minLevel === 'LECTURA' ? nivel !== 'SIN_ACCESO' : nivel === 'TOTAL'
    })
    if (!cumple) {
      const mensaje = minLevel === 'TOTAL'
        ? 'Se requiere acceso total para esta operación.'
        : 'No tiene acceso a esta función.'
      reply.status(403).send({ error: { code: 'FORBIDDEN', message: mensaje } })
      return
    }
  }
}

/**
 * Autentica el webhook de confirmación de AGL360 (Docs/webhook-fas.md) — no
 * hay sesión de usuario, así que en vez de `requireAuth` se verifica la
 * firma HMAC-SHA256 del header `X-AGL360-Signature` contra el body CRUDO
 * (bytes exactos recibidos, poblado en app.ts — nunca contra un
 * `JSON.stringify` propio, que podría no coincidir byte a byte con lo que
 * AGL360 firmó). Sin `AGL360_WEBHOOK_SECRET` configurado, rechaza toda
 * llamada (fail-closed) en vez de aceptar cualquier webhook.
 * `timingSafeEqual` evita filtrar la firma por comparación de tiempo; exige
 * igual longitud primero porque la función lanza si los buffers difieren de
 * tamaño.
 */
export const requireAglWebhookSignature: preHandlerHookHandler = async (request, reply) => {
  const secreto = env.AGL360_WEBHOOK_SECRET
  const firmaRaw = request.headers['x-agl360-signature']
  const firma = Array.isArray(firmaRaw) ? firmaRaw[0] : firmaRaw
  const raw = request.rawBody

  if (!secreto || !firma || !raw) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Autenticación de webhook requerida.' } })
    return
  }
  const esperada = createHmac('sha256', secreto).update(raw).digest('hex')
  const a = Buffer.from(esperada)
  const b = Buffer.from(firma)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Firma inválida.' } })
    return
  }
}

/**
 * API externa de documentos de Reclamos (2026-09-08, reclamos.md) — sin
 * sesión de usuario FAS, autenticada por un secreto compartido fijo (no hay
 * body que firmar, es un GET: comparación directa, no HMAC). Header
 * esperado: `Authorization: Bearer <RECLAMOS_API_KEY>`. Fail-closed si la
 * variable no está configurada, mismo criterio que requireAglWebhookSignature.
 */
export const requireReclamosApiKey: preHandlerHookHandler = async (request, reply) => {
  const secreto = env.RECLAMOS_API_KEY
  const authHeader = request.headers['authorization']
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : undefined

  if (!secreto || !token) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida.' } })
    return
  }
  const a = Buffer.from(secreto)
  const b = Buffer.from(token)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'API key inválida.' } })
    return
  }
}

/**
 * API Externa (2026-12-03, Docs/api-externa.md §3): autentica a un cliente API
 * por su token (`Authorization: Bearer <token>` obtenido en
 * POST /api/externo/auth/token) y exige que tenga habilitado `endpoint`. Recarga
 * el cliente en cada request: revocado, inactivo, expirado, secreto regenerado
 * después de emitir el token, empresa inactiva o usuario autor sin acceso → 401.
 * Carga el mismo contexto que `requireAuth` (usuario autor, empresa, temporada,
 * auditoría) para que services/repositorios/tenencia funcionen igual. Los
 * permisos NO son los del perfil del usuario: son los del cliente API.
 */
const API_CLIENTE_ULTIMO_USO_MS = 60_000

export function hashSecretoCliente(secreto: string): string {
  return createHash('sha256').update(secreto).digest('hex')
}

export function requireClienteApi(endpoint: EndpointExterno): preHandlerHookHandler {
  return async (request, reply) => {
    const rechazar = () =>
      reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Token inválido, expirado o ausente.' } })

    const authHeader = request.headers['authorization']
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : ''
    const claims = token ? verificarToken(token) : null
    if (!claims) return rechazar()

    const cliente = await prisma.clienteApi.findUnique({
      where: { id: claims.sub },
      select: {
        id: true, clientId: true, empresaId: true, activo: true, expiraEn: true, revocadoEn: true,
        secretoRotadoEn: true, ultimoUsoEn: true, endpoints: true, maestros: true,
        empresa: { select: { activo: true, eliminadoEn: true } },
        usuario: { select: { id: true, email: true, perfilId: true, eliminadoEn: true, empresas: { select: { empresaId: true } } } },
      },
    })
    const ahora = new Date()
    if (
      !cliente ||
      !cliente.activo || cliente.revocadoEn ||
      (cliente.expiraEn && cliente.expiraEn <= ahora) ||
      claims.ver !== cliente.secretoRotadoEn.getTime() ||
      !cliente.empresa.activo || cliente.empresa.eliminadoEn ||
      cliente.usuario.eliminadoEn ||
      !cliente.usuario.empresas.some((e) => e.empresaId === cliente.empresaId)
    ) {
      return rechazar()
    }
    if (!cliente.endpoints.includes(endpoint)) {
      reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'El cliente API no tiene habilitado este endpoint.' } })
      return
    }

    request.fasUserId = cliente.usuario.id
    request.fasUserPerfilId = cliente.usuario.perfilId
    request.fasAccesos = new Map() // los permisos del cliente no salen del perfil
    request.fasEmpresaId = cliente.empresaId
    request.fasClienteApi = { id: cliente.id, clientId: cliente.clientId, maestros: cliente.maestros }

    const auditStore = auditoriaContext.getStore()
    if (auditStore) {
      auditStore.usuarioId = cliente.usuario.id
      auditStore.usuarioEmail = `${cliente.usuario.email} (API ${cliente.clientId})`
      auditStore.ip = request.ip ?? null
      auditStore.userAgent = (request.headers['user-agent'] as string | undefined) ?? null
      auditStore.ruta = request.url ?? null
    }

    const temporadaRaw = request.headers['x-temporada-id']
    let temporadaId: number | null = null
    if (temporadaRaw != null && temporadaRaw !== '') {
      const parsed = Number(Array.isArray(temporadaRaw) ? temporadaRaw[0] : temporadaRaw)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        reply.status(400).send({ error: { code: 'TEMPORADA_INVALIDA', message: 'X-Temporada-Id inválido.' } })
        return
      }
      temporadaId = parsed
    }
    const store = empresaContext.getStore()
    if (store) {
      store.empresaId = cliente.empresaId
      store.temporadaId = temporadaId
    }

    // Último uso: best-effort, a lo más una escritura por minuto; SQL directo
    // para no generar eventos de auditoría.
    if (!cliente.ultimoUsoEn || ahora.getTime() - cliente.ultimoUsoEn.getTime() > API_CLIENTE_ULTIMO_USO_MS) {
      prisma.$executeRaw`UPDATE "clientes_api" SET "ultimoUsoEn" = ${ahora} WHERE "id" = ${cliente.id}`.catch((err) => {
        request.log.warn({ err, clienteApiId: cliente.id }, 'No se pudo registrar el último uso del cliente API')
      })
    }
  }
}
