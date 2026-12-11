import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ErrorDataNorm, type SesionRevision, type SolicitudReaperturaRevision, type SolicitudSesionRevision } from '@agtechlive/data-norm'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'
import { encrypt } from '../../src/lib/crypto.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import { setFabricaClienteDataNorm } from '../../src/modules/carga-asistida/cliente-datanorm.js'
import { generarExcelSistema, TEMPLATE_SISTEMA } from '../../src/modules/carga-asistida/excel-sistema.js'
import * as cargaAsistida from '../../src/modules/carga-asistida/carga-asistida.service.js'
import { cargaAsistidaQueue } from '../../src/modules/carga-asistida/carga-asistida.queue.js'
import { crearRecepcion as crearRecepcionSvc, subirAdjunto as subirAdjuntoSvc, opcionesPlanta as opcionesPlantaSvc, cargarExcelAsistido } from '../../src/modules/compras/recepciones/recepciones.service.js'
import { crearOrdenCompra as crearOcSvc, actualizarOrdenCompra as actualizarOcSvc, agregarLinea as agregarLineaSvc } from '../../src/modules/compras/ordenes-compra/ordenes-compra.service.js'
import * as entidadesSvc from '../../src/modules/config/entidades/entidades.service.js'
import * as plantasSvc from '../../src/modules/productores/plantas/plantas.service.js'
import { listarMaestro } from '../../src/modules/externo/maestros/maestros-externo.repository.js'

// Carga asistida con DataNorm — Etapa 1 web (Docs/carga-asistida/fas-integracion.md).
// DataNorm es SIEMPRE un cliente falso (fixtures): nunca la instancia real.

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de carga asistida requieren fas_test; recibido "${databaseName}"`)
}

const SECRETO = 'secreto-webhook-solo-para-tests'
const USUARIO = 'usuario-carga'

// ─── DataNorm falso ──────────────────────────────────────────────────────────
interface RevisionFalsa extends SesionRevision {
  solicitud: SolicitudSesionRevision
  reaperturas: (SolicitudReaperturaRevision | undefined)[]
}
const revisiones = new Map<string, RevisionFalsa>()
const tokensEntregados: string[] = []
// Fallas simuladas de DataNorm (CA-A-R2-004).
const fallas = { obtener: false, cancelar: false, maestros: false }
const HORA = 3600_000

const clienteFalso = {
  async crearSesionRevision(solicitud: SolicitudSesionRevision) {
    const id = randomUUID()
    const token = `tok-${randomUUID()}`
    tokensEntregados.push(token)
    // DataNorm 0.8.0: la revisión vale 7 días; el token de cada apertura, 2 h.
    revisiones.set(id, {
      id, perfil: solicitud.perfil, espacio: solicitud.espacio, referencia: solicitud.referencia ?? null,
      estado: 'ABIERTA', extraccionId: null, resultado: null, advertenciasAceptadas: [],
      creadoEn: new Date().toISOString(), venceEn: new Date(Date.now() + 7 * 24 * HORA).toISOString(),
      confirmadoEn: null, canceladoEn: null, solicitud, reaperturas: [],
    })
    return { id, url: `https://datanorm.test/revision/s/${id}`, token, venceEn: new Date(Date.now() + 2 * HORA).toISOString() }
  },
  async reabrirSesionRevision(id: string, solicitud?: SolicitudReaperturaRevision) {
    const r = revisiones.get(id)
    if (!r) throw new ErrorDataNorm(404, 'NO_ENCONTRADO', 'no existe')
    if (!['ABIERTA', 'PROCESANDO', 'EN_REVISION'].includes(r.estado)) {
      throw new ErrorDataNorm(409, 'SESION_NO_EDITABLE', 'La sesión ya no admite cambios')
    }
    if (fallas.maestros) throw new ErrorDataNorm(502, 'FUENTE_MAESTROS_NO_DISPONIBLE', 'Fuente de maestros no disponible')
    r.reaperturas.push(solicitud)
    const token = `tok-${randomUUID()}`
    tokensEntregados.push(token)
    return { id, url: `https://datanorm.test/revision/s/${id}`, token, venceEn: new Date(Date.now() + 2 * HORA).toISOString() }
  },
  async obtenerSesionRevision(id: string) {
    if (fallas.obtener) throw new Error('DataNorm no responde')
    const r = revisiones.get(id)
    if (!r) throw new Error('no existe')
    return r
  },
  async cancelarSesionRevision(id: string) {
    if (fallas.cancelar) throw new Error('DataNorm no responde')
    const r = revisiones.get(id)!
    r.estado = 'CANCELADA'
    return r
  },
  async listarFormatos() { return { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } },
  async cambiarEstadoFormato() { throw new Error('no usado') },
  async listarAlias() { return { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } },
  async cambiarEstadoAlias() { throw new Error('no usado') },
  async obtenerUso() { throw new Error('no usado') },
}

