import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { firmarSolicitud, manifiestoSchema, respuestaAccionOProcesandoSchema, respuestaAccionSchema, type Respuesta, type RespuestaAccion } from '@agtechlive/contrato-asistente'
import { ErrorDataNorm, type ColumnasExtraccion, type EmparejarColumnas, type Extraccion, type Feedback, type SolicitudExtraccion } from '@agtechlive/data-norm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Etapa 2.4b — `recepcion.cargar` del Asistente (fas-integracion.md §5.1.b,
// §5.3, §5.4): extracción directa en DataNorm (cliente FALSO, nunca el real),
// faltantes, validación en seco con el motor real, creación de la Recepción y
// feedback.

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
let encrypt: (s: string) => string

const CLIENT_ID = 'opsrelay-recepcion-test'
const SECRETO_FIRMA = 'secreto-de-firma-del-asistente-recepcion'
const ACCION = 'recepcion.cargar'

// ─── DataNorm falso ──────────────────────────────────────────────────────────

type Celda = {
  valor: string | number | boolean | null
  confianza: 'ALTA' | 'MEDIA' | 'BAJA'
  fuente: 'ARCHIVO' | 'IA'
  textoOriginal?: string
  candidatos?: { codigo: string; descripcion: string }[]
}
const datanorm = {
  solicitudes: [] as { solicitud: SolicitudExtraccion; archivos: string[] }[],
  feedbacks: [] as { id: number; feedback: Feedback }[],
  emparejamientos: [] as { id: number; columnas: EmparejarColumnas['columnas'] }[],
  extraccion: null as Extraccion | null,
  columnas: {
    pendientes: [], decididas: {},
    columnas: [
      { id: 'col-articulo', letra: 'D', cabecera: 'Código embalaje', ejemplos: ['ART', 'ART-2'] },
      { id: 'col-calibre', letra: 'E', cabecera: 'Tamaño', ejemplos: ['XL', 'L'] },
    ],
    mapeo: [],
  } as ColumnasExtraccion,
  errorObtenerColumnas: null as Error | null,
  errorEmparejarColumnas: null as Error | null,
  extraccionEmparejada: null as Extraccion | null,
}
const clienteFalso = {
  async crearExtraccion(solicitud: SolicitudExtraccion, archivos: { nombre: string }[]) {
    const ya = datanorm.solicitudes.find((s) => s.solicitud.claveIdempotencia === solicitud.claveIdempotencia)
    if (!ya) datanorm.solicitudes.push({ solicitud, archivos: archivos.map((a) => a.nombre) })
    return { extraccion: { id: 77, estado: 'PROCESANDO' as const }, nueva: !ya }
  },
  async obtenerExtraccion(id: number) {
    return datanorm.extraccion ?? ({ id, estado: 'PROCESANDO', resultado: null, error: null } as unknown as Extraccion)
  },
  async obtenerColumnas(_id: number) {
    if (datanorm.errorObtenerColumnas) throw datanorm.errorObtenerColumnas
    return datanorm.columnas
  },
  async emparejarColumnas(id: number, columnas: EmparejarColumnas['columnas']) {
    datanorm.emparejamientos.push({ id, columnas })
    if (datanorm.errorEmparejarColumnas) throw datanorm.errorEmparejarColumnas
    return datanorm.extraccionEmparejada ?? datanorm.extraccion!
  },
  async enviarFeedback(id: number, feedback: Feedback) {
    datanorm.feedbacks.push({ id, feedback })
    return { id, reemplazado: false, feedbackRecibidoEn: new Date().toISOString(), celdasRevisadas: 0, celdasCorregidas: 0, correcciones: 0, alias: { confirmados: 0, rechazados: 0 }, formato: null }
  },
}

function extraccionCompleta(filas: Record<string, Celda>[], cabecera: Record<string, Celda> = {}, pendientes: string[] = []): Extraccion {
  return {
    id: 77, espacio: 'x', estado: 'COMPLETADA', metodo: 'IA_VALORES', tipoDocumento: { clave: 'fas-recepcion-asistente', version: 1 },
    archivos: [], resultado: { metodo: 'IA_VALORES', cabecera, filas, advertencias: [] }, error: null, creadoEn: '', completadoEn: '',
    columnas: { pendientes, decididas: {} },
  } as unknown as Extraccion
}

function completar(filas: Record<string, Celda>[], cabecera: Record<string, Celda> = {}, pendientes: string[] = []) {
  datanorm.extraccion = extraccionCompleta(filas, cabecera, pendientes)
}

