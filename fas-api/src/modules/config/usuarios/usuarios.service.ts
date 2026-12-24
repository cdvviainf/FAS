import { NotFoundError, ValidationError, ConflictError } from '../../../shared/errors.js'
import { validatePasswordComplexity } from '../../../shared/password-validator.js'
import { auth } from '../../../lib/auth.js'
import { findPerfilById } from '../perfiles/perfiles.repository.js'
import { findEmpresaById } from '../empresas/empresas.repository.js'
import { getTemporadaVigente } from '../config.repository.js'
import * as repo from './usuarios.repository.js'
import type { UsuarioCreateInput, UsuarioUpdateInput, CambiarPasswordInput } from './usuarios.schema.js'

const SISTEMA_USER = 'system'

/**
 * RU-Empresas: cada empresaId asignada a un usuario debe existir y estar
 * activa. Empresas inactivas ya asignadas se conservan (se muestran en el
 * detalle) pero no pueden agregarse de nuevo desde este validador.
 */
async function validarEmpresasAsignables(empresaIds: number[]) {
  for (const empresaId of empresaIds) {
    const empresa = await findEmpresaById(empresaId)
    if (!empresa) throw new NotFoundError('Empresa', String(empresaId))
    if (!empresa.activo) {
      throw new ValidationError(`La empresa "${empresa.razonSocial}" está inactiva y no puede asignarse`)
    }
  }
}

export async function listarUsuarios(page: number, limit: number, q?: string, perfilId?: number, esResponsableVenta?: boolean) {
  const { data, total } = await repo.findAllUsuarios(page, limit, q, perfilId, esResponsableVenta)
  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  }
}

export async function obtenerUsuario(id: string) {
  const usuario = await repo.findUsuarioById(id)
  if (!usuario) throw new NotFoundError('Usuario', id)
  return usuario
}

export async function crearUsuario(input: UsuarioCreateInput, currentUserId = SISTEMA_USER) {
  // RU2: validar complejidad de contraseña
  const passwordError = validatePasswordComplexity(input.password)
  if (passwordError) throw new ValidationError(passwordError)

  // RU2: validar confirmación
  if (input.password !== input.passwordConfirm) {
    throw new ValidationError('Las contraseñas no coinciden')
  }

  // RU3: perfil obligatorio
  const perfil = await findPerfilById(input.perfilId)
  if (!perfil) throw new ValidationError(`El perfil con ID ${input.perfilId} no existe`)

  // RU1: email único entre no eliminados
  const emailExistente = await repo.findUsuarioByEmail(input.email)
  if (emailExistente) {
    throw new ConflictError(`Ya existe un usuario con el email "${input.email}"`)
  }

  // Fase 4b: empresas asignadas + predeterminada (invariante §2 ya validada
  // por el schema; aquí se valida que las empresas existan y estén activas)
  if (input.empresas.length > 0) {
    await validarEmpresasAsignables(input.empresas)
  }

  // Crear usuario en Better Auth usando el internal adapter
  const ctx = await auth.$context
  const userId = ctx.generateId({ model: 'user' }) || crypto.randomUUID()

  const authUser = await ctx.internalAdapter.createUser({
    id: userId,
    email: input.email,
    name: input.nombre,
    emailVerified: false,
  })

  // Compensar si cualquier paso posterior falla — evita dejar un User huérfano en Better Auth
  try {
    const hashedPassword = await ctx.password.hash(input.password)
    await ctx.internalAdapter.linkAccount({
      userId: authUser.id,
      providerId: 'credential',
      accountId: authUser.email,
      password: hashedPassword,
    })

    // Usuario + membresías iniciales en una sola transacción (ver
    // repo.createUsuario): si empresaPredeterminadaId apunta a una empresa
    // recién asignada, ambos cambios se confirman o fallan juntos.
    return await repo.createUsuario({
      id: authUser.id,
      nombre: input.nombre,
      email: input.email,
      whatsapp: input.whatsapp,
      perfilId: input.perfilId,
      esResponsableVenta: input.esResponsableVenta,
      puedeEditarCierresAjenos: input.puedeEditarCierresAjenos,
      esInspectorCalidad: input.esInspectorCalidad,
      empresaPredeterminadaId: input.empresaPredeterminadaId ?? null,
      empresas: input.empresas,
      creadoPor: currentUserId,
    })
  } catch (err) {
    await ctx.internalAdapter.deleteUser(authUser.id).catch(() => {})
    throw err
  }
}