function confirmar(id: string, filas: Array<Record<string, string | number | boolean | null>>, advertenciasAceptadas: { mensaje: string }[] = []) {
  const r = revisiones.get(id)!
  r.estado = 'CONFIRMADA'
  r.extraccionId = 99
  r.resultado = { cabecera: {}, filas: filas.map((valores, i) => ({ origen: i, valores })) }
  r.advertenciasAceptadas = advertenciasAceptadas
}

function firmar(cuerpo: string) {
  return `sha256=${createHmac('sha256', SECRETO).update(cuerpo).digest('hex')}`
}

// ─── Datos ───────────────────────────────────────────────────────────────────
async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "sesiones_carga", "productor_plantas", "integracion_parametros", "integraciones",
      "pallet_lineas", "pallets", "recepcion_adjuntos_contenido", "recepcion_adjuntos", "recepciones",
      "orden_compra_linea", "orden_compra_cuota_pago", "ordenes_compra", "articulos", "monedas",
      "calibres", "categorias", "variedades", "grupos_variedad", "especies", "predios",
      "entidad_direcciones", "entidades", "etiquetas", "tipos_pallet", "paises", "temporadas",
      "orden_compra_linea_calibre", "oc_instructivos_embalaje", "instructivo_embalaje_calidades_permitidas", "instructivos_embalaje",
      "notas_calidad", "notas_condicion"
    RESTART IDENTITY CASCADE
  `)
  revisiones.clear()
  fallas.obtener = false
  fallas.cancelar = false
  fallas.maestros = false
}

async function empresa(codigo: string) {
  return (await prisma.empresa.findFirst({ where: { codigo } })) ?? prisma.empresa.create({ data: { codigo, razonSocial: codigo, creadoPor: 'test' } })
}

async function configurarIntegracion(empresaId: number) {
  const integracion = await prisma.integracion.create({
    data: { empresaId, codigo: 'EXTRACCION', descripcion: 'DataNorm', url: 'https://datanorm.test', creadoPor: 'test' },
  })
  await prisma.integracionParametro.createMany({
    data: [
      { integracionId: integracion.id, idExterno: 'API_KEY', valorExterno: encrypt('api-key-test'), sensible: true },
      { integracionId: integracion.id, idExterno: 'SECRETO_WEBHOOK', valorExterno: encrypt(SECRETO), sensible: true },
    ],
  })
}

async function fixtures() {
  const emp = await empresa('EMP-TEST-CA')
  const ctx = <T>(fn: () => Promise<T>) => empresaContext.run({ empresaId: emp.id }, fn)
  const pais = await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  const productor = await prisma.entidad.create({
    data: { empresaId: emp.id, codigo: 'PROD-01', descripcion: 'Productor Uno', razonSocial: 'Productor Uno SpA', paisId: pais.id, tipos: ['PRODUCTOR', 'PLANTA'], creadoPor: 'test' },
  })
  const otroProductor = await prisma.entidad.create({
    data: { empresaId: emp.id, codigo: 'PROD-02', descripcion: 'Productor Dos', razonSocial: 'Productor Dos SpA', paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  await prisma.predio.create({ data: { empresaId: emp.id, entidadId: productor.id, codigo: 'PRE-1', descripcion: 'Predio Uno', codigoCsg: '114802', nombreCsg: 'Fundo Uno', creadoPor: 'test' } })
  await prisma.predio.create({ data: { empresaId: emp.id, entidadId: otroProductor.id, codigo: 'PRE-2', descripcion: 'Predio Dos', codigoCsg: '555555', creadoPor: 'test' } })
  const planta = await prisma.entidad.create({
    data: { empresaId: emp.id, codigo: 'PLANTA-01', descripcion: 'Planta Uno', razonSocial: 'Planta Uno SpA', paisId: pais.id, tipos: ['PLANTA'], creadoPor: 'test' },
  })
  const direccion = await ctx(() => entidadesSvc.crearDireccion(planta.id, { codigo: 'D1', descripcion: 'Central', paisId: pais.id, direccion: 'Camino 1', esPorDefecto: false }, 'test'))
  const especie = await prisma.especie.create({ data: { empresaId: emp.id, codigo: 'UV', descripcion: 'Uva', creadoPor: 'test' } })
  const gv = await prisma.grupoVariedad.create({ data: { empresaId: emp.id, codigo: 'GV', descripcion: 'GV', especieId: especie.id, creadoPor: 'test' } })
  const variedad = await prisma.variedad.create({ data: { empresaId: emp.id, codigo: 'RG', descripcion: 'Red Globe', especieId: especie.id, grupoVariedadId: gv.id, creadoPor: 'test' } })
  const categoria = await prisma.categoria.create({ data: { empresaId: emp.id, codigo: 'CAT1', descripcion: 'Categoría 1', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibre = await prisma.calibre.create({ data: { empresaId: emp.id, codigo: 'XL', descripcion: 'XL', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const tipoPallet = await prisma.tipoPallet.create({ data: { empresaId: emp.id, codigo: 'TP', descripcion: 'TP', creadoPor: 'test' } })
  // Sin id fijo: otras suites comparten la base y crean sus propias unidades.
  // (Otras suites insertan id 1 explícito sin mover la secuencia: se sincroniza.)
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('unidades_medida', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM unidades_medida), 1))`)
  const unidad = (await prisma.unidadMedida.findFirst({ where: { empresaId: emp.id, codigo: 'CAJA-CA' } }))
    ?? (await prisma.unidadMedida.create({ data: { empresaId: emp.id, codigo: 'CAJA-CA', descripcion: 'Caja', creadoPor: 'test' } }))
  const etiqueta = await prisma.etiqueta.create({ data: { empresaId: emp.id, codigo: 'ETQ', descripcion: 'Etiqueta', creadoPor: 'test' } })
  const articulo = await prisma.articulo.create({
    data: { empresaId: emp.id, tipo: 'EMBALAJE', codigo: 'ART', descripcion: 'Caja', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiqueta.id },
  })
  const packing = await prisma.entidad.create({
    data: { empresaId: emp.id, codigo: 'PACK', descripcion: 'Packing', razonSocial: 'Packing SpA', paisId: pais.id, tipos: ['PACKING'], csp: '9876', creadoPor: 'test' },
  })
  await prisma.temporada.create({
    data: { empresaId: emp.id, codigo: 'T26', descripcion: 'T26', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), predeterminada: true, creadoPor: 'test' },
  })
  const moneda = await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } })
  const oc = await ctx(() => crearOcSvc({ entidadProductorId: productor.id, monedaId: moneda.id }, 'test'))
  await ctx(() => agregarLineaSvc(oc.id, {
    especieId: especie.id, variedadId: variedad.id, categoriaId: categoria.id, articuloId: articulo.id,
    calibreIds: [calibre.id], tipoPalletId: tipoPallet.id, cantidadPallets: 1, cajasPorPallet: 100, cajas: 100, precioUsdCaja: 8,
  }))
  await ctx(() => actualizarOcSvc(oc.id, { estado: 'EMITIDA' }, 'test'))
  const recepcion = await ctx(() => crearRecepcionSvc({ ordenCompraId: oc.id, plantaId: planta.id, direccionPlantaId: direccion.id }, USUARIO))
  return { emp, ctx, pais, productor, otroProductor, planta, direccion, especie, articulo, packing, etiqueta, oc, recepcion }
}