const alta = (valor: string | number | null): Celda => ({ valor, confianza: 'ALTA', fuente: 'ARCHIVO' })
function filaLeida(pallet: string, cajas: Celda, calibre: Celda | null = alta('XL')): Record<string, Celda> {
  return {
    NUMERO_PALLET: alta(pallet), ESPECIE: alta('UV'), VARIEDAD: alta('RG'), CATEGORIA: alta('CAT1'), ARTICULO: alta('ART'),
    ...(calibre ? { CALIBRE: calibre } : {}), CAJAS: cajas, PRODUCTOR: alta('114802'), FECHA_EMBALAJE: alta('2026-12-01'),
    PACKING: alta('PACK'),
  }
}

// ─── Datos ───────────────────────────────────────────────────────────────────

async function limpiar() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "sesiones_carga_archivos", "sesiones_carga", "productor_plantas", "integracion_parametros", "integraciones",
      "pallet_lineas", "pallets", "recepcion_adjuntos_contenido", "recepcion_adjuntos", "recepciones",
      "orden_compra_linea", "orden_compra_cuota_pago", "ordenes_compra", "articulos", "monedas",
      "calibres", "categorias", "variedades", "grupos_variedad", "especies", "predios",
      "entidad_direcciones", "entidades", "etiquetas", "tipos_pallet", "paises", "temporadas",
      "orden_compra_linea_calibre", "notas_calidad", "notas_condicion",
      "oauth_refresh_tokens", "oauth_codigos", "clientes_oauth",
      "usuario_empresas", "usuarios", "perfil_accesos", "perfiles", "items_menu", "User"
    RESTART IDENTITY CASCADE
  `)
  datanorm.solicitudes = []
  datanorm.feedbacks = []
  datanorm.emparejamientos = []
  datanorm.extraccion = null
  datanorm.errorObtenerColumnas = null
  datanorm.errorEmparejarColumnas = null
  datanorm.extraccionEmparejada = null
}

async function fixtures(conIntegracion = true) {
  const { empresaContext } = await import('../../src/lib/empresa-context.js')
  const entidadesSvc = await import('../../src/modules/config/entidades/entidades.service.js')
  const ocSvc = await import('../../src/modules/compras/ordenes-compra/ordenes-compra.service.js')
  const emp =
    (await prisma.empresa.findFirst({ where: { codigo: 'EMP-ASIST-RC' } })) ??
    (await prisma.empresa.create({ data: { codigo: 'EMP-ASIST-RC', razonSocial: 'Empresa RC', creadoPor: 'test' } }))
  const ctx = <T>(fn: () => Promise<T>) => empresaContext.run({ empresaId: emp.id }, fn)
  const e = { empresaId: emp.id }
  const pais = await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  // El productor también es planta pero SIN dirección: la planta se pregunta.
  const productor = await prisma.entidad.create({
    data: { ...e, codigo: 'PROD-01', descripcion: 'Mondasol', razonSocial: 'Mondasol SpA', paisId: pais.id, tipos: ['PRODUCTOR', 'PLANTA'], creadoPor: 'test' },
  })
  const sinOc = await prisma.entidad.create({
    data: { ...e, codigo: 'PROD-02', descripcion: 'Sin OC', razonSocial: 'Sin OC SpA', paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  await prisma.predio.create({ data: { ...e, entidadId: productor.id, codigo: 'PRE-1', descripcion: 'Predio', codigoCsg: '114802', nombreCsg: 'Fundo', creadoPor: 'test' } })
  const planta = await prisma.entidad.create({
    data: { ...e, codigo: 'PLANTA-01', descripcion: 'Planta Uno', razonSocial: 'Planta Uno SpA', paisId: pais.id, tipos: ['PLANTA'], creadoPor: 'test' },
  })
  await ctx(() => entidadesSvc.crearDireccion(planta.id, { codigo: 'D1', descripcion: 'Central', paisId: pais.id, direccion: 'Camino 1', esPorDefecto: true }, 'test'))
  const especie = await prisma.especie.create({ data: { ...e, codigo: 'UV', descripcion: 'Uva', creadoPor: 'test' } })
  const gv = await prisma.grupoVariedad.create({ data: { ...e, codigo: 'GV', descripcion: 'GV', especieId: especie.id, creadoPor: 'test' } })
  const variedad = await prisma.variedad.create({ data: { ...e, codigo: 'RG', descripcion: 'Red Globe', especieId: especie.id, grupoVariedadId: gv.id, creadoPor: 'test' } })
  const categoria = await prisma.categoria.create({ data: { ...e, codigo: 'CAT1', descripcion: 'Categoría 1', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibre = await prisma.calibre.create({ data: { ...e, codigo: 'XL', descripcion: 'Extra Large', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const tipoPallet = await prisma.tipoPallet.create({ data: { ...e, codigo: 'TP', descripcion: 'TP', creadoPor: 'test' } })
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('unidades_medida', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM unidades_medida), 1))`)
  const unidad =
    (await prisma.unidadMedida.findFirst({ where: { ...e, codigo: 'CAJA-RC' } })) ??
    (await prisma.unidadMedida.create({ data: { ...e, codigo: 'CAJA-RC', descripcion: 'Caja', creadoPor: 'test' } }))
  const etiqueta = await prisma.etiqueta.create({ data: { ...e, codigo: 'ETQ', descripcion: 'Etiqueta', creadoPor: 'test' } })
  const articulo = await prisma.articulo.create({
    data: { ...e, tipo: 'EMBALAJE', codigo: 'ART', descripcion: 'Caja', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiqueta.id },
  })
  await prisma.entidad.create({
    data: { ...e, codigo: 'PACK', descripcion: 'Packing', razonSocial: 'Packing SpA', paisId: pais.id, tipos: ['PACKING'], csp: '9876', creadoPor: 'test' },
  })
  await prisma.temporada.create({
    data: { ...e, codigo: 'T26', descripcion: 'T26', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), predeterminada: true, creadoPor: 'test' },
  })
  const moneda = await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } })
  const oc = await ctx(() => ocSvc.crearOrdenCompra({ entidadProductorId: productor.id, monedaId: moneda.id }, 'test'))
  await ctx(() =>
    ocSvc.agregarLinea(oc.id, {
      especieId: especie.id, variedadId: variedad.id, categoriaId: categoria.id, articuloId: articulo.id,
      calibreIds: [calibre.id], tipoPalletId: tipoPallet.id, cantidadPallets: 2, cajasPorPallet: 50, cajas: 100, precioUsdCaja: 8,
    }),
  )
  await ctx(() => ocSvc.actualizarOrdenCompra(oc.id, { estado: 'EMITIDA' }, 'test'))
  if (conIntegracion) {
    const integracion = await prisma.integracion.create({
      data: { ...e, codigo: 'EXTRACCION', descripcion: 'DataNorm', url: 'https://datanorm.test', creadoPor: 'test' },
    })
    await prisma.integracionParametro.createMany({
      data: [
        { integracionId: integracion.id, idExterno: 'API_KEY', valorExterno: encrypt('api-key-test'), sensible: true },
        { integracionId: integracion.id, idExterno: 'SECRETO_WEBHOOK', valorExterno: encrypt('secreto-webhook-test'), sensible: true },
      ],
    })
  }
  return { emp, productor, sinOc, planta, oc: await prisma.ordenCompra.findUniqueOrThrow({ where: { id: oc.id } }) }
}

