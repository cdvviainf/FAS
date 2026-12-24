import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { firmarSolicitud, manifiestoSchema, respuestaAccionSchema, type Respuesta } from '@agtechlive/contrato-asistente'
import { hashPassword } from '@better-auth/utils/password'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Etapa 2.4a — plugin asistente-auth (token de FAS + firma HMAC), manifiesto
// filtrado por permisos y `stock.corregir_pallet` sobre la Edición de Stock real
// (Docs/carga-asistida/fas-integracion.md §5.3; contrato viain-ia
// servicio-asistente.md §4.2 y §9.2).

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas del Asistente requieren fas_test; recibido "${databaseName}"`)
}

process.env.OAUTH_CLAVE_PRIVADA = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
process.env.OAUTH_EMISOR = 'https://fas.test'

type Prisma = typeof import('../../src/lib/prisma.js')['prisma']
let app: FastifyInstance
let prisma: Prisma
let firmarAccessToken: typeof import('../../src/modules/oauth/oauth.claves.js')['firmarAccessToken']

const CLIENT_ID = 'opsrelay-asistente-test'
const SECRETO_FIRMA = 'secreto-de-firma-del-asistente-0123456789'
const ACCION = 'stock.corregir_pallet'

async function limpiar() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE "audit_logs", "Session", "Account", "sesiones_carga", "pallet_lineas", "pallets", "recepciones", "articulos", "calibres", "categorias",
      "variedades", "grupos_variedad", "especies", "etiquetas", "entidad_direcciones", "entidades", "paises", "temporadas",
      "oauth_refresh_tokens", "oauth_codigos", "clientes_oauth",
      "usuario_empresas", "usuarios", "perfil_accesos", "perfiles", "items_menu", "User"
    RESTART IDENTITY CASCADE
  `)
}

async function empresaTest() {
  return (
    (await prisma.empresa.findFirst({ where: { codigo: 'EMP-ASIST' } })) ??
    prisma.empresa.create({ data: { codigo: 'EMP-ASIST', razonSocial: 'Empresa Asistente', creadoPor: 'test' } })
  )
}

async function crearUsuario(empresaId: number, nivelStock: 'TOTAL' | 'LECTURA' | null, asistenteTemporadaId?: number | null) {
  const suffix = randomBytes(4).toString('hex')
  const id = `asist-${suffix}`
  const perfil = await prisma.perfil.create({ data: { codigo: `P-${suffix}`, descripcion: 'Perfil', creadoPor: 'test' } })
  if (nivelStock) {
    const item =
      (await prisma.itemMenu.findFirst({ where: { codigo: 'OPER_STOCK_EDICION' } })) ??
      (await prisma.itemMenu.create({ data: { codigo: 'OPER_STOCK_EDICION', nombre: 'Edición de Stock', seccion: 'Operaciones' } }))
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel: nivelStock } })
  }
  const ahora = new Date()
  await prisma.user.create({ data: { id, email: `${id}@example.invalid`, name: 'Operador', emailVerified: true, createdAt: ahora, updatedAt: ahora } })
  await prisma.usuario.create({
    data: { id, nombre: 'Operador', email: `${id}@example.invalid`, perfilId: perfil.id, asistenteTemporadaId, creadoPor: 'test' },
  })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: id, empresaId, creadoPor: 'test' } })
  const token = await firmarAccessToken({ sub: id, aud: CLIENT_ID, espacio: `fas-empresa-${empresaId}`, empresaId })
  return { id, token }
}

async function crearSesionAdministracion(empresaId: number) {
  const suffix = randomBytes(4).toString('hex')
  const id = `admin-asist-${suffix}`
  const email = `${id}@example.invalid`
  const password = 'PruebaSegura123!'
  const perfil = await prisma.perfil.create({ data: { codigo: `PA-${suffix}`, descripcion: 'Administrador', creadoPor: 'test' } })
  const item =
    (await prisma.itemMenu.findFirst({ where: { codigo: 'CONFIG_USUARIOS' } })) ??
    (await prisma.itemMenu.create({ data: { codigo: 'CONFIG_USUARIOS', nombre: 'Usuarios', seccion: 'Configuración' } }))
  await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel: 'TOTAL' } })
  const ahora = new Date()
  await prisma.user.create({ data: { id, email, name: 'Administrador', emailVerified: true, createdAt: ahora, updatedAt: ahora } })
  await prisma.account.create({
    data: { id: `account-${suffix}`, userId: id, providerId: 'credential', accountId: email, password: await hashPassword(password), createdAt: ahora, updatedAt: ahora },
  })
  await prisma.usuario.create({ data: { id, nombre: 'Administrador', email, perfilId: perfil.id, creadoPor: 'test' } })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: id, empresaId, creadoPor: 'test' } })
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]
  return { cookie, id }
}

