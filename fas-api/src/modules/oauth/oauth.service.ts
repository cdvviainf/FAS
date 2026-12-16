import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors.js'
import { hashSecretoCliente } from '../../plugins/auth-guard.js'
import { DURACION_ACCESS_TOKEN_SEG, claves, firmarAccessToken } from './oauth.claves.js'
import { codeVerifierSchema, type AutorizacionBody, type AutorizacionQuery, type TokenBody } from './oauth.schema.js'
import * as repo from './oauth.repository.js'

// Proveedor OAuth 2.0 mínimo de FAS para el Asistente OpsRelay
// (Docs/carga-asistida/fas-integracion.md §9.3; viain-ia servicio-asistente.md
// §5.1 y §9.1): authorization code + PKCE S256, client_secret_post, refresh
// rotable y revocable, access token JWT EdDSA de 15 min con `espacio` = empresa.
//
// La autorización la pide la página /oauth/autorizar de fas-web (la sesión de
// FAS vive en el dominio de fas-web): GET valida y lista las empresas del
// usuario; POST emite el código (o deniega) y devuelve la URL de vuelta.

export const DURACION_CODIGO_MS = 10 * 60 * 1000
export const DURACION_REFRESH_MS = 30 * 24 * 60 * 60 * 1000

/** Error del endpoint de token en formato RFC 6749 §5.2 (`{ error }`). */
export class ErrorOAuth extends Error {
  constructor(
    public readonly error: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type',
    public readonly status = 400,
  ) {
    super(error)
  }
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')
const tokenAleatorio = () => randomBytes(32).toString('base64url')

export function espacioDeEmpresa(empresaId: number) {
  return `fas-empresa-${empresaId}`
}

function nombreEmpresa(e: { razonSocial: string; nombreFantasia: string | null }) {
  return e.nombreFantasia?.trim() || e.razonSocial
}

// ─── Autorización ────────────────────────────────────────────────────────────

async function clienteParaAutorizar(q: AutorizacionQuery) {
  const cliente = await repo.getClientePorClientId(q.client_id)
  if (!cliente || !cliente.activo || cliente.revocadoEn) {
    throw new ValidationError('La aplicación que solicita el acceso no está registrada en FAS.')
  }
  // RFC 6749 §3.1.2.3: coincidencia exacta. Un redirect_uri desconocido nunca
  // recibe una redirección (sería una redirección abierta).
  if (!cliente.redirectUris.includes(q.redirect_uri)) {
    throw new ValidationError('La dirección de retorno no está registrada para esta aplicación.')
  }
  return cliente
}

async function usuarioVigente(usuarioId: string) {
  const usuario = await repo.getUsuarioConEmpresas(usuarioId)
  if (!usuario || usuario.bloqueado) throw new ForbiddenError('Su usuario no está habilitado.')
  return usuario
}

export async function prepararAutorizacion(q: AutorizacionQuery, usuarioId: string) {
  const cliente = await clienteParaAutorizar(q)
  const usuario = await usuarioVigente(usuarioId)
  const predeterminada = usuario.empresas.some((e) => e.id === usuario.empresaPredeterminadaId)
    ? usuario.empresaPredeterminadaId
    : null
  return {
    cliente: { nombre: cliente.nombre },
    usuario: { nombre: usuario.nombre, email: usuario.email },
    empresas: usuario.empresas.map((e) => ({ id: e.id, codigo: e.codigo, nombre: nombreEmpresa(e) })),
    empresaPredeterminadaId: predeterminada,
  }
}

export async function autorizar(body: AutorizacionBody, usuarioId: string): Promise<{ redirectTo: string }> {
  const cliente = await clienteParaAutorizar(body)
  const destino = new URL(body.redirect_uri)
  if (body.decision === 'DENEGAR') {
    destino.searchParams.set('error', 'access_denied')
    destino.searchParams.set('state', body.state)
    return { redirectTo: destino.toString() }
  }
  const usuario = await usuarioVigente(usuarioId)
  if (!usuario.empresas.some((e) => e.id === body.empresaId)) {
    throw new ForbiddenError('No tiene acceso a la empresa elegida.')
  }
  await claves() // fail-closed antes de emitir un código que no se podría canjear
  const codigo = tokenAleatorio()
  await repo.crearCodigo({
    clienteId: cliente.id,
    usuarioId: usuario.id,
    empresaId: body.empresaId,
    codigoHash: sha256(codigo),
    redirectUri: body.redirect_uri,
    codeChallenge: body.code_challenge,
    expiraEn: new Date(Date.now() + DURACION_CODIGO_MS),
  })
  destino.searchParams.set('code', codigo)
  destino.searchParams.set('state', body.state)
  return { redirectTo: destino.toString() }
}

// ─── Token ───────────────────────────────────────────────────────────────────

async function autenticarCliente(clientId: string, secreto: string) {
  const cliente = await repo.getClientePorClientId(clientId)
  // Se calcula y compara siempre (mismo costo exista o no el cliente).
  const recibido = Buffer.from(hashSecretoCliente(secreto))
  const esperado = Buffer.from(cliente?.secretoHash ?? '0'.repeat(64))
  const coincide = esperado.length === recibido.length && timingSafeEqual(esperado, recibido)
  if (!cliente || !coincide || !cliente.activo || cliente.revocadoEn) throw new ErrorOAuth('invalid_client', 401)
  return cliente
}

/** El usuario y su acceso a la empresa se revisan de nuevo en cada canje y renovación. */
async function usuarioParaToken(usuarioId: string, empresaId: number) {
  const usuario = await repo.getUsuarioConEmpresas(usuarioId)
  if (!usuario || usuario.bloqueado || !usuario.empresas.some((e) => e.id === empresaId)) {
    throw new ErrorOAuth('invalid_grant')
  }
  return usuario
}

async function emitirTokens(
  cliente: { id: number; clientId: string },
  usuario: { id: string; nombre: string; email: string },
  empresaId: number,
  familia: string,
  rotar?: { refreshId: number; ahora: Date },
) {
  const accessToken = await firmarAccessToken({
    sub: usuario.id,
    aud: cliente.clientId,
    espacio: espacioDeEmpresa(empresaId),
    empresaId,
    name: usuario.nombre,
    email: usuario.email,
  })
  const refreshToken = tokenAleatorio()
  const nuevo = {
    clienteId: cliente.id,
    usuarioId: usuario.id,
    empresaId,
    tokenHash: sha256(refreshToken),
    familia,
    expiraEn: new Date(Date.now() + DURACION_REFRESH_MS),
  }
  if (rotar) {
    if (!(await repo.rotarRefresh(rotar.refreshId, rotar.ahora, nuevo))) throw new ErrorOAuth('invalid_grant')
  } else {
    await repo.crearRefresh(nuevo)
  }
  return {
    access_token: accessToken,
    token_type: 'Bearer' as const,
    expires_in: DURACION_ACCESS_TOKEN_SEG,
    refresh_token: refreshToken,
  }
}

function desafioS256(verificador: string) {
  return createHash('sha256').update(verificador).digest('base64url')
}

export async function token(body: TokenBody) {
  const cliente = await autenticarCliente(body.client_id, body.client_secret)
  const ahora = new Date()

  if (body.grant_type === 'authorization_code') {
    const codigo = await repo.getCodigoPorHash(sha256(body.code))
    if (!codigo || codigo.clienteId !== cliente.id) throw new ErrorOAuth('invalid_grant')
    // Un solo uso: se consume antes de mirar el resto (un código filtrado no
    // admite un segundo intento con otro verificador).
    if (!(await repo.consumirCodigo(codigo.id, ahora))) throw new ErrorOAuth('invalid_grant')
    if (codigo.redirectUri !== body.redirect_uri) throw new ErrorOAuth('invalid_grant')
    if (!codeVerifierSchema.safeParse(body.code_verifier).success) throw new ErrorOAuth('invalid_grant')
    const esperado = Buffer.from(codigo.codeChallenge)
    const recibido = Buffer.from(desafioS256(body.code_verifier))
    if (esperado.length !== recibido.length || !timingSafeEqual(esperado, recibido)) throw new ErrorOAuth('invalid_grant')
    const usuario = await usuarioParaToken(codigo.usuarioId, codigo.empresaId)
    return emitirTokens(cliente, usuario, codigo.empresaId, randomUUID())
  }

  const refresh = await repo.getRefreshPorHash(sha256(body.refresh_token))
  if (!refresh || refresh.clienteId !== cliente.id || refresh.revocadoEn || refresh.expiraEn <= ahora) {
    throw new ErrorOAuth('invalid_grant')
  }
  if (refresh.rotadoEn) {
    // Reuso de un refresh ya rotado: posible robo → se revoca toda la familia
    // (el Asistente pedirá volver a ingresar).
    await repo.revocarFamilia(refresh.familia, ahora, 'reuso-refresh')
    throw new ErrorOAuth('invalid_grant')
  }
  const usuario = await usuarioParaToken(refresh.usuarioId, refresh.empresaId)
  return emitirTokens(cliente, usuario, refresh.empresaId, refresh.familia, { refreshId: refresh.id, ahora })
}

// ─── Revocación (Configuración → Usuarios) ───────────────────────────────────

export async function accesosAppTerreno(usuarioId: string) {
  const usuario = await repo.getUsuarioConEmpresas(usuarioId)
  if (!usuario) throw new NotFoundError('Usuario', usuarioId)
  return { vigentes: await repo.contarAccesosVigentes(usuarioId, new Date()) }
}

export async function revocarAppTerreno(usuarioId: string, por: string) {
  const usuario = await repo.getUsuarioConEmpresas(usuarioId)
  if (!usuario) throw new NotFoundError('Usuario', usuarioId)
  const revocados = await repo.revocarRefreshDeUsuario(usuarioId, new Date(), por)
  return { revocados }
}