async function usuario(empresaId: number, accesos: Record<string, 'TOTAL' | 'LECTURA'> = { COMPRAS_RECEPCION: 'TOTAL' }) {
  const suffix = randomBytes(4).toString('hex')
  const id = `asist-rc-${suffix}`
  const perfil = await prisma.perfil.create({ data: { codigo: `P-${suffix}`, descripcion: 'Perfil', creadoPor: 'test' } })
  for (const [codigo, nivel] of Object.entries(accesos)) {
    const item =
      (await prisma.itemMenu.findFirst({ where: { codigo } })) ??
      (await prisma.itemMenu.create({ data: { codigo, nombre: codigo, seccion: 'Test' } }))
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  }
  const ahora = new Date()
  await prisma.user.create({ data: { id, email: `${id}@example.invalid`, name: 'Operador', emailVerified: true, createdAt: ahora, updatedAt: ahora } })
  await prisma.usuario.create({ data: { id, nombre: 'Operador', email: `${id}@example.invalid`, perfilId: perfil.id, creadoPor: 'test' } })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: id, empresaId, creadoPor: 'test' } })
  return { id, token: await firmarAccessToken({ sub: id, aud: CLIENT_ID, espacio: `fas-empresa-${empresaId}`, empresaId }) }
}

// ─── Cliente del contrato (firma como el Asistente) ─────────────────────────