async function crearFixtures() {
  const empresa = await empresaTest()
  const e = { empresaId: empresa.id }
  const pais = await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  const temporada = await prisma.temporada.create({
    data: { ...e, codigo: 'T26', descripcion: 'Temporada 26', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), predeterminada: true, creadoPor: 'test' },
  })
  const productor = await prisma.entidad.create({
    data: { ...e, codigo: 'PROD-1', descripcion: 'Mondasol', razonSocial: 'Mondasol SpA', paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  const planta = await prisma.entidad.create({
    data: { ...e, codigo: 'PL-1', descripcion: 'Planta', razonSocial: 'Planta SpA', paisId: pais.id, tipos: ['PLANTA'], creadoPor: 'test' },
  })
  const dir = await prisma.entidadDireccion.create({ data: { entidadId: planta.id, codigo: 'D1', descripcion: 'Dir', paisId: pais.id, direccion: 'x', creadoPor: 'test' } })
  const especie = await prisma.especie.create({ data: { ...e, codigo: 'CE', descripcion: 'Cereza', creadoPor: 'test' } })
  const gv = await prisma.grupoVariedad.create({ data: { ...e, codigo: 'GV', descripcion: 'GV', especieId: especie.id, creadoPor: 'test' } })
  const lapins = await prisma.variedad.create({ data: { ...e, codigo: 'LAP', descripcion: 'Lapins', especieId: especie.id, grupoVariedadId: gv.id, creadoPor: 'test' } })
  const categoria = await prisma.categoria.create({ data: { ...e, codigo: 'C1', descripcion: 'Cat 1', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calJ = await prisma.calibre.create({ data: { ...e, codigo: 'J', descripcion: 'Jumbo', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calXL = await prisma.calibre.create({ data: { ...e, codigo: 'XL', descripcion: 'Extra Large', especieId: especie.id, orden: 2, control: [], creadoPor: 'test' } })
  // Otras suites insertan unidades con id fijo: se alinea la secuencia antes de crear.
  await prisma.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('unidades_medida', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM unidades_medida), 1))`,
  )
  const unidad =
    (await prisma.unidadMedida.findFirst({ where: { ...e, codigo: 'CAJA-AS' } })) ??
    (await prisma.unidadMedida.create({ data: { ...e, codigo: 'CAJA-AS', descripcion: 'Caja', creadoPor: 'test' } }))
  const etiqueta = await prisma.etiqueta.create({ data: { ...e, codigo: 'ETQ', descripcion: 'Etiqueta', creadoPor: 'test' } })
  const articulo = await prisma.articulo.create({
    data: { ...e, tipo: 'EMBALAJE', codigo: 'EMB-5K', descripcion: 'Caja 5 kg', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiqueta.id },
  })
  const recepcion = await prisma.recepcion.create({
    data: { ...e, numero: 'RC-2026-0001', temporadaId: temporada.id, origen: 'COMPRA', plantaId: planta.id, direccionPlantaId: dir.id, creadoPor: 'test' },
  })
  const linea = (calibreId: number, cajas: number) => ({
    especieId: especie.id, variedadId: lapins.id, categoriaId: categoria.id, articuloId: articulo.id, calibreId, cajas, etiquetaId: etiqueta.id,
  })
  const pallet = async (numeroPallet: string, lineas: ReturnType<typeof linea>[]) =>
    prisma.pallet.create({
      data: { ...e, temporadaId: temporada.id, recepcionId: recepcion.id, numeroPallet, origen: 'COMPRA', productorId: productor.id, lineas: { create: lineas } },
      include: { lineas: { orderBy: { id: 'asc' } } },
    })
  const p1 = await pallet('P-1', [linea(calJ.id, 80)])
  const p2 = await pallet('P-2', [linea(calJ.id, 40), linea(calXL.id, 40)])
  return { empresa, temporada, calJ, calXL, p1, p2, pallet, linea, articulo, unidad }
}

// ─── Cliente del contrato (firma como el Asistente) ─────────────────────────

const URL_BASE = '/api/asistente'

async function llamar(
  token: string | null,
  metodo: 'GET' | 'POST',
  ruta: string,
  cuerpo?: { json?: unknown; multipart?: { campos: Record<string, string> } },
  opciones: { secreto?: string; timestamp?: number } = {},
) {
  const url = `${URL_BASE}${ruta}`
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {}
  let payload: string | Buffer | undefined
  let firmado: Parameters<typeof firmarSolicitud>[0]['cuerpo']
  if (cuerpo?.json !== undefined) {
    payload = JSON.stringify(cuerpo.json)
    headers['content-type'] = 'application/json'
    firmado = payload
  } else if (cuerpo?.multipart) {
    const limite = `----asistente${randomBytes(6).toString('hex')}`
    payload = Buffer.from(
      Object.entries(cuerpo.multipart.campos)
        .map(([k, v]) => `--${limite}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
        .join('') + `--${limite}--\r\n`,
    )
    headers['content-type'] = `multipart/form-data; boundary=${limite}`
    firmado = { campos: cuerpo.multipart.campos, archivos: [] }
  }
  Object.assign(
    headers,
    await firmarSolicitud({ secreto: opciones.secreto ?? SECRETO_FIRMA, metodo, ruta: url, cuerpo: firmado, timestamp: opciones.timestamp }),
  )
  return app.inject({ method: metodo, url, headers, payload })
}

const proponer = (token: string, parametros: Record<string, string>, clave = randomUUID()) =>
  llamar(token, 'POST', `/acciones/${ACCION}/proponer`, {
    multipart: { campos: { parametros: JSON.stringify(parametros), textoOriginal: 'corrige el pallet', claveIdempotencia: clave } },
  })
const responder = (token: string, refSistema: string, respuesta: Respuesta, clave = randomUUID()) =>
  llamar(token, 'POST', `/acciones/${ACCION}/responder`, { json: { refSistema, respuesta, claveIdempotencia: clave } })
const ejecutar = (token: string, refSistema: string, clave = randomUUID()) =>
  llamar(token, 'POST', `/acciones/${ACCION}/ejecutar`, { json: { refSistema, aceptarAdvertencias: false, claveIdempotencia: clave } })

function contrato(r: { statusCode: number; json: () => unknown }) {
  expect(r.statusCode).toBe(200)
  return respuestaAccionSchema.parse(r.json())
}

describe('Asistente — asistente-auth, manifiesto y stock.corregir_pallet', () => {
  beforeAll(async () => {
    ;({ prisma } = await import('../../src/lib/prisma.js'))
    ;({ firmarAccessToken } = await import('../../src/modules/oauth/oauth.claves.js'))
    const { buildApp } = await import('../../src/app.js')
    app = await buildApp({ logger: false })
    await app.ready()
  }, 120_000)

  beforeEach(async () => {
    await limpiar()
    const { encrypt } = await import('../../src/lib/crypto.js')
    await prisma.clienteOAuth.create({
      data: {
        codigo: 'opsrelay', nombre: 'OpsRelay', clientId: CLIENT_ID, secretoHash: 'x'.repeat(64), redirectUris: [],
        secretoFirmaCifrado: encrypt(SECRETO_FIRMA), creadoPor: 'test',
      },
    })
  })

  afterAll(async () => {
    await limpiar()
    await app.close()
    await prisma.$disconnect()
    const { redis } = await import('../../src/lib/redis.js')
    await redis.quit()
  })

  it('rechaza sin token, con firma inválida, vencida o sin secreto configurado; filtra el manifiesto por permisos', async () => {
    const f = await crearFixtures()
    const total = await crearUsuario(f.empresa.id, 'TOTAL')
    const lectura = await crearUsuario(f.empresa.id, 'LECTURA')

    expect((await llamar(null, 'GET', '/manifiesto')).statusCode).toBe(401)
    expect((await llamar('no-es-un-jwt', 'GET', '/manifiesto')).json().error.code).toBe('TOKEN_INVALIDO')
    const otraFirma = await llamar(total.token, 'GET', '/manifiesto', undefined, { secreto: 'otro-secreto-cualquiera-123' })
    expect(otraFirma.statusCode).toBe(401)
    expect(otraFirma.json().error.code).toBe('FIRMA_INVALIDA')
    const vieja = await llamar(total.token, 'GET', '/manifiesto', undefined, { timestamp: Math.floor(Date.now() / 1000) - 600 })
    expect(vieja.json().error.code).toBe('FUERA_DE_TIEMPO')

    const m = await llamar(total.token, 'GET', '/manifiesto')
    expect(m.statusCode).toBe(200)
    const manifiesto = manifiestoSchema.parse(m.json())
    expect(manifiesto.acciones.map((a) => a.nombre)).toEqual([ACCION])
    expect(manifiestoSchema.parse((await llamar(lectura.token, 'GET', '/manifiesto')).json()).acciones).toEqual([])
    // Sin el permiso, la acción tampoco se puede invocar.
    expect((await proponer(lectura.token, { numeroPallet: 'P-1' })).statusCode).toBe(403)
    expect((await llamar(total.token, 'POST', '/acciones/no.existe/descartar', { json: { refSistema: 'x' } })).statusCode).toBe(404)

    // Usuario sin acceso a la empresa del token → 401 aunque el token sea válido.
    await prisma.usuarioEmpresa.updateMany({ where: { usuarioId: total.id }, data: { empresaId: (await prisma.empresa.create({ data: { codigo: `OTRA-${randomBytes(3).toString('hex')}`, razonSocial: 'Otra', creadoPor: 'test' } })).id } })
    expect((await llamar(total.token, 'GET', '/manifiesto')).json().error.code).toBe('USUARIO_NO_HABILITADO')

    await prisma.clienteOAuth.updateMany({ data: { secretoFirmaCifrado: null } })
    expect((await llamar(lectura.token, 'GET', '/manifiesto')).json().error.code).toBe('FIRMA_NO_CONFIGURADA')
  })

  it('con todos los parámetros llega directo al antes/después y ejecuta con editarLote (idempotente)', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')
    const clave = randomUUID()

    const r = contrato(await proponer(u.token, { numeroPallet: 'p-1', campo: 'calibre', valorNuevo: 'extra large' }, clave))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(r.refSistema).toMatch(/^SC-\d{4}-\d{4}$/)
    expect(r.resumen!.campos).toEqual(
      expect.arrayContaining([
        { etiqueta: 'Antes', valor: 'J · Jumbo' },
        { etiqueta: 'Después', valor: 'XL · Extra Large' },
      ]),
    )
    // proponer con la misma clave devuelve la misma propuesta.
    expect(contrato(await proponer(u.token, { numeroPallet: 'P-1' }, clave)).refSistema).toBe(r.refSistema)

    const claveEjecucion = randomUUID()
    const hecho = contrato(await ejecutar(u.token, r.refSistema, claveEjecucion))
    expect(hecho.estado).toBe('EJECUTADA')
    expect((await prisma.palletLinea.findFirstOrThrow({ where: { palletId: f.p1.id } })).calibreId).toBe(f.calXL.id)
    expect(contrato(await ejecutar(u.token, r.refSistema, claveEjecucion))).toEqual(hecho)
    expect((await ejecutar(u.token, r.refSistema)).statusCode).toBe(409)
  })

  it('sin temporada configurada usa la predeterminada y la guarda en la sesión', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'cajas', valorNuevo: '79' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(await prisma.sesionCarga.findFirstOrThrow({ where: { codigo: r.refSistema } })).toMatchObject({
      temporadaId: f.temporada.id,
      palletId: f.p1.id,
    })
  })

  it('con temporada del usuario busca y crea la sesión en T2, excluyendo pallets de la predeterminada', async () => {
    const f = await crearFixtures()
    const t2 = await prisma.temporada.create({
      data: { empresaId: f.empresa.id, codigo: 'T27', descripcion: 'Temporada 27', fechaInicio: new Date('2027-01-01'), fechaTermino: new Date('2027-12-31'), predeterminada: false, creadoPor: 'test' },
    })
    const recepcionBase = await prisma.recepcion.findUniqueOrThrow({ where: { id: f.p1.recepcionId! } })
    const recepcionT2 = await prisma.recepcion.create({
      data: {
        empresaId: f.empresa.id, numero: 'RC-2027-0001', temporadaId: t2.id, origen: 'COMPRA', plantaId: recepcionBase.plantaId,
        direccionPlantaId: recepcionBase.direccionPlantaId, creadoPor: 'test',
      },
    })
    const pT2 = await prisma.pallet.create({
      data: {
        empresaId: f.empresa.id, temporadaId: t2.id, recepcionId: recepcionT2.id, numeroPallet: 'T2-ONLY', origen: 'COMPRA', productorId: f.p1.productorId,
        lineas: { create: [{ especieId: f.p1.lineas[0].especieId, variedadId: f.p1.lineas[0].variedadId, categoriaId: f.p1.lineas[0].categoriaId, articuloId: f.p1.lineas[0].articuloId, calibreId: f.calJ.id, cajas: 25, etiquetaId: f.p1.lineas[0].etiquetaId }] },
      },
    })
    const u = await crearUsuario(f.empresa.id, 'TOTAL', t2.id)

    const noPredeterminada = contrato(await proponer(u.token, { numeroPallet: 'P-1' }))
    expect(noPredeterminada).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'numeroPallet' } })
    const r = contrato(await proponer(u.token, { numeroPallet: 'T2-ONLY', campo: 'cajas', valorNuevo: '24' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(await prisma.sesionCarga.findFirstOrThrow({ where: { codigo: r.refSistema } })).toMatchObject({ temporadaId: t2.id, palletId: pT2.id })
    expect(contrato(await ejecutar(u.token, r.refSistema)).estado).toBe('EJECUTADA')
    expect((await prisma.palletLinea.findFirstOrThrow({ where: { palletId: pT2.id } })).cajas).toBe(24)
  })

  it.each(['eliminada', 'de otra empresa'] as const)('si la temporada del usuario está %s vuelve a la predeterminada', async (caso) => {
    const f = await crearFixtures()
    const otraEmpresa = caso === 'de otra empresa'
      ? await prisma.empresa.create({ data: { codigo: `OTRA-${randomBytes(3).toString('hex')}`, razonSocial: 'Otra empresa', creadoPor: 'test' } })
      : f.empresa
    const invalida = await prisma.temporada.create({
      data: {
        empresaId: otraEmpresa.id, codigo: caso === 'eliminada' ? 'DEL' : 'OTRA-T', descripcion: 'No utilizable', fechaInicio: new Date('2027-01-01'), fechaTermino: new Date('2027-12-31'), predeterminada: false,
        eliminadoEn: caso === 'eliminada' ? new Date() : null, eliminadoPor: caso === 'eliminada' ? 'test' : null, creadoPor: 'test',
      },
    })
    const u = await crearUsuario(f.empresa.id, 'TOTAL', invalida.id)

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'cajas', valorNuevo: '78' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect((await prisma.sesionCarga.findFirstOrThrow({ where: { codigo: r.refSistema } })).temporadaId).toBe(f.temporada.id)
  })

  it('administra asistenteTemporadaId solo con temporadas vigentes de la empresa activa y permite volver a null', async () => {
    const f = await crearFixtures()
    const objetivo = await crearUsuario(f.empresa.id, null)
    const admin = await crearSesionAdministracion(f.empresa.id)
    const headers = { cookie: admin.cookie, 'x-empresa-id': String(f.empresa.id) }
    const t2 = await prisma.temporada.create({
      data: { empresaId: f.empresa.id, codigo: 'T-ADMIN', descripcion: 'Temporada admin', fechaInicio: new Date('2027-01-01'), fechaTermino: new Date('2027-12-31'), predeterminada: false, creadoPor: 'test' },
    })
    const otraEmpresa = await prisma.empresa.create({ data: { codigo: `OTRA-${randomBytes(3).toString('hex')}`, razonSocial: 'Otra empresa', creadoPor: 'test' } })
    const ajena = await prisma.temporada.create({
      data: { empresaId: otraEmpresa.id, codigo: 'AJENA', descripcion: 'Ajena', fechaInicio: new Date('2027-01-01'), fechaTermino: new Date('2027-12-31'), predeterminada: false, creadoPor: 'test' },
    })

    const asignada = await app.inject({ method: 'PATCH', url: `/api/config/usuarios/${objetivo.id}`, headers, payload: { asistenteTemporadaId: t2.id } })
    expect(asignada.statusCode).toBe(200)
    expect(asignada.json().asistenteTemporadaId).toBe(t2.id)
    const obtenida = await app.inject({ method: 'GET', url: `/api/config/usuarios/${objetivo.id}`, headers })
    expect(obtenida.statusCode).toBe(200)
    expect(obtenida.json().asistenteTemporadaId).toBe(t2.id)

    for (const id of [999_999_999, ajena.id]) {
      const invalida = await app.inject({ method: 'PATCH', url: `/api/config/usuarios/${objetivo.id}`, headers, payload: { asistenteTemporadaId: id } })
      expect(invalida.statusCode).toBe(422)
    }
    const limpiada = await app.inject({ method: 'PATCH', url: `/api/config/usuarios/${objetivo.id}`, headers, payload: { asistenteTemporadaId: null } })
    expect(limpiada.statusCode).toBe(200)
    expect(limpiada.json().asistenteTemporadaId).toBeNull()
  })

  it('cambia el folio, quita sus espacios y pregunta el valor nuevo cuando falta', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    const sinValor = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'folio' }))
    expect(sinValor).toMatchObject({
      estado: 'FALTAN_DATOS',
      faltante: { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', pregunta: '¿Cuál es el folio nuevo?' },
    })

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'folio', valorNuevo: ' P- 10 ' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(r.resumen!.campos).toEqual(
      expect.arrayContaining([
        { etiqueta: 'Antes', valor: 'P-1' },
        { etiqueta: 'Después', valor: 'P-10' },
      ]),
    )

    expect(contrato(await ejecutar(u.token, r.refSistema)).estado).toBe('EJECUTADA')
    expect((await prisma.pallet.findUniqueOrThrow({ where: { id: f.p1.id } })).numeroPallet).toBe('P-10')
  })

  it('corrige y ejecuta el folio aunque el artículo conservado esté inactivo', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')
    await prisma.articulo.update({ where: { id: f.articulo.id }, data: { activo: false } })

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'folio', valorNuevo: 'P-INACTIVO' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(contrato(await ejecutar(u.token, r.refSistema)).estado).toBe('EJECUTADA')
    expect((await prisma.pallet.findUniqueOrThrow({ where: { id: f.p1.id } })).numeroPallet).toBe('P-INACTIVO')
  })

  it('rechaza antes de confirmar una corrección que la Edición de Stock no aceptaría', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')
    const otraEtiqueta = await prisma.etiqueta.create({
      data: { empresaId: f.empresa.id, codigo: 'ETQ-OTRA', descripcion: 'Otra etiqueta', creadoPor: 'test' },
    })
    const etiquetaAdicional = await prisma.etiqueta.create({
      data: { empresaId: f.empresa.id, codigo: 'ETQ-ADIC', descripcion: 'Etiqueta adicional', creadoPor: 'test' },
    })
    const otroArticulo = await prisma.articulo.create({
      data: {
        empresaId: f.empresa.id, tipo: 'EMBALAJE', codigo: 'EMB-OTRO', descripcion: 'Caja incompatible',
        unidadId: f.unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: otraEtiqueta.id,
      },
    })
    await prisma.articuloEtiqueta.create({ data: { articuloId: otroArticulo.id, etiquetaId: etiquetaAdicional.id } })

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'articulo', valorNuevo: otroArticulo.codigo }))
    expect(r).toMatchObject({
      estado: 'ERROR',
      error: { code: 'CORRECCION_RECHAZADA', message: expect.stringContaining('la etiqueta es obligatoria') },
    })
    expect(r.estado).not.toBe('LISTO_PARA_CONFIRMAR')
    expect((await prisma.sesionCarga.findFirstOrThrow({ where: { codigo: r.refSistema } })).estado).toBe('ERROR')
    const noLista = await ejecutar(u.token, r.refSistema)
    expect(noLista.statusCode).toBe(409)
    expect(noLista.json().error.code).toBe('NO_LISTA')
  })

  it('rechaza un folio repetido y permite responder con uno libre', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    let r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'folio', valorNuevo: 'P-2' }))
    expect(r).toMatchObject({
      estado: 'ERROR',
      error: { code: 'FOLIO_REPETIDO', message: 'El folio P-2 ya lo tiene otro pallet de la temporada.' },
      faltante: { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo' },
    })

    r = contrato(await responder(u.token, r.refSistema, { clave: 'valorNuevo', tipo: 'VALOR', valor: 'P-3' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
  })

  it('vuelve a pedir el folio si es igual al actual', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'folio', valorNuevo: 'P-1' }))
    expect(r).toMatchObject({
      estado: 'FALTAN_DATOS',
      mensaje: 'El pallet ya tiene el folio P-1.',
      faltante: { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', pregunta: '¿Cuál es el folio nuevo?' },
    })
  })

  it('pregunta lo que falta (pallet, dato, línea, valor), valida y es idempotente en responder', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    let r = contrato(await proponer(u.token, {}))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'TEXTO_LIBRE', clave: 'numeroPallet' } })
    const ref = r.refSistema

    r = contrato(await responder(u.token, ref, { clave: 'numeroPallet', tipo: 'VALOR', valor: 'NO-EXISTE' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'numeroPallet' }, mensaje: expect.stringContaining('NO-EXISTE') })

    r = contrato(await responder(u.token, ref, { clave: 'numeroPallet', tipo: 'VALOR', valor: 'P-2' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'ELEGIR_OPCION', clave: 'campo' } })

    // Clave equivocada → 409; opción inválida → ERROR recuperable con la misma pregunta.
    expect((await responder(u.token, ref, { clave: 'linea', tipo: 'OPCION', valor: '1' })).statusCode).toBe(409)
    r = contrato(await responder(u.token, ref, { clave: 'campo', tipo: 'OPCION', valor: 'peso' }))
    expect(r).toMatchObject({ estado: 'ERROR', error: { code: 'RESPUESTA_INVALIDA' }, faltante: { clave: 'campo' } })

    r = contrato(await responder(u.token, ref, { clave: 'campo', tipo: 'OPCION', valor: 'cajas' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'ELEGIR_OPCION', clave: 'linea' } })
    const segunda = String(f.p2.lineas[1].id)

    const claveLinea = randomUUID()
    r = contrato(await responder(u.token, ref, { clave: 'linea', tipo: 'OPCION', valor: segunda }, claveLinea))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', tipoValor: 'NUMERO' } })
    // Misma clave → mismo resultado, sin volver a aplicarla.
    expect(contrato(await responder(u.token, ref, { clave: 'linea', tipo: 'OPCION', valor: segunda }, claveLinea))).toEqual(r)

    r = contrato(await responder(u.token, ref, { clave: 'valorNuevo', tipo: 'VALOR', valor: 'muchas' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'CONFIRMAR_VALOR', clave: 'valorNuevo', valorLeido: 'muchas' } })

    r = contrato(await responder(u.token, ref, { clave: 'valorNuevo', tipo: 'VALOR', valor: '55' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(r.resumen!.campos).toEqual(expect.arrayContaining([{ etiqueta: 'Línea', valor: '2' }, { etiqueta: 'Antes', valor: '40' }, { etiqueta: 'Después', valor: '55' }]))

    expect(contrato(await ejecutar(u.token, ref)).estado).toBe('EJECUTADA')
    const lineas = await prisma.palletLinea.findMany({ where: { palletId: f.p2.id, eliminadoEn: null }, orderBy: { id: 'asc' } })
    expect(lineas.map((l) => l.cajas)).toEqual([40, 55])
  })

  it('busca el pallet por sus últimos dígitos: 1 → ese, varios → elegir, más de 10 → pide más dígitos', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')
    const unico = await f.pallet('176943012658', [f.linea(f.calJ.id, 60)])
    await f.pallet('176943012758', [f.linea(f.calJ.id, 60)])
    for (let i = 0; i < 11; i++) await f.pallet(`5000${i}099`, [f.linea(f.calJ.id, 10)])

    // 1 coincidencia → se usa y sigue con el dato.
    let r = contrato(await proponer(u.token, { numeroPallet: '658' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'campo' } })
    r = contrato(await proponer(u.token, { numeroPallet: '658', campo: 'cajas', valorNuevo: '61' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(r.resumen!.campos).toEqual(expect.arrayContaining([{ etiqueta: 'Pallet', valor: '176943012658 · Mondasol' }]))

    // 2 coincidencias → elegir entre ellas.
    r = contrato(await proponer(u.token, { numeroPallet: '58' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'ELEGIR_OPCION', clave: 'pallet' } })
    if (r.faltante?.tipo !== 'ELEGIR_OPCION') throw new Error('esperaba ELEGIR_OPCION')
    expect(r.faltante.pregunta).toContain('terminan en 58')
    expect(r.faltante.opciones.map((o) => o.etiqueta)).toEqual(['176943012658 · Mondasol', '176943012758 · Mondasol'])
    r = contrato(await responder(u.token, r.refSistema, { clave: 'pallet', tipo: 'OPCION', valor: String(unico.id) }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'campo' } })

    // Más de 10 → pide más dígitos; 1 dígito no busca por terminación.
    r = contrato(await proponer(u.token, { numeroPallet: '099' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'numeroPallet' }, mensaje: 'Hay 11 pallets que terminan en 099; escriba más dígitos.' })
    r = contrato(await proponer(u.token, { numeroPallet: '8' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { clave: 'numeroPallet' }, mensaje: expect.stringContaining('No encontré') })
  })

  it('las preguntas concuerdan en género y el manifiesto explica cada dato', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')

    let r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'categoria', valorNuevo: 'B' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'CONFIRMAR_VALOR' } })
    expect(r.faltante!.pregunta).toBe('No encontré «B» como categoría válida para este pallet. ¿Cuál es?')

    r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'notaCalidad' }))
    expect(r.faltante!.pregunta).toMatch(/^¿Cuál es la nota de calidad correcta\?/)
    r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'calibre', valorNuevo: 'J' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', mensaje: 'El calibre del pallet ya es J · Jumbo.' })
    expect(r.faltante!.pregunta).toBe('¿Cuál es el calibre correcto?')
    r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'cajas', valorNuevo: '80' }))
    expect(r).toMatchObject({ mensaje: 'El pallet ya tiene 80 cajas.' })

    const m = await llamar(u.token, 'GET', '/manifiesto')
    const accion = (m.json() as { acciones: { nombre: string; parametros: { properties: { campo: { description: string; enum: string[] } } } }[] }).acciones.find(
      (a) => a.nombre === ACCION,
    )!
    expect(accion.parametros.properties.campo.description).toContain('notaCalidad = Nota de calidad')
    expect(accion.parametros.properties.campo.enum).toContain('folio')
  })

  it('no aplica si el dato cambió desde la propuesta; descartar cierra la propuesta; solo el creador la ve', async () => {
    const f = await crearFixtures()
    const u = await crearUsuario(f.empresa.id, 'TOTAL')
    const otro = await crearUsuario(f.empresa.id, 'TOTAL')

    const r = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'cajas', valorNuevo: '70' }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect((await ejecutar(otro.token, r.refSistema)).statusCode).toBe(404)
    await prisma.palletLinea.update({ where: { id: f.p1.lineas[0].id }, data: { cajas: 90 } })
    const e = contrato(await ejecutar(u.token, r.refSistema))
    expect(e).toMatchObject({ estado: 'ERROR', error: { code: 'PALLET_MODIFICADO' } })
    expect((await prisma.palletLinea.findUniqueOrThrow({ where: { id: f.p1.lineas[0].id } })).cajas).toBe(90)

    const r2 = contrato(await proponer(u.token, { numeroPallet: 'P-1', campo: 'cajas' }))
    const d = await llamar(u.token, 'POST', `/acciones/${ACCION}/descartar`, { json: { refSistema: r2.refSistema } })
    expect(d.statusCode).toBe(204)
    expect((await ejecutar(u.token, r2.refSistema)).statusCode).toBe(409)
  })
})