export async function actualizarUsuario(id: string, input: UsuarioUpdateInput, currentUserId = SISTEMA_USER) {
  const usuario = await repo.findUsuarioById(id)
  if (!usuario) throw new NotFoundError('Usuario', id)

  // Validar perfil si se cambia
  if (input.perfilId !== undefined) {
    const perfil = await findPerfilById(input.perfilId)
    if (!perfil) throw new ValidationError(`El perfil con ID ${input.perfilId} no existe`)
  }

  // Solo se validan las empresas NUEVAS (activo=true, existen). Una empresa
  // ya asignada que luego se desactivó se conserva sin volver a validarse en
  // cada guardado — si no, cualquier edición del usuario quedaría bloqueada
  // mientras retenga esa membresía (FAS-EMP-F4B-003).
  if (input.empresas !== undefined) {
    const actuales = new Set(usuario.empresas.map((e) => e.id))
    const nuevasAsignaciones = input.empresas.filter((eid) => !actuales.has(eid))
    if (nuevasAsignaciones.length > 0) {
      await validarEmpresasAsignables(nuevasAsignaciones)
    }
  }

  // Invariante §2 (empresas.md): la predeterminada efectiva debe estar entre
  // las empresas asignadas efectivas. "Efectiva" porque `input.empresas` o
  // `input.empresaPredeterminadaId` pueden no venir en este request — en ese
  // caso se usa el estado actual del usuario para completar la comparación.
  let empresaPredeterminadaIdInput = input.empresaPredeterminadaId
  if (input.empresas !== undefined) {
    if (input.empresas.length === 0) {
      // Sin empresas no puede haber predeterminada, se limpia aunque no venga explícita
      empresaPredeterminadaIdInput = null
    } else if (
      empresaPredeterminadaIdInput === undefined &&
      usuario.empresaPredeterminadaId != null &&
      !input.empresas.includes(usuario.empresaPredeterminadaId)
    ) {
      // La predeterminada actual quedó fuera del nuevo set y no se especificó una nueva
      empresaPredeterminadaIdInput = null
    }
  }

  const empresasFinal = input.empresas !== undefined ? input.empresas : usuario.empresas.map((e) => e.id)
  const predeterminadaFinal = empresaPredeterminadaIdInput !== undefined ? empresaPredeterminadaIdInput : usuario.empresaPredeterminadaId
  if (predeterminadaFinal != null && !empresasFinal.includes(predeterminadaFinal)) {
    throw new ValidationError('La empresa predeterminada debe estar entre las empresas asignadas')
  }

  // Temporada del Asistente: debe ser una temporada vigente de la empresa activa.
  if (input.asistenteTemporadaId != null && !(await getTemporadaVigente(input.asistenteTemporadaId))) {
    throw new ValidationError('La temporada para el Asistente no existe en la empresa activa')
  }

  // Usuario + membresías en una sola transacción (ver repo.updateUsuario):
  // si la predeterminada cambia a una empresa recién asignada, ambos
  // cambios se confirman o fallan juntos (FAS-EMP-F4B-001).
  return repo.updateUsuario(id, {
    nombre: input.nombre,
    whatsapp: input.whatsapp,
    perfilId: input.perfilId,
    esResponsableVenta: input.esResponsableVenta,
    puedeEditarCierresAjenos: input.puedeEditarCierresAjenos,
    esInspectorCalidad: input.esInspectorCalidad,
    asistenteTemporadaId: input.asistenteTemporadaId,
    empresaPredeterminadaId: empresaPredeterminadaIdInput,
    empresas: input.empresas,
    actualizadoPor: currentUserId,
  })
}

// ─── Avatar (UP7) ────────────────────────────────────────────────────────────
// Mismo patrón que documentos de Articulo: metadata + binario, servido por endpoint
// propio. `imagenUrl` deja de ser editable manualmente y pasa a ser la ruta de este
// endpoint, gestionada solo por el servidor.

const AVATAR_MIMES_PERMITIDOS = new Set(['image/jpeg', 'image/png', 'image/webp'])
export const MAX_AVATAR_BYTES = 3 * 1024 * 1024

