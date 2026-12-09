import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SesionRevision, SolicitudSesionRevision } from '@agtechlive/data-norm'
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
}
const revisiones = new Map<string, RevisionFalsa>()
const tokensEntregados: string[] = []
// Fallas simuladas de DataNorm (CA-A-R2-004).
const fallas = { obtener: false, cancelar: false }

const clienteFalso = {
  async crearSesionRevision(solicitud: SolicitudSesionRevision) {
    const id = randomUUID()
    const token = `tok-${randomUUID()}`
    tokensEntregados.push(token)
    const venceEn = new Date(Date.now() + 2 * 3600_000).toISOString()
    revisiones.set(id, {
      id, perfil: solicitud.perfil, espacio: solicitud.espacio, referencia: solicitud.referencia ?? null,
      estado: 'ABIERTA', extraccionId: null, resultado: null, advertenciasAceptadas: [],
      creadoEn: new Date().toISOString(), venceEn, confirmadoEn: null, canceladoEn: null, solicitud,
    })
    return { id, url: `https://datanorm.test/revision/s/${id}`, token, venceEn }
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
      "entidad_direcciones", "entidades", "etiquetas", "tipos_pallet", "paises", "temporadas"
    RESTART IDENTITY CASCADE
  `)
  revisiones.clear()
  fallas.obtener = false
  fallas.cancelar = false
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

  it('CA-A-R2-004: retomar no abre otra revisión si la anterior no se pudo consultar o cancelar', async () => {
    const f = await fixtures()
    await configurarIntegracion(f.emp.id)
    const primera = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    const revisionAnterior = primera.sesion.sesionRevisionId!

    fallas.obtener = true
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toMatchObject({ statusCode: 502 })
    expect(revisiones.size).toBe(1)
    expect((await prisma.sesionCarga.findUniqueOrThrow({ where: { id: primera.sesion.id } })).sesionRevisionId).toBe(revisionAnterior)

    fallas.obtener = false
    fallas.cancelar = true
    await expect(f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))).rejects.toMatchObject({ statusCode: 502 })
    expect(revisiones.size).toBe(1)
    expect(revisiones.get(revisionAnterior)!.estado).toBe('ABIERTA')

    fallas.cancelar = false
    const retomada = await f.ctx(() => cargaAsistida.crearORetomarSesion(f.recepcion.id, USUARIO))
    expect(retomada.sesion.id).toBe(primera.sesion.id)
    expect(revisiones.get(revisionAnterior)!.estado).toBe('CANCELADA')
    expect(retomada.sesion.sesionRevisionId).not.toBe(revisionAnterior)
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
