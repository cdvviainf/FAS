import { z } from 'zod'

// OAuth2 client credentials (Docs/api-externa.md §3.2). Las credenciales pueden
// venir en el body (JSON o form-urlencoded) o en Authorization: Basic.
export const tokenBodySchema = z.object({
  grant_type: z.literal('client_credentials').describe('Siempre "client_credentials"'),
  client_id: z.string().min(1).max(100).optional().describe('Usuario del cliente API (o vía Authorization: Basic)'),
  client_secret: z.string().min(1).max(200).optional().describe('Contraseña del cliente API (o vía Authorization: Basic)'),
})

export const tokenResponseSchema = z.object({
  access_token: z.string().describe('Usar como Authorization: Bearer <access_token>'),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().describe('Segundos de vigencia'),
})
