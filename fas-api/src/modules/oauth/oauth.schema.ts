import { z } from 'zod'

// Proveedor OAuth mínimo (servicio-asistente.md §9.1, fas-integracion.md §9.3).

const texto = (max: number) => z.string().trim().min(1).max(max)

// RFC 7636 §4.1: code_verifier de 43 a 128 caracteres "unreserved"; el
// challenge S256 es un SHA-256 en base64url sin relleno (43 caracteres).
export const codeVerifierSchema = z.string().regex(/^[A-Za-z0-9\-._~]{43,128}$/)
const codeChallengeSchema = z.string().regex(/^[A-Za-z0-9\-_]{43}$/, 'code_challenge S256 inválido')

/** Parámetros de la solicitud de autorización (los reenvía la página de fas-web). */
export const autorizacionQuerySchema = z.object({
  response_type: z.literal('code', { error: 'response_type debe ser "code"' }),
  client_id: texto(200),
  redirect_uri: z.url().max(2000),
  state: texto(2000),
  code_challenge: codeChallengeSchema,
  code_challenge_method: z.literal('S256', { error: 'Se requiere PKCE S256' }),
})
export type AutorizacionQuery = z.infer<typeof autorizacionQuerySchema>

export const autorizacionBodySchema = z.discriminatedUnion('decision', [
  autorizacionQuerySchema.extend({ decision: z.literal('APROBAR'), empresaId: z.number().int().positive() }),
  autorizacionQuerySchema.extend({ decision: z.literal('DENEGAR') }),
])
export type AutorizacionBody = z.infer<typeof autorizacionBodySchema>

/** POST /token (application/x-www-form-urlencoded, client_secret_post). */
export const tokenBodySchema = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    client_id: texto(200),
    client_secret: texto(500),
    code: texto(200),
    redirect_uri: z.string().max(2000),
    code_verifier: z.string().max(200),
  }),
  z.object({
    grant_type: z.literal('refresh_token'),
    client_id: texto(200),
    client_secret: texto(500),
    refresh_token: texto(200),
  }),
])
export type TokenBody = z.infer<typeof tokenBodySchema>

export const usuarioIdParamsSchema = z.object({ id: texto(100) })