async function llamar(
  token: string,
  metodo: 'GET' | 'POST',
  ruta: string,
  cuerpo?: { json?: unknown; multipart?: { campos: Record<string, string>; archivos?: { campo: string; nombre: string; mime: string; contenido: Buffer }[] } },
) {
  const url = `/api/asistente${ruta}`
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }
  let payload: string | Buffer | undefined
  let firmado: Parameters<typeof firmarSolicitud>[0]['cuerpo']
  if (cuerpo?.json !== undefined) {
    payload = JSON.stringify(cuerpo.json)
    headers['content-type'] = 'application/json'
    firmado = payload
  } else if (cuerpo?.multipart) {
    const b = `----asistente${randomBytes(6).toString('hex')}`
    const partes: Buffer[] = []
    for (const [k, v] of Object.entries(cuerpo.multipart.campos)) {
      partes.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
    }
    for (const a of cuerpo.multipart.archivos ?? []) {
      partes.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${a.campo}"; filename="${a.nombre}"\r\nContent-Type: ${a.mime}\r\n\r\n`))
      partes.push(a.contenido, Buffer.from('\r\n'))
    }
    partes.push(Buffer.from(`--${b}--\r\n`))
    payload = Buffer.concat(partes)
    headers['content-type'] = `multipart/form-data; boundary=${b}`
    firmado = {
      campos: cuerpo.multipart.campos,
      archivos: (cuerpo.multipart.archivos ?? []).map((a) => ({ campo: a.campo, nombre: a.nombre, contenido: new Uint8Array(a.contenido) })),
    }
  }
  Object.assign(headers, await firmarSolicitud({ secreto: SECRETO_FIRMA, metodo, ruta: url, cuerpo: firmado }))
  return app.inject({ method: metodo, url, headers, payload })
}

const FOTO = { campo: 'adjuntos', nombre: 'guia.jpg', mime: 'image/jpeg', contenido: Buffer.from('jpeg-falso') }

const proponer = (token: string, parametros: Record<string, string>, archivos = [FOTO], clave = randomUUID()) =>
  llamar(token, 'POST', `/acciones/${ACCION}/proponer`, {
    multipart: { campos: { parametros: JSON.stringify(parametros), textoOriginal: 'carga los pallets de la foto', claveIdempotencia: clave }, archivos },
  })
const estado = (token: string, ref: string) => llamar(token, 'GET', `/acciones/${ACCION}/estado?refSistema=${encodeURIComponent(ref)}`)
const responder = (token: string, refSistema: string, respuesta: Respuesta) =>
  llamar(token, 'POST', `/acciones/${ACCION}/responder`, { json: { refSistema, respuesta, claveIdempotencia: randomUUID() } })
const ejecutar = (token: string, refSistema: string, clave = randomUUID(), aceptarAdvertencias = false) =>
  llamar(token, 'POST', `/acciones/${ACCION}/ejecutar`, { json: { refSistema, aceptarAdvertencias, claveIdempotencia: clave } })

/** Como el Asistente (§9.3): consulta `estado` hasta que deja de estar PROCESANDO. */
async function estadoFinal(token: string, ref: string) {
  for (let i = 0; i < 100; i++) {
    const r = await estado(token, ref)
    if (r.statusCode !== 202) return r
    await new Promise((res) => setTimeout(res, 20))
  }
  throw new Error('la acción siguió PROCESANDO')
}

function contrato(r: { statusCode: number; json: () => unknown }): RespuestaAccion {
  expect(r.statusCode).toBe(200)
  return respuestaAccionSchema.parse(r.json())
}

function contratoOProcesando(r: { statusCode: number; json: () => unknown }) {
  expect([200, 202]).toContain(r.statusCode)
  return respuestaAccionOProcesandoSchema.parse(r.json())
}

