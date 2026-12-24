import { Prisma } from '@prisma/client'
import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { precioNVParaLineaPallet } from '../embarques/embarques.comparacion.js'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { siguienteCodigo } from '../../config/prefijos-codigo/prefijos-codigo.service.js'
import { resolverFleteSeguro } from './clausula-flete-seguro.js'
import { faltantesDescripcionExtranjera } from './descripcion-idioma.js'
import * as repo from './proforma.repository.js'
import { descripcionComercialArticulo } from '../../../shared/articulo-descripcion.js'
import { variedadIdsDeLinea } from '../../../shared/variedades-linea-cierre.js'
import type { DimensionProforma, ProformaEmitirInput, ProformaLineaInput, ProformasListFilters } from './proforma.types.js'

// Orden de armado de la descripción (decisión de negocio, Christian
// 2026-09-24): Especie siempre presente; el resto solo si el usuario lo
// eligió al pedir la sugerencia. Ej. "Uva de mesa" (solo Especie) o
// "Uva de mesa - Thompson - Categoría 1" (Especie+Variedad+Categoría).
interface GrupoAcumulado {
  especieId: number
  especieDesc: string
  variedadId: number | null
  variedadDesc: string | null
  articuloId: number | null
  articuloDesc: string | null
  calibreId: number | null
  calibreDesc: string | null
  categoriaId: number | null
  categoriaDesc: string | null
  etiquetaId: number | null
  etiquetaDesc: string | null
  cantidadCajas: number
  montoLinea: number
}

// Clave de agrupación — la MISMA función se usa para construir las líneas
// sugeridas (a partir de PalletLinea real) y para revalidar las líneas que
// manda el cliente al emitir (FAS-PROF-EXP-001, QA ronda 1): nunca se
// confía en los IDs/cajas que llegan en el body, solo se usan para
// encontrar a qué grupo canónico corresponden.
interface IdsAgrupables {
  especieId: number
  variedadId?: number | null
  articuloId?: number | null
  calibreId?: number | null
  categoriaId?: number | null
  etiquetaId?: number | null
}

function claveGrupo(ids: IdsAgrupables, dimensiones: DimensionProforma[]): string {
  const usa = (d: DimensionProforma) => dimensiones.includes(d)
  return [
    ids.especieId,
    usa('VARIEDAD') ? ids.variedadId : '-',
    usa('ARTICULO') ? ids.articuloId : '-',
    usa('CALIBRE') ? ids.calibreId : '-',
    usa('CATEGORIA') ? ids.categoriaId : '-',
    usa('MARCA') ? (ids.etiquetaId ?? 'sin-marca') : '-',
  ].join('|')
}

// FAS-PROF-EXP-005 (QA ronda 1): la UI solo ofrece Embarques despachados en
// el selector, pero eso no es una validación real — sin este chequeo en el
// backend, se podía pedir/emitir una Proforma para un Embarque que nunca
// zarpó (o cuyo despacho fue anulado) llamando al endpoint directo.
function requireEmbarqueDespachado(embarque: { despachadoEn: Date | null; despachoAnuladoEn: Date | null }) {
  const despachado = !!embarque.despachadoEn && !embarque.despachoAnuladoEn
  if (!despachado) {
    throw new ValidationError('Este Embarque debe estar despachado antes de emitir su Proforma')
  }
}

