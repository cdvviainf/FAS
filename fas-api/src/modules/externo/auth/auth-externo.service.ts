import { timingSafeEqual } from 'node:crypto'
import { UnauthorizedError } from '../../../shared/errors.js'
import { hashSecretoCliente } from '../../../plugins/auth-guard.js'
import { emitirToken } from '../../../shared/api-token.js'
import * as repo from './auth-externo.repository.js'

// Mensaje único para toda falla: no revela si el cliente existe.
const CREDENCIALES_INVALIDAS = 'Credenciales del cliente API inválidas.'

export async function emitirTokenCliente(clientId: string, secreto: string) {
  const cliente = await repo.getClientePorClientId(clientId)
  // Se calcula el hash siempre (mismo costo exista o no el cliente).
  const recibido = Buffer.from(hashSecretoCliente(secreto))
  const esperado = Buffer.from(cliente?.secretoHash ?? '0'.repeat(64))
  const coincide = esperado.length === recibido.length && timingSafeEqual(esperado, recibido)
  const ahora = new Date()
  if (
    !cliente || !coincide ||
    !cliente.activo || cliente.revocadoEn ||
    (cliente.expiraEn && cliente.expiraEn <= ahora) ||
    !cliente.empresa.activo || cliente.empresa.eliminadoEn
  ) {
    throw new UnauthorizedError(CREDENCIALES_INVALIDAS)
  }
  const { token, expiraEn } = emitirToken(cliente.id, cliente.secretoRotadoEn, ahora)
  return { access_token: token, token_type: 'Bearer' as const, expires_in: expiraEn }
}