function fila(cajas = 100, calibre = 'XL'): Record<string, string | number | boolean | null> {
  return {
    NUMERO_PALLET: 'P-1', ESPECIE: 'UV', VARIEDAD: 'RG', CATEGORIA: 'CAT1', ARTICULO: 'ART', CALIBRE: calibre,
    CAJAS: cajas, PRODUCTOR: '114802', FECHA_EMBALAJE: '2026-12-01', ETIQUETA: 'ETQ', PACKING: 'PACK',
    NOTA_CALIDAD: null, NOTA_CONDICION: null, COMPLETO: null,
  }
}

let app: FastifyInstance

describe('Carga asistida con DataNorm (fas-integracion.md) contra PostgreSQL', () => {
  beforeAll(async () => {
    setFabricaClienteDataNorm(() => clienteFalso)
    app = await buildApp({ logger: false })
    await app.ready()
  })
  beforeEach(limpiarDatos)
  afterAll(async () => {
    setFabricaClienteDataNorm(null)
    await cargaAsistidaQueue.obliterate({ force: true }).catch(() => undefined)
    await cargaAsistidaQueue.close()
    await limpiarDatos()
    await app.close()
    await prisma.$disconnect()
  })

  it('sin integración EXTRACCION activa la carga asistida no está disponible', async () => {
    const f = await fixtures()
    expect(await f.ctx(() => cargaAsistida.disponible())).toEqual({ disponible: false })
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toThrow(/no está habilitada/)
  })

  it('crea la sesión de revisión con espacio, referencia y solo los predios del productor de la OC; no guarda el token', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const revision = revisiones.get(abierta.sesion.sesionRevisionId!)!
    expect(revision.solicitud.espacio).toBe(`fas-empresa-${f.emp.id}`)
    expect(revision.solicitud.perfil).toBe('fas-recepcion')
    expect(revision.solicitud.referencia).toBe(abierta.sesion.codigo)
    const predios = revision.solicitud.valoresValidos!.find((v) => v.campo === 'PRODUCTOR')!
    expect(predios.valores.map((v) => v.codigo)).toEqual(['114802'])
    // CA-A-R1-001: la OC fija una sola especie → va en el ámbito del contexto.
    expect(revision.solicitud.contexto).toEqual({ ambito: { ESPECIE: 'UV' }, usuarioRef: USUARIO })
    const calibres = revision.solicitud.valoresValidos!.find((v) => v.campo === 'CALIBRE')!
    expect(calibres.ambito).toEqual({ ESPECIE: 'UV' })
    const fila = await prisma.$queryRawUnsafe<unknown[]>(`SELECT row_to_json(s)::text AS t FROM sesiones_carga s`)
    expect(JSON.stringify(fila)).not.toContain(abierta.token)
  })

  it('mientras hay una carga asistida en revisión, la carga manual espera', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('x').addRow(['a'])
    const datos = Buffer.from(await wb.xlsx.writeBuffer())
    await expect(
      f.ctx(() => subirAdjuntoSvc(f.recepcion.id, { nombre: 'x.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', datos }, USUARIO)),
    ).rejects.toThrow(/carga asistida en curso/)
  })

  it('webhook de validación: rechaza firma inválida y responde errores por celda', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const cuerpo = JSON.stringify({
      tipo: 'VALIDACION_REVISION', id: abierta.sesion.sesionRevisionId, perfil: 'fas-recepcion',
      espacio: `fas-empresa-${f.emp.id}`, referencia: abierta.sesion.codigo, cabecera: {},
      filas: [{ origen: 0, valores: fila(100, 'ZZ') }],
    })
    const mala = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/validacion', payload: cuerpo, headers: { 'content-type': 'application/json', 'x-firma': 'sha256=00' } })
    expect(mala.statusCode).toBe(401)

    const buena = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/validacion', payload: cuerpo, headers: { 'content-type': 'application/json', 'x-firma': firmar(cuerpo) } })
    expect(buena.statusCode).toBe(200)
    const r = buena.json() as { errores: { fila?: number; campo?: string }[] }
    expect(r.errores.some((e) => e.fila === 0 && e.campo === 'CALIBRE')).toBe(true)

    // D12: el CSG de un productor que no es el de la OC no identifica un predio válido.
    const ajeno = cuerpo.replace('"114802"', '"555555"').replace('"ZZ"', '"XL"')
    const resAjeno = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/validacion', payload: ajeno, headers: { 'content-type': 'application/json', 'x-firma': firmar(ajeno) } })
    expect((resAjeno.json() as { errores: { fila?: number; campo?: string }[] }).errores).toEqual([
      expect.objectContaining({ fila: 0, campo: 'PRODUCTOR' }),
    ])

    const otroEspacio = cuerpo.replace(`fas-empresa-${f.emp.id}`, 'fas-empresa-999')
    const ajena = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/validacion', payload: otroEspacio, headers: { 'content-type': 'application/json', 'x-firma': firmar(otroEspacio) } })
    expect(ajena.statusCode).toBe(401)
  })

  it('validación en seco no inserta pallets ni cambia el estado de la Recepción', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const cuerpo = JSON.stringify({
      tipo: 'VALIDACION_REVISION', id: abierta.sesion.sesionRevisionId, perfil: 'fas-recepcion',
      espacio: `fas-empresa-${f.emp.id}`, referencia: abierta.sesion.codigo, cabecera: {},
      filas: [{ origen: 0, valores: fila(80) }],
    })
    const res = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/validacion', payload: cuerpo, headers: { 'content-type': 'application/json', 'x-firma': firmar(cuerpo) } })
    const r = res.json() as { errores: unknown[]; advertencias: unknown[] }
    expect(r.errores).toEqual([])
    expect(r.advertencias.length).toBeGreaterThan(0) // 80 cajas vs 100 de la OC
    expect(await prisma.pallet.count()).toBe(0)
    expect((await prisma.recepcion.findUniqueOrThrow({ where: { id: f.recepcion.id } })).estado).toBe('CARGADA')
  })

  it('confirmada en DataNorm: carga las líneas con el motor una sola vez (webhook repetido / respaldo)', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    confirmar(abierta.sesion.sesionRevisionId!, [fila(100)])

    const cuerpo = JSON.stringify({ tipo: 'SESION_REVISION', id: abierta.sesion.sesionRevisionId, estado: 'CONFIRMADA' })
    const res = await app.inject({ method: 'POST', url: '/api/carga-asistida/webhooks/resultado', payload: cuerpo, headers: { 'content-type': 'application/json', 'x-firma': firmar(cuerpo) } })
    expect(res.statusCode).toBe(200)

    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('CARGADA')
    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('SIN_CAMBIO')
    const recepcion = await prisma.recepcion.findUniqueOrThrow({ where: { id: f.recepcion.id }, include: { pallets: { include: { lineas: true } }, adjuntos: true } })
    expect(recepcion.estado).toBe('VALIDADA')
    expect(recepcion.pallets).toHaveLength(1)
    expect(recepcion.pallets[0].lineas[0].predioId).not.toBeNull()
    expect(recepcion.adjuntos.map((a) => a.nombre)).toEqual([`Carga_asistida_${abierta.sesion.codigo}.xlsx`])
    expect(recepcion.advertenciasAceptadas).toBe(false)
  })

  it('DataNorm 0.9.0 desglose: varias filas del mismo pallet con distinto calibre se cargan como un pallet con varias líneas', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    // La línea de la OC admite XL, L y M.
    const linea = await prisma.ordenCompraLinea.findFirstOrThrow({ where: { ordenCompraId: f.oc.id } })
    for (const [codigo, orden] of [['L', 2], ['M', 3]] as const) {
      const cal = await prisma.calibre.create({ data: { empresaId: f.emp.id, codigo, descripcion: codigo, especieId: f.especie.id, orden, control: [], creadoPor: 'test' } })
      await prisma.ordenCompraLineaCalibre.create({ data: { ordenCompraLineaId: linea.id, calibreId: cal.id } })
    }
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    // Celda "XL(60),L(30),M(10)" desglosada por DataNorm: una fila por parte, mismo pallet.
    confirmar(abierta.sesion.sesionRevisionId!, [fila(60, 'XL'), fila(30, 'L'), fila(10, 'M')])

    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('CARGADA')
    const recepcion = await prisma.recepcion.findUniqueOrThrow({ where: { id: f.recepcion.id }, include: { pallets: { include: { lineas: { include: { calibre: true } } } } } })
    expect(recepcion.pallets).toHaveLength(1)
    expect(recepcion.pallets[0].lineas.map((l) => [l.calibre.codigo, l.cajas]).sort()).toEqual([['L', 30], ['M', 10], ['XL', 60]])
  })

  it('CA-A-R1-002: un reintento reutiliza el adjunto de la sesión en vez de crear otro', async () => {
    const f = await fixtures()
    const nombre = 'Carga_asistida_SC-2026-0001.xlsx'
    const mala = await generarExcelSistema([{ origen: 0, valores: fila(100, 'ZZ') }])
    await expect(
      f.ctx(() => cargarExcelAsistido(f.recepcion.id, { nombre, datos: mala }, TEMPLATE_SISTEMA, { aceptarAdvertencias: false, userId: USUARIO })),
    ).rejects.toThrow()
    const buena = await generarExcelSistema([{ origen: 0, valores: fila(100) }])
    await f.ctx(() => cargarExcelAsistido(f.recepcion.id, { nombre, datos: buena }, TEMPLATE_SISTEMA, { aceptarAdvertencias: false, userId: USUARIO }))
    expect(await prisma.recepcionAdjunto.count({ where: { recepcionId: f.recepcion.id, nombre, eliminadoEn: null } })).toBe(1)
    expect((await prisma.recepcion.findUniqueOrThrow({ where: { id: f.recepcion.id } })).estado).toBe('VALIDADA')
  })

  it('una advertencia que no se aceptó en la revisión deja la sesión en ERROR sin pallets', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    confirmar(abierta.sesion.sesionRevisionId!, [fila(80)], [])
    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('ERROR')
    expect(await prisma.pallet.count()).toBe(0)
  })

  it('cancelada en DataNorm: la sesión queda DESCARTADA y la Recepción admite otra carga', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const sesion = await f.ctx(() => cargaAsistida.descartarSesion(abierta.sesion.id, USUARIO))
    expect(sesion.estado).toBe('DESCARTADA')
    const otra = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    expect(otra.sesion.id).not.toBe(abierta.sesion.id)
  })

  it('Guardar y continuar (DataNorm 0.8.0): reabre la MISMA revisión con token nuevo y las listas al día; vence a los 7 días', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const primera = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const revisionId = primera.sesion.sesionRevisionId!
    // Se guarda el vencimiento de la revisión (7 días), no el del token (2 h).
    expect(new Date(primera.sesion.revisionVenceEn!).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * HORA)

    const continuada = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    expect(continuada.sesion.id).toBe(primera.sesion.id)
    expect(continuada.sesion.sesionRevisionId).toBe(revisionId)
    expect(continuada.sesion.estado).toBe('EN_REVISION')
    expect(continuada.token).not.toBe(primera.token)
    expect(revisiones.size).toBe(1)
    expect(revisiones.get(revisionId)!.estado).toBe('ABIERTA')
    const reapertura = revisiones.get(revisionId)!.reaperturas[0]!
    expect(reapertura.contexto).toEqual({ ambito: { ESPECIE: 'UV' }, usuarioRef: USUARIO })
    expect(reapertura.valoresValidos!.find((v) => v.campo === 'PRODUCTOR')!.valores.map((v) => v.codigo)).toEqual(['114802'])
    const filaBd = await prisma.$queryRawUnsafe<unknown[]>(`SELECT row_to_json(s)::text AS t FROM sesiones_carga s`)
    expect(JSON.stringify(filaBd)).not.toContain(continuada.token)
  })

  it('Notas de Calidad/Condición: solo las que permite la OC (Instructivo de respaldo), al crear y al reabrir; sin pares, el maestro', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const nc = (codigo: string, bloqueado = false) => prisma.notaCalidad.create({ data: { empresaId: f.emp.id, codigo, descripcion: `Calidad ${codigo}`, bloqueado, creadoPor: 'test' } })
    const nd = (codigo: string) => prisma.notaCondicion.create({ data: { empresaId: f.emp.id, codigo, descripcion: `Condición ${codigo}`, creadoPor: 'test' } })
    const [a, b, c, x] = [await nc('A'), await nc('B'), await nc('C'), await nc('X', true)]
    const [uno, dos] = [await nd('1'), await nd('2')]
    await nd('3')
    const codigos = (valores: SolicitudSesionRevision['valoresValidos'], campo: string) =>
      valores!.find((v) => v.campo === campo)!.valores.map((v) => v.codigo)

    // Sin documento de respaldo con pares: maestro completo (vigente).
    const sinPares = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const vv0 = revisiones.get(sinPares.sesion.sesionRevisionId!)!.solicitud.valoresValidos
    expect(codigos(vv0, 'NOTA_CALIDAD')).toEqual(['A', 'B', 'C'])
    expect(codigos(vv0, 'NOTA_CONDICION')).toEqual(['1', '2', '3'])

    // La OC se respalda con un Instructivo que permite (A,1) y (B,1); X está bloqueada.
    const temporada = await prisma.temporada.findFirstOrThrow({ where: { empresaId: f.emp.id } })
    const instructivo = await prisma.instructivoEmbalaje.create({
      data: {
        empresaId: f.emp.id, numero: 1, temporadaId: temporada.id, entidadProductorId: f.productor.id, fechaInicioPrograma: new Date('2026-12-01'), creadoPor: 'test',
        calidadesPermitidas: { create: [{ notaCalidadId: a.id, notaCondicionId: uno.id }, { notaCalidadId: b.id, notaCondicionId: uno.id }, { notaCalidadId: x.id, notaCondicionId: uno.id }] },
      },
    })
    await prisma.ordenCompraInstructivoEmbalaje.create({ data: { empresaId: f.emp.id, ordenCompraId: f.oc.id, instructivoId: instructivo.id, creadoPor: 'test' } })

    const reabierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const vv1 = revisiones.get(reabierta.sesion.sesionRevisionId!)!.reaperturas.at(-1)!.valoresValidos
    expect(codigos(vv1, 'NOTA_CALIDAD')).toEqual(['A', 'B'])
    expect(codigos(vv1, 'NOTA_CONDICION')).toEqual(['1'])

    // Se agrega un par al Instructivo: al continuar la revisión van las listas al día.
    await prisma.instructivoEmbalajeCalidadPermitida.create({ data: { instructivoId: instructivo.id, notaCalidadId: c.id, notaCondicionId: dos.id } })
    const otra = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const vv2 = revisiones.get(otra.sesion.sesionRevisionId!)!.reaperturas.at(-1)!.valoresValidos
    expect(codigos(vv2, 'NOTA_CALIDAD')).toEqual(['A', 'B', 'C'])
    expect(codigos(vv2, 'NOTA_CONDICION')).toEqual(['1', '2'])
  })

  it('D7: solo el creador continúa la revisión guardada', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, 'otro-usuario'))).rejects.toMatchObject({ statusCode: 403 })
    expect([...revisiones.values()][0].reaperturas).toHaveLength(0)
  })

  it('reabrir una revisión vencida o cancelada: 409 REVISION_NO_EDITABLE, la sesión queda DESCARTADA y se puede cargar de nuevo', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const primera = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    revisiones.get(primera.sesion.sesionRevisionId!)!.estado = 'VENCIDA'
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toMatchObject({ statusCode: 409, code: 'REVISION_NO_EDITABLE' })
    expect((await prisma.sesionCarga.findUniqueOrThrow({ where: { id: primera.sesion.id } })).estado).toBe('DESCARTADA')

    const nueva = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    expect(nueva.sesion.id).not.toBe(primera.sesion.id)
    expect(nueva.sesion.sesionRevisionId).not.toBe(primera.sesion.sesionRevisionId)
  })

  it('reabrir una revisión ya confirmada: 409 y no la descarta', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const primera = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    confirmar(primera.sesion.sesionRevisionId!, [fila(100)])
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/ya fue confirmada/) })
    expect((await prisma.sesionCarga.findUniqueOrThrow({ where: { id: primera.sesion.id } })).estado).toBe('EN_REVISION')
  })

  it('reabrir sin fuente de maestros (502) o sin red: la revisión guardada se conserva para reintentar', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const primera = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const revisionId = primera.sesion.sesionRevisionId!

    fallas.maestros = true
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toMatchObject({ statusCode: 502, message: expect.stringMatching(/maestros/) })
    const sesion = await prisma.sesionCarga.findUniqueOrThrow({ where: { id: primera.sesion.id } })
    expect(sesion.estado).toBe('EN_REVISION')
    expect(sesion.sesionRevisionId).toBe(revisionId)

    fallas.maestros = false
    const continuada = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    expect(continuada.sesion.sesionRevisionId).toBe(revisionId)
    expect(revisiones.get(revisionId)!.estado).toBe('ABIERTA')
  })

  it('respaldo: una revisión guardada no se descarta al vencer el token (2 h), sino al vencer la revisión (7 días)', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const abierta = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    // Simula una fila guardada con el vencimiento del token ya pasado.
    await prisma.sesionCarga.update({ where: { id: abierta.sesion.id }, data: { revisionVenceEn: new Date(Date.now() - 3 * HORA) } })
    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('SIN_CAMBIO')
    const sesion = await prisma.sesionCarga.findUniqueOrThrow({ where: { id: abierta.sesion.id } })
    expect(sesion.estado).toBe('EN_REVISION')
    expect(sesion.revisionVenceEn!.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * HORA)

    revisiones.get(abierta.sesion.sesionRevisionId!)!.venceEn = new Date(Date.now() - 2 * 60_000).toISOString()
    expect(await f.ctx(() => cargaAsistida.procesarSesion(abierta.sesion.id, false))).toBe('DESCARTADA')
  })

  it('D11: la primera dirección queda por defecto, no se desmarca sin otra y al anularla pasa a la más antigua', async () => {
    const f = await fixtures()
    expect(f.direccion.esPorDefecto).toBe(true)
    const segunda = await f.ctx(() => entidadesSvc.crearDireccion(f.planta.id, { codigo: 'D2', descripcion: 'Norte', paisId: f.pais.id, direccion: 'Camino 2', esPorDefecto: true }, 'test'))
    expect(segunda.esPorDefecto).toBe(true)
    await expect(f.ctx(() => entidadesSvc.actualizarDireccion(f.planta.id, segunda.id, { esPorDefecto: false }, 'test'))).rejects.toThrow(/dirección por defecto/)
    await f.ctx(() => entidadesSvc.eliminarDireccion(f.planta.id, segunda.id, 'test'))
    const primera = await prisma.entidadDireccion.findUniqueOrThrow({ where: { id: f.direccion.id } })
    expect(primera.esPorDefecto).toBe(true)
  })

  it('D14: plantas habituales (idempotente) y planta sugerida cuando el productor también es planta', async () => {
    const f = await fixtures()
    await f.ctx(() => plantasSvc.agregarPlanta(f.productor.id, { plantaId: f.planta.id }, 'test'))
    await f.ctx(() => plantasSvc.agregarPlanta(f.productor.id, { plantaId: f.planta.id }, 'test'))
    expect(await prisma.productorPlanta.count({ where: { eliminadoEn: null } })).toBe(1)
    const opciones = await f.ctx(() => opcionesPlantaSvc(f.oc.id, undefined))
    expect(opciones.sugeridaId).toBe(f.productor.id)
    expect(opciones.asociadaIds.sort()).toEqual([f.productor.id, f.planta.id].sort())
    await f.ctx(() => plantasSvc.reemplazarPlantas(f.productor.id, { plantaIds: [] }, 'test'))
    expect(await prisma.productorPlanta.count({ where: { eliminadoEn: null } })).toBe(0)
  })

  it('API externa: maestros productores (con CSG) y packings (con CSP)', async () => {
    const f = await fixtures()
    const productores = await f.ctx(() => listarMaestro('productores', { page: 1, limit: 100 }))
    expect(productores.data.find((p) => p.codigo === 'PROD-01')).toMatchObject({ csgs: ['114802'] })
    const packings = await f.ctx(() => listarMaestro('packings', { page: 1, limit: 100 }))
    expect(packings.data).toEqual([expect.objectContaining({ codigo: 'PACK', csp: '9876' })])
  })
})
