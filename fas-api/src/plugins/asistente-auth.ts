import type { FastifyRequest, preHandlerHookHandler } from 'fastify'
import {
  HEADER_FIRMA,
  HEADER_TIMESTAMP,
  verificarSolicitud,
  type ArchivoFirmado,
  type CuerpoFirmado,
} from '@agtechlive/contrato-asistente'
import { decrypt } from '../lib/crypto.js'
import { empresaContext } from '../lib/empresa-context.js'
import { auditoriaContext } from '../lib/auditoria/auditoria-context.js'
import { BusinessError } from '../shared/errors.js'
import { verificarAccessToken } from '../modules/oauth/oauth.claves.js'
import * as oauthRepo from '../modules/oauth/oauth.repository.js'
import { getTemporadaPredeterminada, getTemporadaVigente } from '../modules/config/config.repository.js'

// Autenticación de las llamadas del Asistente OpsRelay (Etapa 2.4a,
// Docs/carga-asistida/fas-integracion.md §9.3; viain-ia servicio-asistente.md
// §9.1–§9.2):
//
// 1. `Authorization: Bearer <access token de FAS>`: JWT EdDSA emitido por el
//    proveedor OAuth de FAS (firma, emisor, `exp`, `aud` = client_id de un
//    cliente OAuth vigente).
// 2. `X-Asistente-Timestamp` + `X-Asistente-Firma`: HMAC con el secreto de firma
//    del cliente (`ClienteOAuth.secretoFirmaCifrado`) sobre método, ruta y cuerpo
//    (`verificarSolicitud` del paquete del contrato). Sin secreto configurado se
//    rechaza todo (fail-closed). En multipart la firma cubre los archivos, así
//    que se verifica al leer el cuerpo (`leerMultipartFirmado`).
// 3. Arma el MISMO contexto que `requireAuth` (usuario, perfil y accesos,
//    empresa = claim `empresaId` del token, auditoría), así `requireLevel` y los
//    services funcionan sin cambios. Temporada: la del usuario para el Asistente
//    (`Usuario.asistenteTemporadaId`, 2026-12-24, para pruebas) si es una
//    temporada vigente de la empresa del token; si no, la predeterminada de la
//    empresa (el Asistente no la envía, R5). La auditoría registra la usada en
//    el email del evento. El usuario se recarga en cada llamada: un
//    usuario eliminado, baneado o sin acceso a la empresa queda fuera de
//    inmediato, aunque su token siga vigente.

declare module 'fastify' {
  interface FastifyRequest {
    // Llamada autenticada del Asistente (requireAsistente).
    fasAsistente?: { clientId: string; secretoFirma: string; temporadaId: number | null; firmaVerificada: boolean }
  }
}

export class AsistenteNoAutorizadoError extends BusinessError {
  constructor(code: string, message: string) {
    super(code, message, 401)
  }
}

const bearer = (req: FastifyRequest) => {
  const h = req.headers.authorization
  return h?.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() : ''
}

const header = (req: FastifyRequest, nombre: string) => {
  const v = req.headers[nombre]
  return Array.isArray(v) ? v[0] : v
}

async function verificarFirma(req: FastifyRequest, cuerpo: CuerpoFirmado) {
  const ctx = req.fasAsistente!
  const r = await verificarSolicitud({
    secreto: ctx.secretoFirma,
    metodo: req.method,
    // pathname + query tal como llegó (incluye /api): es lo que firmó el Asistente.
    ruta: req.url,
    cuerpo,
    timestamp: header(req, HEADER_TIMESTAMP),
    firma: header(req, HEADER_FIRMA),
  })
  if (!r.ok) throw new AsistenteNoAutorizadoError(r.motivo, 'Firma del Asistente inválida.')
  ctx.firmaVerificada = true
}