// Sugerencia de líneas agrupadas (cobranza.md §7, 2026-09-24): agrupa las
// líneas de los pallets reservados al Embarque por Especie + las dimensiones
// elegidas, sumando cajas y cruzando cada línea contra el precio de la línea
// de Nota de Venta que calce (mismo criterio que palletCalzaConDetalleNV) —
// una línea de pallet sin línea de NV que calce aporta $0 (no bloquea, el
// monto queda editable). Es solo una sugerencia: no persiste nada.
export async function sugerirLineas(embarqueId: number, dimensiones: DimensionProforma[]) {
  const embarque = await repo.getEmbarqueParaProforma(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  requireEmbarqueDespachado(embarque)

  const [pallets, notaVenta] = await Promise.all([
    repo.getPalletsReservadosConDetalle(embarqueId),
    repo.getNotaVentaParaPrecios(embarque.notaVentaId),
  ])
  const detalleNV = (notaVenta?.detalles ?? []).map(({ variedades, variedadesTodas, ...d }) => ({
    ...d,
    variedadIds: variedadIdsDeLinea({ variedades, variedadesTodas }),
    precio: Number(d.precio),
    calidadHastaOrden: d.notaCalidadHasta?.orden ?? null,
    condicionHastaOrden: d.notaCondicionHasta?.orden ?? null,
  }))

  // Reglas por empresa (2026-12-20): mismo calce que la selección de pallets.
  const reglas = await obtenerReglasCalce()
  const grupos = new Map<string, GrupoAcumulado>()
  for (const pallet of pallets) {
    const notas = { calidadOrden: pallet.notaCalidad?.orden ?? null, condicionOrden: pallet.notaCondicion?.orden ?? null }
    for (const l of pallet.lineas) {
      const precio =
        precioNVParaLineaPallet(
          {
            especieId: l.especieId,
            variedadId: l.variedadId,
            categoriaId: l.categoriaId,
            articuloId: l.articuloId,
            calibreId: l.calibreId,
          },
          detalleNV,
          notas,
          reglas,
        ) ?? 0

      const key = claveGrupo(l, dimensiones)
      let g = grupos.get(key)
      if (!g) {
        g = {
          especieId: l.especieId,
          especieDesc: l.especie.descripcion,
          variedadId: dimensiones.includes('VARIEDAD') ? l.variedadId : null,
          variedadDesc: dimensiones.includes('VARIEDAD') ? l.variedad.descripcion : null,
          articuloId: dimensiones.includes('ARTICULO') ? l.articuloId : null,
          articuloDesc: dimensiones.includes('ARTICULO') ? descripcionComercialArticulo(l.articulo) : null,
          calibreId: dimensiones.includes('CALIBRE') ? l.calibreId : null,
          calibreDesc: dimensiones.includes('CALIBRE') ? l.calibre.descripcion : null,
          categoriaId: dimensiones.includes('CATEGORIA') ? l.categoriaId : null,
          categoriaDesc: dimensiones.includes('CATEGORIA') ? l.categoria.descripcion : null,
          etiquetaId: dimensiones.includes('MARCA') ? (l.etiquetaId ?? null) : null,
          etiquetaDesc: dimensiones.includes('MARCA') ? (l.etiqueta?.descripcion ?? null) : null,
          cantidadCajas: 0,
          montoLinea: 0,
        }
        grupos.set(key, g)
      }
      g.cantidadCajas += l.cajas
      g.montoLinea += l.cajas * precio
    }
  }

  return [...grupos.values()].map((g) => ({
    descripcion: [g.especieDesc, g.variedadDesc, g.articuloDesc, g.calibreDesc, g.categoriaDesc, g.etiquetaDesc]
      .filter(Boolean)
      .join(' - '),
    especieId: g.especieId,
    variedadId: g.variedadId,
    articuloId: g.articuloId,
    calibreId: g.calibreId,
    categoriaId: g.categoriaId,
    etiquetaId: g.etiquetaId,
    cantidadCajas: g.cantidadCajas,
    montoLinea: Math.round(g.montoLinea * 100) / 100,
    precioUnitario: g.cantidadCajas > 0 ? Math.round((g.montoLinea / g.cantidadCajas) * 10000) / 10000 : 0,
  }))
}

// Cláusula de venta (Incoterm) del Embarque + sus flags de Flete/Seguro y el id
// de la Nota de Venta (para el link al Cierre Comercial). La usa el formulario
// de emisión de Proforma.
export async function obtenerContextoEmbarque(embarqueId: number) {
  const embarque = await repo.getEmbarqueParaProforma(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  const c = embarque.clausulaVenta
  return {
    notaVentaId: embarque.notaVentaId,
    // N° de Instructivo del Embarque — para "Incluir LOTE" en Observaciones.
    numeroInstructivo: embarque.numeroInstructivo ?? null,
    clausula: c ? { descripcion: c.descripcion, requiereFlete: c.requiereFlete, requiereSeguro: c.requiereSeguro } : null,
  }
}

// Mantenedores sin descripción extranjera referenciados por estas líneas — para
// que el frontend advierta/bloquee el idioma inglés (mismo criterio que la
// barrera server-side en emitirProforma).
export async function faltantesExtranjeraDeLineas(
  lineas: {
    especieId: number
    variedadId: number | null
    articuloId: number | null
    calibreId: number | null
    categoriaId: number | null
    etiquetaId: number | null
  }[],
) {
  if (lineas.length === 0) return []
  const conMantenedores = await repo.getDescripcionesMantenedores(lineas)
  return faltantesDescripcionExtranjera(conMantenedores)
}

// FAS-PROF-EXP-001 (QA rondas 1-2, ALTA): re-deriva cada línea contra el
// grupo canónico recién recalculado — nunca confía en `cantidadCajas` ni en
// los IDs de especie/variedad/artículo/calibre/categoría/marca que manda el
// cliente (podrían no corresponder a los pallets reales del Embarque, o
// referenciar mantenedores de otra empresa). Solo `descripcion` (si vino) y
// `precioUnitario` son realmente editables; `montoLinea` = precioUnitario ×
// cantidadCajas (cajas canónicas) se deriva acá y se redondea a 2 decimales.
// Ronda 2: no basta con validar cada línea aislada — se exige además que el
// body cubra el multiconjunto EXACTO de grupos canónicos (ni de más, ni de
// menos, ni repetidos), o un consumidor directo podía omitir/duplicar fruta
// y alterar el total.
export async function validarYCompletarLineas(embarqueId: number, dimensiones: DimensionProforma[], lineasCliente: ProformaLineaInput[]) {
  const canonicas = await sugerirLineas(embarqueId, dimensiones)
  const porClave = new Map(canonicas.map((c) => [claveGrupo(c, dimensiones), c]))

  const vistas = new Set<string>()
  const resultado = lineasCliente.map((l) => {
    const clave = claveGrupo(l, dimensiones)
    const canonica = porClave.get(clave)
    if (!canonica) {
      throw new ValidationError(
        'Una de las líneas no corresponde a la fruta real de este Embarque — recalcula la sugerencia e intenta de nuevo',
      )
    }
    if (vistas.has(clave)) {
      throw new ValidationError('Hay una línea repetida — cada combinación debe aparecer una sola vez (recalcula la sugerencia)')
    }
    vistas.add(clave)
    const precioUnitario = l.precioUnitario
    const separacion = l.separacion ?? null
    return {
      descripcion: l.descripcion?.trim() || canonica.descripcion,
      especieId: canonica.especieId,
      variedadId: canonica.variedadId,
      articuloId: canonica.articuloId,
      calibreId: canonica.calibreId,
      categoriaId: canonica.categoriaId,
      etiquetaId: canonica.etiquetaId,
      cantidadCajas: canonica.cantidadCajas,
      precioUnitario,
      separacionDescripcion: separacion?.descripcion ?? null,
      separacionPrecioUnitario: separacion?.precioUnitario ?? null,
      montoLinea: montoLineaConSeparacion(canonica.cantidadCajas, precioUnitario, separacion?.precioUnitario ?? null),
    }
  })

  if (vistas.size !== porClave.size) {
    throw new ValidationError('Faltan líneas por incluir — recalcula la sugerencia para ver la fruta completa del Embarque')
  }

  return resultado
}

// Monto de una línea con "Separar cantidades" (2026-11-10): fruta y cantidad
// separada se redondean por separado a 2 decimales (son dos ítems en el PDF y en
// el DTE 110) y se suman en centavos, para que el total del documento sea
// exactamente la suma de las filas que se muestran.
export function montoLineaConSeparacion(cajas: number, precioUnitario: number, separacionPrecio: number | null): number {
  const fruta = Math.round(precioUnitario * cajas * 100)
  const separado = separacionPrecio != null ? Math.round(separacionPrecio * cajas * 100) : 0
  return (fruta + separado) / 100
}

// Suma en centavos (enteros) para que `montoTotal` sea exactamente Σ
// montoLinea sin arrastre de error de punto flotante (FAS-PROF-EXP-007, QA
// ronda 2) — `montoLinea` ya viene validado a 2 decimales por el schema Zod.
function sumarMontos(montos: number[]): number {
  const centavos = montos.reduce((acc, m) => acc + Math.round(m * 100), 0)
  return centavos / 100
}

type EmbarqueProforma = NonNullable<Awaited<ReturnType<typeof repo.getEmbarqueParaProforma>>>

// Contenido validado de la Proforma (líneas, total, flete/seguro) — común a
// emitir y editar.
async function prepararContenido(embarque: EmbarqueProforma, body: ProformaEmitirInput) {
  const lineas = await validarYCompletarLineas(embarque.id, body.dimensiones, body.lineas)
  const montoTotal = sumarMontos(lineas.map((l) => l.montoLinea))

  // Barrera de idioma: si el PDF es en inglés, todos los mantenedores
  // referenciados deben tener descripcionExtranjera (se listan los faltantes).
  if (body.idioma === 'EN') {
    const conMantenedores = await repo.getDescripcionesMantenedores(lineas)
    const faltan = faltantesDescripcionExtranjera(conMantenedores)
    if (faltan.length > 0) {
      throw new ValidationError(
        `No se puede emitir en inglés: falta la descripción extranjera de — ${faltan.join(' · ')}. Complétala en el mantenedor o cambia el idioma a español.`,
      )
    }
  }

  // Flete/Seguro según la cláusula de venta de la Nota de Venta. Se exigen solo
  // si la cláusula lo indica. Modo resta (default): monto cerrado dentro de
  // `montoTotal`. Modo suma (`fleteSumaAlPrecio`): se suman al precio de venta.
  const fleteSumaAlPrecio = body.fleteSumaAlPrecio ?? false
  const { montoFlete, montoSeguro } = resolverFleteSeguro(embarque.clausulaVenta, montoTotal, {
    montoFlete: body.montoFlete,
    montoSeguro: body.montoSeguro,
  }, fleteSumaAlPrecio)

  return { lineas, montoTotal, montoFlete, montoSeguro, fleteSumaAlPrecio }
}

// Emisión en un solo paso (D12: documento interno, no tributario — sin
// BORRADOR previo, decisión de negocio Christian 2026-09-24). Cliente/moneda/
// condición de pago se heredan de la Nota de Venta del Embarque, no editables.
export async function emitirProforma(embarqueId: number, body: ProformaEmitirInput, userId: string) {
  const embarque = await repo.getEmbarqueParaProforma(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  requireEmbarqueDespachado(embarque)

  // La Proforma de Exportación (igual que la Factura 110) solo aplica a ventas de
  // EXPORTACIÓN. Un Cierre marcado como NACIONAL se factura por la facturación
  // nacional (FAS-COB-VN) — no debe entrar al flujo de exportación.
  if (embarque.notaVenta.tipoVenta === 'NACIONAL') {
    throw new ValidationError(
      'El Cierre Comercial es una venta NACIONAL: no admite Proforma de Exportación. Usa la facturación nacional.',
    )
  }

  const existente = await repo.getProformaActivaPorEmbarque(embarqueId)
  if (existente) {
    throw new ValidationError('Este Embarque ya tiene una Proforma emitida — anúlala antes de emitir una nueva (CB2)')
  }

  const codigo = await siguienteCodigo('proforma')
  if (!codigo) throw new ValidationError('No hay un prefijo de código configurado para Proforma (Configuración › Prefijos de Código)')

  const { lineas, montoTotal, montoFlete, montoSeguro, fleteSumaAlPrecio } = await prepararContenido(embarque, body)

  try {
    return await repo.crearProforma(
      {
        embarqueId,
        codigo,
        clienteId: embarque.notaVenta.clienteId,
        monedaId: embarque.notaVenta.monedaId,
        condicionPagoId: embarque.notaVenta.condicionPagoId,
        fechaDocumento: body.fechaDocumento ? new Date(body.fechaDocumento) : null,
        montoTotal,
        montoFlete,
        montoSeguro,
        fleteSumaAlPrecio,
        observaciones: body.observaciones ?? null,
      },
      { idioma: body.idioma, dimensiones: body.dimensiones, lineas },
      userId,
    )
  } catch (err) {
    // Carrera concurrente: el índice único parcial (empresaId, embarqueId
    // WHERE eliminadoEn IS NULL) es la defensa real contra dos emisiones
    // simultáneas — el check de arriba no es atómico.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ValidationError('Este Embarque ya tiene una Proforma emitida — recarga e intenta de nuevo')
    }
    throw err
  }
}

// Editar Proforma (2026-12-24, pedido de Christian): se puede editar una
// Proforma EMITIDA aunque ya exista su Factura de Exportación (incluso
// timbrada). Mismas validaciones que la emisión (líneas = fruta real del
// Embarque, idioma EN con descripciones extranjeras, Flete/Seguro según la
// cláusula). La Factura NO se toca: nació como copia de la Proforma y es un
// documento independiente; si se quiere que refleje el cambio, se edita la
// Factura (en BORRADOR) por su cuenta.
export async function editarProforma(id: number, body: ProformaEmitirInput, userId: string) {
  const proforma = await repo.getProformaByIdConHistorial(id)
  if (!proforma) throw new NotFoundError('Proforma', String(id))
  if (proforma.estado !== 'EMITIDA' || proforma.eliminadoEn) {
    throw new ValidationError('Solo se puede editar una Proforma emitida (esta está anulada)')
  }
  const embarque = await repo.getEmbarqueParaProforma(proforma.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(proforma.embarqueId))
  requireEmbarqueDespachado(embarque)

  const { lineas, montoTotal, montoFlete, montoSeguro, fleteSumaAlPrecio } = await prepararContenido(embarque, body)
  const actualizada = await repo.actualizarProforma(
    id,
    {
      fechaDocumento: body.fechaDocumento ? new Date(body.fechaDocumento) : null,
      montoTotal,
      montoFlete,
      montoSeguro,
      fleteSumaAlPrecio,
      observaciones: body.observaciones ?? null,
    },
    { idioma: body.idioma, dimensiones: body.dimensiones, lineas },
    userId,
  )
  if (!actualizada) throw new ValidationError('La Proforma fue anulada mientras la editabas — recarga la pantalla')
  return actualizada
}

export async function obtenerProformaPorEmbarque(embarqueId: number) {
  return repo.getProformaActivaPorEmbarque(embarqueId)
}

// Detalle: incluye ANULADAS (FAS-PROF-EXP-003, QA ronda 1) — el historial
// debe poder consultarse; solo el PDF (resolver del Motor de Documentos, que
// usa getProformaActivaSoloOId) queda bloqueado para una Proforma anulada,
// mismo criterio ya usado para InstructivoHijo tras "Anular Despacho".
export async function obtenerProforma(id: number) {
  const proforma = await repo.getProformaByIdConHistorial(id)
  if (!proforma) throw new NotFoundError('Proforma', String(id))
  return proforma
}

export async function listarProformas(filters: ProformasListFilters) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listProformas(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

export async function anularProforma(id: number, userId: string) {
  const proforma = await repo.getProformaByIdConHistorial(id)
  if (!proforma) throw new NotFoundError('Proforma', String(id))
  if (proforma.estado === 'ANULADA') throw new ValidationError('Esta Proforma ya está anulada')
  // Primero se anula la Factura: no se puede anular una Proforma con Factura
  // activa (BORRADOR/APROBADA/RECHAZADA) porque la Factura nace de ella.
  const factura = await repo.getFacturaActivaEmbarque(proforma.embarqueId)
  if (factura) {
    throw new ValidationError(
      `Este Embarque tiene una Factura activa (${factura.codigo}) — anúlala primero antes de anular la Proforma`,
    )
  }
  return repo.anularProforma(id, userId)
}
