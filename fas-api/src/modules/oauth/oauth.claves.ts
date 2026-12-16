import { createPublicKey, randomBytes, type KeyObject } from 'node:crypto'
import {
  SignJWT,
  calculateJwkThumbprint,
  exportJWK,
  importPKCS8,
  jwtVerify,
  type JWK,
  type JWTPayload,
} from 'jose'
import { env } from '../../config/env.js'
import { BusinessError } from '../../shared/errors.js'

// Claves de firma de los access tokens del proveedor OAuth (JWT EdDSA,
// servicio-asistente.md §9.1). La clave privada viene de OAUTH_CLAVE_PRIVADA
// (PEM PKCS#8 Ed25519); la pública se deriva de ella y se publica en el JWKS
// con `kid` = huella RFC 7638. Fail-closed: sin clave, OAuth no está disponible.

export const DURACION_ACCESS_TOKEN_SEG = 15 * 60

type Claves = { privada: KeyObject; publica: KeyObject; jwk: JWK & { kid: string } }

let cache: Promise<Claves> | null = null

export class OAuthNoDisponibleError extends BusinessError {
  constructor() {
    super('OAUTH_NO_DISPONIBLE', 'El proveedor OAuth de FAS no está configurado (OAUTH_CLAVE_PRIVADA).', 503)
  }
}

export function oauthConfigurado(): boolean {
  return !!env.OAUTH_CLAVE_PRIVADA
}

export function emisor(): string {
  return (env.OAUTH_EMISOR ?? env.API_BASE_URL ?? env.BETTER_AUTH_URL).replace(/\/+$/, '')
}

/**
 * Normaliza OAUTH_CLAVE_PRIVADA a un PEM PKCS#8 válido sin importar cómo lo
 * guardó el panel de variables: comillas alrededor, `\\n` escapados (una o
 * dos veces), saltos de línea convertidos en espacios, el PEM completo en
 * base64 o solo el cuerpo base64 sin cabecera.
 */
export function normalizarPem(valor: string): string {
  let v = valor.trim()
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1).trim()
  v = v.replace(/\\+r/g, '').replace(/\\+n/g, '\n')
  if (!v.includes('-----BEGIN')) {
    const decodificado = Buffer.from(v.replace(/\s+/g, ''), 'base64').toString('utf8')
    if (decodificado.includes('-----BEGIN PRIVATE KEY-----')) v = decodificado
  }
  const cuerpo = v
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '')
  if (!cuerpo || !/^[A-Za-z0-9+/]+=*$/.test(cuerpo)) {
    throw new Error('OAUTH_CLAVE_PRIVADA no es un PEM PKCS#8 (debe contener "-----BEGIN PRIVATE KEY-----").')
  }
  const lineas = cuerpo.match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN PRIVATE KEY-----\n${lineas}\n-----END PRIVATE KEY-----\n`
}

async function cargar(pem: string): Promise<Claves> {
  const privada = (await importPKCS8(normalizarPem(pem), 'EdDSA', { extractable: true })) as unknown as KeyObject
  const publica = createPublicKey(privada)
  const base = await exportJWK(publica)
  const kid = await calculateJwkThumbprint(base)
  return { privada, publica, jwk: { ...base, kid, alg: 'EdDSA', use: 'sig' } }
}

export async function claves(): Promise<Claves> {
  if (!env.OAUTH_CLAVE_PRIVADA) throw new OAuthNoDisponibleError()
  cache ??= cargar(env.OAUTH_CLAVE_PRIVADA).catch((err) => {
    cache = null
    throw err
  })
  return cache
}

export async function jwks() {
  const { jwk } = await claves()
  return { keys: [jwk] }
}

export type ClaimsAcceso = {
  sub: string // Usuario.id
  aud: string // client_id
  espacio: string // fas-empresa-{empresaId}
  empresaId: number
  name?: string
  email?: string
}

export async function firmarAccessToken(c: ClaimsAcceso, ahoraSeg = Math.floor(Date.now() / 1000)): Promise<string> {
  const { privada, jwk } = await claves()
  return new SignJWT({
    espacio: c.espacio,
    empresaId: c.empresaId,
    ...(c.name ? { name: c.name } : {}),
    ...(c.email ? { email: c.email } : {}),
  })
    .setProtectedHeader({ alg: 'EdDSA', kid: jwk.kid, typ: 'at+jwt' })
    .setIssuer(emisor())
    .setSubject(c.sub)
    .setAudience(c.aud)
    .setIssuedAt(ahoraSeg)
    .setExpirationTime(ahoraSeg + DURACION_ACCESS_TOKEN_SEG)
    .setJti(randomBytes(12).toString('base64url'))
    .sign(privada)
}

/**
 * Verifica un access token emitido por FAS (firma, emisor, vencimiento y
 * audiencia). Devuelve null si no vale. La vigencia del cliente y del usuario
 * la revisa quien lo usa (plugin asistente-auth).
 */
export async function verificarAccessToken(token: string, audiencias: string[]): Promise<JWTPayload | null> {
  if (audiencias.length === 0) return null
  try {
    const { publica } = await claves()
    const { payload } = await jwtVerify(token, publica, {
      issuer: emisor(),
      audience: audiencias,
      algorithms: ['EdDSA'],
      typ: 'at+jwt',
      requiredClaims: ['sub', 'exp', 'espacio'],
    })
    return payload
  } catch {
    return null
  }
}

/** Solo para tests: fuerza recargar la clave desde env. */
export function _reiniciarClaves() {
  cache = null
}