export const requireAsistente: preHandlerHookHandler = async (request) => {
  // ─── 1. Token ──────────────────────────────────────────────────────────────
  const token = bearer(request)
  if (!token) throw new AsistenteNoAutorizadoError('UNAUTHORIZED', 'Falta el token del usuario.')
  const clientes = await oauthRepo.clientesVigentes()
  const payload = await verificarAccessToken(token, clientes.map((c) => c.clientId))
  if (!payload?.sub) throw new AsistenteNoAutorizadoError('TOKEN_INVALIDO', 'El token venció o no es válido.')
  const audiencias = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  const cliente = clientes.find((c) => audiencias.includes(c.clientId))
  if (!cliente?.secretoFirmaCifrado) {
    throw new AsistenteNoAutorizadoError('FIRMA_NO_CONFIGURADA', 'El Asistente no tiene un secreto de firma configurado en FAS.')
  }
  const empresaId = Number(payload.empresaId)
  if (!Number.isInteger(empresaId) || payload.espacio !== `fas-empresa-${empresaId}`) {
    throw new AsistenteNoAutorizadoError('TOKEN_INVALIDO', 'El token no identifica una empresa.')
  }
  request.fasAsistente = {
    clientId: cliente.clientId,
    secretoFirma: decrypt(cliente.secretoFirmaCifrado),
    temporadaId: null,
    firmaVerificada: false,
  }

  // ─── 2. Firma (JSON o sin cuerpo; multipart se verifica al leerlo) ────────
  if (!request.isMultipart()) {
    await verificarFirma(request, request.rawBody ? new Uint8Array(request.rawBody) : undefined)
  }

  // ─── 3. Contexto (igual que requireAuth) ─────────────────────────────────
  const usuario = await oauthRepo.getUsuarioParaAsistente(payload.sub)
  if (!usuario || !usuario.empresas.some((e) => e.empresaId === empresaId)) {
    throw new AsistenteNoAutorizadoError('USUARIO_NO_HABILITADO', 'Su usuario ya no tiene acceso a esta empresa en FAS.')
  }
  request.fasUserId = usuario.id
  request.fasUserPerfilId = usuario.perfilId
  request.fasAccesos = new Map(usuario.perfil.accesos.map((a) => [a.itemMenu.codigo, a.nivel]))
  request.fasEmpresaId = empresaId

  const auditStore = auditoriaContext.getStore()
  if (auditStore) {
    auditStore.usuarioId = usuario.id
    auditStore.usuarioEmail = `${usuario.email} (Asistente)`
    auditStore.ip = request.ip ?? null
    auditStore.userAgent = (request.headers['user-agent'] as string | undefined) ?? null
    auditStore.ruta = request.url ?? null
  }

  const store = empresaContext.getStore()
  if (store) {
    store.empresaId = empresaId
    store.temporadaId = null
    // La temporada se resuelve ya con la empresa en el contexto (Temporada es
    // tenant, así que una temporada de otra empresa no se encuentra).
    const delUsuario = usuario.asistenteTemporadaId != null ? await getTemporadaVigente(usuario.asistenteTemporadaId) : null
    const temporada = delUsuario ?? (await getTemporadaPredeterminada())
    store.temporadaId = temporada?.id ?? null
    request.fasAsistente.temporadaId = store.temporadaId
    if (auditStore && temporada) {
      auditStore.usuarioEmail = `${usuario.email} (Asistente · temporada ${temporada.codigo}${delUsuario ? ' del usuario' : ''})`
    }
  }
}

export type CuerpoMultipartLeido = {
  campos: Record<string, string>
  archivos: (ArchivoFirmado & { mime: string })[]
}

/**
 * Lee un multipart del Asistente (≤ 5 archivos de ≤ 20 MB, servicio-asistente.md
 * §7) y verifica la firma sobre su hash canónico (§9.2). Toda ruta multipart
 * protegida por `requireAsistente` debe leer el cuerpo con esta función.
 */
export async function leerMultipartFirmado(req: FastifyRequest): Promise<CuerpoMultipartLeido> {
  const campos: Record<string, string> = {}
  const archivos: CuerpoMultipartLeido['archivos'] = []
  try {
    for await (const parte of req.parts({ limits: { files: 5, fileSize: 20 * 1024 * 1024, fields: 20, fieldSize: 1024 * 1024 } })) {
      if (parte.type === 'file') {
        archivos.push({
          campo: parte.fieldname,
          nombre: parte.filename,
          mime: parte.mimetype,
          contenido: new Uint8Array(await parte.toBuffer()),
        })
      } else {
        campos[parte.fieldname] = String(parte.value)
      }
    }
  } catch (err) {
    const e = err as { code?: string; message?: string }
    if (e.code?.startsWith('FST_')) {
      throw new BusinessError('ADJUNTOS_INVALIDOS', 'Adjuntos inválidos: máximo 5 archivos de 20 MB cada uno.', 413)
    }
    throw err
  }
  await verificarFirma(req, { campos, archivos })
  return { campos, archivos }
}