export async function subirAvatar(id: string, archivo: { mime: string; datos: Buffer }) {
  await obtenerUsuario(id)
  if (!AVATAR_MIMES_PERMITIDOS.has(archivo.mime)) {
    throw new ValidationError('Tipo de imagen no permitido. Se aceptan JPG, PNG o WEBP')
  }
  if (archivo.datos.length > MAX_AVATAR_BYTES) {
    throw new ValidationError('La imagen supera el tamaño máximo de 3 MB')
  }
  return repo.upsertAvatar(id, { mime: archivo.mime, tamano: archivo.datos.length, datos: archivo.datos })
}

export async function descargarAvatar(id: string) {
  const avatar = await repo.getAvatarContenido(id)
  if (!avatar) throw new NotFoundError('Avatar', id)
  return { mime: avatar.mime, datos: Buffer.from(avatar.datos) }
}

export async function eliminarAvatar(id: string, userId: string) {
  await obtenerUsuario(id)
  await repo.deleteAvatar(id, userId)
}

// ─── Firma (2026-11-05) ──────────────────────────────────────────────────────
// Se estampa sobre la línea de firma del PDF de Cierre Comercial: solo PNG con
// canal alfa (fondo transparente). Se valida el contenido real (magic bytes +
// color type del IHDR), no solo el mimetype declarado por el cliente.

export const MAX_FIRMA_BYTES = 1 * 1024 * 1024
const PNG_FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function esPngConAlfa(datos: Buffer): boolean {
  // Firma PNG (8) + largo chunk (4) + "IHDR" (4) + ancho (4) + alto (4) +
  // bit depth (1) + color type (1, offset 25). Color type 4 = gris+alfa,
  // 6 = RGBA. (Un PNG paleta con tRNS no se admite: se pide alfa explícito.)
  if (datos.length < 26) return false
  if (!datos.subarray(0, 8).equals(PNG_FIRMA)) return false
  if (datos.subarray(12, 16).toString('ascii') !== 'IHDR') return false
  const colorType = datos[25]
  return colorType === 4 || colorType === 6
}

export async function subirFirma(id: string, archivo: { mime: string; datos: Buffer }) {
  await obtenerUsuario(id)
  if (archivo.datos.length > MAX_FIRMA_BYTES) {
    throw new ValidationError('La firma supera el tamaño máximo de 1 MB')
  }
  if (!esPngConAlfa(archivo.datos)) {
    throw new ValidationError('La firma debe ser un PNG con fondo transparente')
  }
  return repo.upsertFirma(id, { mime: 'image/png', tamano: archivo.datos.length, datos: archivo.datos })
}

export async function descargarFirma(id: string) {
  const firma = await repo.getFirmaContenido(id)
  if (!firma) throw new NotFoundError('Firma', id)
  return { mime: firma.mime, datos: Buffer.from(firma.datos) }
}

export async function eliminarFirma(id: string, userId: string) {
  await obtenerUsuario(id)
  await repo.deleteFirma(id, userId)
}

export async function cambiarPassword(id: string, input: CambiarPasswordInput) {
  const usuario = await repo.findUsuarioById(id)
  if (!usuario) throw new NotFoundError('Usuario', id)

  // RU2: validar complejidad
  const passwordError = validatePasswordComplexity(input.password)
  if (passwordError) throw new ValidationError(passwordError)

  // RU2: validar confirmación
  if (input.password !== input.passwordConfirm) {
    throw new ValidationError('Las contraseñas no coinciden')
  }

  // Actualizar contraseña vía Better Auth internal adapter (hashear antes de guardar)
  const ctx = await auth.$context
  const hashedPassword = await ctx.password.hash(input.password)
  await ctx.internalAdapter.updatePassword(id, hashedPassword)
}

export async function eliminarUsuario(id: string, currentUserId = SISTEMA_USER) {
  const usuario = await repo.findUsuarioById(id)
  if (!usuario) throw new NotFoundError('Usuario', id)

  // QAS-SI-001: no eliminar si está vinculado (asignado o solicitante) a solicitudes vigentes
  const vinculadas = await repo.countSolicitudesVinculadas(id)
  if (vinculadas > 0) {
    throw new ConflictError(
      `No se puede eliminar el usuario: está vinculado a ${vinculadas} solicitud${vinculadas === 1 ? '' : 'es'} de inspección vigente${vinculadas === 1 ? '' : 's'} (como asignado o solicitante).`,
    )
  }

  // RU4: soft delete — no puede autenticarse luego
  await repo.softDeleteUsuario(id, currentUserId)
}
