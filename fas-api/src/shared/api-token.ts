import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'

// Token de acceso de la API Externa (Docs/api-externa.md §3.2): JWT HS256
// mínimo, firmado con una clave derivada de BETTER_AUTH_SECRET (propósito
// separado). Stateless: el guard igual recarga el cliente en cada request, así
// que revocar/desactivar/regenerar secreto corta el acceso de inmediato.

export const TOKEN_TTL_SEGUNDOS = 3600

interface ClaimsToken {
  sub: number // clienteApiId
  ver: number // secretoRotadoEn (ms): regenerar el secreto invalida los tokens previos
  iat: number
  exp: number
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url')

function clave(): Buffer {
  return createHmac('sha256', env.BETTER_AUTH_SECRET).update('fas-api-externa-token-v1').digest()
}

function firmar(datos: string): string {
  return createHmac('sha256', clave()).update(datos).digest('base64url')
}

export function emitirToken(clienteApiId: number, versionSecreto: Date, ahora = new Date()): { token: string; expiraEn: number } {
  const iat = Math.floor(ahora.getTime() / 1000)
  const claims: ClaimsToken = { sub: clienteApiId, ver: versionSecreto.getTime(), iat, exp: iat + TOKEN_TTL_SEGUNDOS }
  const datos = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`
  return { token: `${datos}.${firmar(datos)}`, expiraEn: TOKEN_TTL_SEGUNDOS }
}

/** Devuelve los claims si la firma es válida y no expiró; si no, null. */
export function verificarToken(token: string, ahora = new Date()): ClaimsToken | null {
  const partes = token.split('.')
  if (partes.length !== 3) return null
  const [h, p, firma] = partes
  const esperada = Buffer.from(firmar(`${h}.${p}`))
  const recibida = Buffer.from(firma)
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null
  try {
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'))
    if (header.alg !== 'HS256') return null
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as ClaimsToken
    if (!Number.isInteger(claims.sub) || !Number.isInteger(claims.ver) || !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)) return null
    if (claims.exp <= Math.floor(ahora.getTime() / 1000)) return null
    return claims
  } catch {
    return null
  }
}