describe('Asistente — recepcion.cargar', () => {
  beforeAll(async () => {
    ;({ prisma } = await import('../../src/lib/prisma.js'))
    ;({ firmarAccessToken } = await import('../../src/modules/oauth/oauth.claves.js'))
    ;({ encrypt } = await import('../../src/lib/crypto.js'))
    const { setFabricaClienteDataNorm } = await import('../../src/modules/carga-asistida/cliente-datanorm.js')
    setFabricaClienteDataNorm(() => clienteFalso as never)
    const { buildApp } = await import('../../src/app.js')
    app = await buildApp({ logger: false })
    await app.ready()
  }, 120_000)

  beforeEach(async () => {
    await limpiar()
    await prisma.clienteOAuth.create({
      data: {
        codigo: 'opsrelay', nombre: 'OpsRelay', clientId: CLIENT_ID, secretoHash: 'x'.repeat(64), redirectUris: [],
        secretoFirmaCifrado: encrypt(SECRETO_FIRMA), creadoPor: 'test',
      },
    })
  })

  afterAll(async () => {
    const { setFabricaClienteDataNorm } = await import('../../src/modules/carga-asistida/cliente-datanorm.js')
    setFabricaClienteDataNorm(null)
    await limpiar()
    await app.close()
    await prisma.$disconnect()
    const { redis } = await import('../../src/lib/redis.js')
    await redis.quit()
  })

  it('el manifiesto la ofrece solo con COMPRAS_RECEPCION TOTAL y la integración EXTRACCION activa; exige adjunto', async () => {
    const f = await fixtures(false)
    const u = await usuario(f.emp.id, { COMPRAS_RECEPCION: 'TOTAL' })
    const lectura = await usuario(f.emp.id, { COMPRAS_RECEPCION: 'LECTURA' })
    expect(manifiestoSchema.parse((await llamar(u.token, 'GET', '/manifiesto')).json()).acciones).toEqual([])

    await prisma.integracion.create({ data: { empresaId: f.emp.id, codigo: 'EXTRACCION', descripcion: 'DataNorm', url: 'https://datanorm.test', creadoPor: 'test' } }).then((i) =>
      prisma.integracionParametro.createMany({
        data: [
          { integracionId: i.id, idExterno: 'API_KEY', valorExterno: encrypt('k'), sensible: true },
          { integracionId: i.id, idExterno: 'SECRETO_WEBHOOK', valorExterno: encrypt('s'), sensible: true },
        ],
      }),
    )
    const m = manifiestoSchema.parse((await llamar(u.token, 'GET', '/manifiesto')).json())
    expect(m.acciones.map((a) => a.nombre)).toEqual([ACCION])
    expect(m.acciones[0]).toMatchObject({ aceptaAdjuntos: true, adjuntosObligatorios: true, asincronica: true })
    expect(manifiestoSchema.parse((await llamar(lectura.token, 'GET', '/manifiesto')).json()).acciones).toEqual([])

    const sinAdjunto = await proponer(u.token, {}, [])
    expect(sinAdjunto.statusCode).toBe(422)
    expect(sinAdjunto.json().error.code).toBe('ADJUNTOS_OBLIGATORIOS')
  })

  it('caso Mondasol: lee, pregunta planta, calibres, cajas dudosas y diferencias; crea la Recepción y envía el feedback', async () => {
    const f = await fixtures()
    const u = await usuario(f.emp.id)
    const clave = randomUUID()

    const p = await proponer(u.token, { productor: 'mondasol', fecha: '2026-12-15' }, [FOTO], clave)
    expect(p.statusCode).toBe(202)
    const ref = p.json().refSistema as string
    expect(p.json()).toMatchObject({ estado: 'PROCESANDO' })
    expect((await estado(u.token, ref)).statusCode).toBe(202)
    // La extracción se pidió una sola vez, con el archivo, el espacio y la clave = código de la sesión.
    expect(datanorm.solicitudes).toHaveLength(1)
    expect(datanorm.solicitudes[0]).toMatchObject({ archivos: ['guia.jpg'], solicitud: { espacio: `fas-empresa-${f.emp.id}`, claveIdempotencia: ref } })
    // proponer repetido con la misma clave → misma sesión.
    expect((await proponer(u.token, { productor: 'mondasol' }, [FOTO], clave)).json().refSistema).toBe(ref)

    // DataNorm termina: sin calibre en el documento y cajas del P-1 leídas por IA con confianza media.
    completar([filaLeida('P-1', { valor: 60, confianza: 'MEDIA', fuente: 'IA', textoOriginal: '6O' }, null), filaLeida('P-2', alta(50), null)])

    // Cabecera: productor por nombre, OC única, planta preguntada (la del productor no tiene dirección).
    let r = contrato(await estadoFinal(u.token, ref))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'TEXTO_LIBRE', clave: 'planta' } })
    expect(r.mensaje).toContain('dirección por defecto')

    r = contrato(await responder(u.token, ref, { clave: 'planta', tipo: 'VALOR', valor: 'planta uno' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'COMPLETAR_COLUMNA', clave: 'CALIBRE', opcionesValidas: ['XL'] } })
    expect(r.faltante!.tipo === 'COMPLETAR_COLUMNA' && r.faltante.filas.map((x) => x.ref)).toEqual(['1', '2'])

    r = contrato(await responder(u.token, ref, { clave: 'CALIBRE', tipo: 'COLUMNA', valores: [{ ref: '1', valor: 'extra large' }, { ref: '2', valor: 'xl' }] }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'CONFIRMAR_VALOR', clave: 'CAJAS.1', valorLeido: '6O' } })

    r = contrato(await responder(u.token, ref, { clave: 'CAJAS.1', tipo: 'VALOR', valor: '60' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'ACEPTAR_ADVERTENCIAS', clave: 'advertencias' } })

    // Sin aceptar → la misma pregunta (recuperable); aceptando → listo.
    r = contrato(await responder(u.token, ref, { clave: 'advertencias', tipo: 'ACEPTAR', acepta: false }))
    expect(r).toMatchObject({ estado: 'ERROR', faltante: { clave: 'advertencias' } })
    r = contrato(await responder(u.token, ref, { clave: 'advertencias', tipo: 'ACEPTAR', acepta: true }))
    expect(r.estado).toBe('LISTO_PARA_CONFIRMAR')
    expect(r.resumen!.campos).toEqual(
      expect.arrayContaining([
        { etiqueta: 'Orden de compra', valor: f.oc.numero },
        { etiqueta: 'Productor', valor: 'Mondasol' },
        { etiqueta: 'Planta', valor: 'Planta Uno' },
        { etiqueta: 'Fecha', valor: '2026-12-15' },
        { etiqueta: 'Total de cajas', valor: '110' },
      ]),
    )
    expect(await prisma.recepcion.count()).toBe(0) // R1: nada escrito antes de ejecutar

    const claveEjecucion = randomUUID()
    const hecho = contrato(await ejecutar(u.token, ref, claveEjecucion))
    expect(hecho.estado).toBe('EJECUTADA')
    expect(hecho.resumen!.enlace).toMatch(/\/dashboard\/compras\/recepciones\/\d+$/)
    expect(contrato(await ejecutar(u.token, ref, claveEjecucion))).toEqual(hecho)

    const recepcion = await prisma.recepcion.findFirstOrThrow({
      include: { pallets: { include: { lineas: true }, orderBy: { numeroPallet: 'asc' } }, adjuntos: { orderBy: { id: 'asc' } } },
    })
    expect(recepcion).toMatchObject({ ordenCompraId: f.oc.id, plantaId: f.planta.id, estado: 'VALIDADA', creadoPor: u.id })
    expect(recepcion.fechaRecepcion?.toISOString().slice(0, 10)).toBe('2026-12-15')
    expect(recepcion.pallets.map((pl) => [pl.numeroPallet, pl.lineas[0]!.cajas])).toEqual([['P-1', 60], ['P-2', 50]])
    expect(recepcion.adjuntos.map((a) => a.nombre)).toEqual(['guia.jpg', expect.stringMatching(/^Carga_asistida_SC-\d{4}-\d{4}\.xlsx$/)])
    const sesion = await prisma.sesionCarga.findFirstOrThrow({ where: { codigo: ref } })
    expect(sesion).toMatchObject({ estado: 'CARGADA', recepcionId: recepcion.id, origen: 'ASISTENTE' })

    // Feedback a DataNorm con los valores finales en códigos (en segundo plano).
    for (let i = 0; i < 50 && datanorm.feedbacks.length === 0; i++) await new Promise((res) => setTimeout(res, 20))
    expect(datanorm.feedbacks[0]).toMatchObject({
      id: 77,
      feedback: { cabecera: { productor: 'PROD-01', ordenCompra: f.oc.numero, planta: 'PLANTA-01', fechaRecepcion: '2026-12-15' } },
    })
    expect(datanorm.feedbacks[0]!.feedback.filas.map((x) => x.valores.CALIBRE)).toEqual(['XL', 'XL'])
  })

  it('resuelve el productor por el candidato único de DataNorm', async () => {
    const f = await fixtures()
    const u = await usuario(f.emp.id)
    const fila = filaLeida('P-CANDIDATO', alta(50))
    fila.PRODUCTOR = {
      valor: null,
      confianza: 'BAJA',
      fuente: 'IA',
      textoOriginal: '97765',
      candidatos: [{ codigo: '114802', descripcion: 'Fundo' }],
    }
    completar([fila])

    const ref = (await proponer(u.token, { fecha: '2026-12-15' })).json().refSistema as string
    const r = contrato(await estadoFinal(u.token, ref))

    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'TEXTO_LIBRE', clave: 'planta' } })
    expect(r.faltante?.clave).not.toBe('productor')
  })

  it('resuelve el productor por un CSG escrito en la respuesta', async () => {
    const f = await fixtures()
    const u = await usuario(f.emp.id)
    const fila = filaLeida('P-CSG-RESPUESTA', alta(50))
    fila.PRODUCTOR = { valor: '97765', confianza: 'ALTA', fuente: 'ARCHIVO' }
    completar([fila])

    const ref = (await proponer(u.token, { fecha: '2026-12-15' })).json().refSistema as string
    let r = contrato(await estadoFinal(u.token, ref))
    expect(r).toMatchObject({
      estado: 'FALTAN_DATOS',
      faltante: {
        tipo: 'TEXTO_LIBRE',
        clave: 'productor',
        pregunta: '¿De qué productor es esta recepción? (nombre, RUT o CSG)',
      },
    })

    r = contrato(await responder(u.token, ref, { clave: 'productor', tipo: 'VALOR', valor: '114802' }))
    expect(r).toMatchObject({ estado: 'FALTAN_DATOS', faltante: { tipo: 'TEXTO_LIBRE', clave: 'planta' } })
    expect(r.faltante?.clave).not.toBe('productor')
  })

  it('termina con un mensaje claro si DataNorm no pudo leer o el productor no tiene OC; descartar cierra', async () => {
    const f = await fixtures()
    const u = await usuario(f.emp.id)

    const a = (await proponer(u.token, {})).json().refSistema as string
    datanorm.extraccion = { id: 77, estado: 'ERROR', resultado: null, error: { code: 'ARCHIVO_ILEGIBLE', message: 'La imagen no se puede leer' } } as unknown as Extraccion
    expect(contrato(await estadoFinal(u.token, a))).toMatchObject({ estado: 'ERROR', error: { code: 'ARCHIVO_ILEGIBLE' } })

    completar([filaLeida('P-9', alta(10))])
    const b = (await proponer(u.token, { productor: 'Sin OC' })).json().refSistema as string
    expect(contrato(await estadoFinal(u.token, b))).toMatchObject({ estado: 'ERROR', error: { code: 'SIN_OC' } })

    const c = (await proponer(u.token, { productor: 'Mondasol', planta: 'PLANTA-01' })).json().refSistema as string
    expect(contrato(await estadoFinal(u.token, c)).estado).toBe('FALTAN_DATOS')
    const d = await llamar(u.token, 'POST', `/acciones/${ACCION}/descartar`, { json: { refSistema: c } })
    expect(d.statusCode).toBe(204)
    expect((await ejecutar(u.token, c)).statusCode).toBe(409)
  })

  async function iniciarConPendientes(pendientes: string[]) {
    const f = await fixtures()
    const u = await usuario(f.emp.id)
    const inicial = await proponer(u.token, { productor: 'Mondasol', planta: 'PLANTA-01', fecha: '2026-12-15' })
    expect(contratoOProcesando(inicial)).toMatchObject({ estado: 'PROCESANDO' })
    const ref = inicial.json().refSistema as string
    completar([filaLeida('P-ORIGINAL', alta(50))], {}, pendientes)
    return { f, u, ref, primera: contrato(await estadoFinal(u.token, ref)) }
  }

  it('pregunta la columna pendiente, la empareja y usa las filas releídas antes de continuar (caso 1)', async () => {
    const { u, ref, primera } = await iniciarConPendientes(['ARTICULO'])
    expect(primera).toMatchObject({
      estado: 'FALTAN_DATOS',
      faltante: {
        tipo: 'ELEGIR_OPCION', clave: 'columna.ARTICULO',
        opciones: [
          { valor: '__no_viene__', etiqueta: 'No viene en el archivo' },
          { valor: 'col-articulo', etiqueta: 'Código embalaje', detalle: 'ej.: ART, ART-2' },
          { valor: 'col-calibre', etiqueta: 'Tamaño', detalle: 'ej.: XL, L' },
        ],
      },
    })

    datanorm.extraccionEmparejada = extraccionCompleta([filaLeida('P-NUEVO-1', alta(50)), filaLeida('P-NUEVO-2', alta(50))])
    const siguiente = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: 'col-articulo' }))
    expect(datanorm.emparejamientos).toEqual([{ id: 77, columnas: [{ campo: 'ARTICULO', columna: 'col-articulo' }] }])
    expect(siguiente.faltante?.clave?.startsWith('columna.')).not.toBe(true)
    expect(JSON.stringify(siguiente)).toContain('P-NUEVO-1')
    expect(JSON.stringify(siguiente)).not.toContain('P-ORIGINAL')
  })

  it('envía null cuando se responde que la columna no viene en el archivo (caso 2)', async () => {
    const { u, ref } = await iniciarConPendientes(['ARTICULO'])
    datanorm.extraccionEmparejada = extraccionCompleta([filaLeida('P-1', alta(50)), filaLeida('P-2', alta(50))])
    const siguiente = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: '__no_viene__' }))
    expect(datanorm.emparejamientos).toEqual([{ id: 77, columnas: [{ campo: 'ARTICULO', columna: null }] }])
    expect(siguiente.faltante?.clave?.startsWith('columna.')).not.toBe(true)
  })

  it('mantiene el mismo faltante recuperable si DataNorm rechaza el emparejamiento con 422 (caso 3)', async () => {
    const { u, ref } = await iniciarConPendientes(['ARTICULO'])
    datanorm.errorEmparejarColumnas = new ErrorDataNorm(422, 'VALIDATION_ERROR', 'columna incompatible')
    const respuesta = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: 'col-articulo' }))
    expect(respuesta).toMatchObject({ estado: 'ERROR', error: { code: 'RESPUESTA_INVALIDA' }, faltante: { clave: 'columna.ARTICULO' } })
  })

  it('descarta la pendiente y continúa si DataNorm responde 409 (caso 4)', async () => {
    const { u, ref } = await iniciarConPendientes(['ARTICULO'])
    datanorm.errorEmparejarColumnas = new ErrorDataNorm(409, 'CONFLICT', 'feedback ya recibido')
    const siguiente = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: 'col-articulo' }))
    expect(datanorm.emparejamientos).toHaveLength(1)
    expect(siguiente.faltante?.clave?.startsWith('columna.')).not.toBe(true)
  })

  it('continúa con cabecera o filas cuando obtenerColumnas no está disponible (caso 5)', async () => {
    datanorm.errorObtenerColumnas = new Error('endpoint no disponible')
    const { primera } = await iniciarConPendientes(['ARTICULO'])
    expect(primera.faltante?.clave?.startsWith('columna.')).not.toBe(true)
    expect(datanorm.emparejamientos).toHaveLength(0)
  })

  it('pregunta varias columnas pendientes de a una y en orden (caso 6)', async () => {
    const { u, ref, primera } = await iniciarConPendientes(['ARTICULO', 'CALIBRE'])
    expect(primera.faltante?.clave).toBe('columna.ARTICULO')

    datanorm.extraccionEmparejada = extraccionCompleta([filaLeida('P-1', alta(50)), filaLeida('P-2', alta(50))], {}, ['CALIBRE'])
    const segunda = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: 'col-articulo' }))
    expect(segunda.faltante?.clave).toBe('columna.CALIBRE')

    datanorm.extraccionEmparejada = extraccionCompleta([filaLeida('P-1', alta(50)), filaLeida('P-2', alta(50))])
    const siguiente = contrato(await responder(u.token, ref, { clave: 'columna.CALIBRE', tipo: 'OPCION', valor: 'col-calibre' }))
    expect(datanorm.emparejamientos.map((x) => x.columnas[0])).toEqual([
      { campo: 'ARTICULO', columna: 'col-articulo' },
      { campo: 'CALIBRE', columna: 'col-calibre' },
    ])
    expect(siguiente.faltante?.clave?.startsWith('columna.')).not.toBe(true)
  })

  it('rechaza una respuesta fuera de las opciones sin llamar a emparejarColumnas (caso 7)', async () => {
    const { u, ref } = await iniciarConPendientes(['ARTICULO'])
    const respuesta = contrato(await responder(u.token, ref, { clave: 'columna.ARTICULO', tipo: 'OPCION', valor: 'col-inexistente' }))
    expect(respuesta).toMatchObject({ estado: 'ERROR', error: { code: 'RESPUESTA_INVALIDA' }, faltante: { clave: 'columna.ARTICULO' } })
    expect(datanorm.emparejamientos).toHaveLength(0)
  })

  it('ignora pendientes de cabecera y sigue con el flujo normal (caso 8)', async () => {
    const { primera } = await iniciarConPendientes(['productor'])
    expect(primera.faltante?.clave?.startsWith('columna.')).not.toBe(true)
    expect(datanorm.emparejamientos).toHaveLength(0)
  })
})
