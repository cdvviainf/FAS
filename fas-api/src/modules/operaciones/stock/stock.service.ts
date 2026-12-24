import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import * as repo from './stock.repository.js'
import type { StockDetalleRow, PalletUpdateInput, LoteEditarInput } from './stock.types.js'
import type { PalletsNotasMasivasBody } from './stock.schema.js'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { campoActivo } from '../../../shared/reglas-calce.js'

export async function obtenerStock(temporadaId?: number): Promise<StockDetalleRow[]> {
  const pallets = await repo.listPalletsConLineas(temporadaId)
  const rows: StockDetalleRow[] = []
  for (const pallet of pallets) {
    for (const linea of pallet.lineas) {
      const kgNeto = linea.articulo.kgNetoEnvase != null ? Number(linea.articulo.kgNetoEnvase) : 0
      rows.push({
        palletLineaId: linea.id,
        palletId: pallet.id,
        numeroPallet: pallet.numeroPallet,
        especieId: linea.especieId,
        especie: linea.especie,
        articuloId: linea.articuloId,
        articulo: linea.articulo,
        variedadId: linea.variedadId,
        variedad: linea.variedad,
        categoriaId: linea.categoriaId,
        categoria: linea.categoria,
        calibreId: linea.calibreId,
        calibre: linea.calibre,
        productorId: pallet.productorId,
        productor: pallet.productor,
        origen: pallet.origen,
        // La Recepción que generó el Pallet nunca es RECHAZADA (una
        // Recepción rechazada no genera Pallets) — el cast es seguro.
        estado: pallet.recepcion.estado as 'CARGADA' | 'VALIDADA',
        plantaId: pallet.recepcion.plantaId,
        planta: pallet.recepcion.planta,
        fechaRecepcion: pallet.creadoEn,
        fechaEmbalaje: linea.fechaEmbalaje,
        packingId: linea.packingId,
        packing: linea.packing,
        predioId: linea.predioId,
        predio: linea.predio,
        cajas: linea.cajas,
        // Sin redondear acá (QAS-STK-004, QA ronda 2): redondear por línea
        // pierde precisión y acumula diferencia en los totales agregados —
        // el redondeo es responsabilidad de la presentación (fas-web).
        kg: linea.cajas * kgNeto,
        notaCalidadId: pallet.notaCalidadId,
        notaCalidad: pallet.notaCalidad,
        notaCondicionId: pallet.notaCondicionId,
        notaCondicion: pallet.notaCondicion,
        completo: pallet.completo,
      })
    }
  }
  return rows
}

async function validarReferencias(data: PalletUpdateInput) {
  if (data.notaCalidadId != null) {
    const nota = await repo.getNotaCalidadById(data.notaCalidadId)
    if (!nota) throw new ValidationError('La Nota de Calidad seleccionada no existe o fue eliminada')
  }
  if (data.notaCondicionId != null) {
    const nota = await repo.getNotaCondicionById(data.notaCondicionId)
    if (!nota) throw new ValidationError('La Nota de Condición seleccionada no existe o fue eliminada')
  }
}

export async function actualizarPallet(id: number, data: PalletUpdateInput) {
  const pallet = await repo.getPalletParaEdicion(id)
  if (!pallet) throw new NotFoundError('Pallet', String(id))
  await validarReferencias(data)
  return repo.updatePalletNotas(id, data)
}

// Asignación masiva (2026-12-14, Calificación de Pallets): una Nota de Calidad
// y/o Condición a todos los pallets filtrados. La nota debe existir, no estar
// bloqueada y ser válida para la especie de cada pallet. Todo o nada.
export async function asignarNotasMasivo(data: PalletsNotasMasivasBody): Promise<{ actualizados: number }> {
  const notas: { tipo: string; descripcion: string; especies: Set<number> }[] = []
  if (data.notaCalidadId != null) {
    const nota = await repo.getNotaCalidadConEspecies(data.notaCalidadId)
    if (!nota) throw new ValidationError('La Nota de Calidad seleccionada no existe o fue eliminada')
    if (nota.bloqueado) throw new ValidationError(`La Nota de Calidad "${nota.descripcion}" está bloqueada`)
    notas.push({ tipo: 'Nota de Calidad', descripcion: nota.descripcion, especies: new Set(nota.especies.map((e) => e.especieId)) })
  }
  if (data.notaCondicionId != null) {
    const nota = await repo.getNotaCondicionConEspecies(data.notaCondicionId)
    if (!nota) throw new ValidationError('La Nota de Condición seleccionada no existe o fue eliminada')
    if (nota.bloqueado) throw new ValidationError(`La Nota de Condición "${nota.descripcion}" está bloqueada`)
    notas.push({ tipo: 'Nota de Condición', descripcion: nota.descripcion, especies: new Set(nota.especies.map((e) => e.especieId)) })
  }
  const actualizados = await repo.asignarNotasMasivo(
    data.palletIds,
    {
      ...(data.notaCalidadId !== undefined ? { notaCalidadId: data.notaCalidadId } : {}),
      ...(data.notaCondicionId !== undefined ? { notaCondicionId: data.notaCondicionId } : {}),
    },
    (especiePorPallet) => {
      for (const n of notas) {
        const fuera = [...especiePorPallet.values()].filter((e) => !n.especies.has(e)).length
        if (fuera > 0) {
          throw new ValidationError(`La ${n.tipo} "${n.descripcion}" no aplica a la especie de ${fuera} pallet(s) filtrado(s). Filtra por una especie compatible.`)
        }
      }
    },
  )
  return { actualizados }
}

// ─── Edición de Stock (2026-09-28, OPER_STOCK_EDICION) ─────────────────────

export async function obtenerLote(id: number) {
  const lote = await repo.getLoteParaEditar(id)
  if (!lote) throw new NotFoundError('Lote', String(id))
  return lote
}

type LineaActual = { id: number; articuloId: number; etiquetaId: number | null; packingId: number | null }

// Valida existencia + coherencia de especie de todas las líneas del lote.
// `lineasActuales` = líneas vigentes del pallet antes de editar: la regla de
// "maestro activo/permitido" aplica solo a lo que cambia (2026-12-24). Una línea
// existente (mismo id) que conserva su artículo se acepta aunque el artículo
// esté inactivo, y si además conserva su etiqueta, aunque esa etiqueta ya no
// esté entre las permitidas del artículo. Asignar un artículo inactivo o una
// etiqueta no permitida nuevos sigue rechazándose. Mismo criterio que el
// packing (packingsActuales). Especie/variedad/categoría/calibre solo se
// rechazan si están eliminados (no hay chequeo de activo/bloqueado que relajar).
async function validarLineasLote(data: LoteEditarInput, productorId: number, lineasActuales: LineaActual[] = []) {
  const actualPorId = new Map(lineasActuales.map((l) => [l.id, l]))
  // Packings que el pallet ya trae: se pueden conservar aunque no estén asociados.
  const packingsActuales = lineasActuales.map((l) => l.packingId).filter((v): v is number => v != null)
  const especieIds = [...new Set(data.lineas.map((l) => l.especieId))]
  const variedadIds = [...new Set(data.lineas.map((l) => l.variedadId))]
  const categoriaIds = [...new Set(data.lineas.map((l) => l.categoriaId))]
  const calibreIds = [...new Set(data.lineas.map((l) => l.calibreId))]
  const articuloIds = [...new Set(data.lineas.map((l) => l.articuloId))]
  const packingIds = [...new Set(data.lineas.map((l) => l.packingId).filter((v): v is number => v != null))]

  const predioIds = [...new Set(data.lineas.map((l) => l.predioId).filter((v): v is number => v != null))]

  const [especies, variedades, categorias, calibres, articulos, packings, predios] = await Promise.all([
    repo.getEspeciesByIds(especieIds),
    repo.getVariedadesByIds(variedadIds),
    repo.getCategoriasByIds(categoriaIds),
    repo.getCalibresByIds(calibreIds),
    repo.getArticulosByIds(articuloIds),
    packingIds.length ? repo.getEntidadesByIds(packingIds) : Promise.resolve([]),
    predioIds.length ? repo.getPrediosByIds(predioIds) : Promise.resolve([]),
  ])
  const predioProductor = new Map(predios.map((p) => [p.id, p.entidadId]))

  const especieSet = new Set(especies.map((e) => e.id))
  const variedadEspecie = new Map(variedades.map((v) => [v.id, v.especieId]))
  const categoriaEspecie = new Map(categorias.map((c) => [c.id, c.especieId]))
  const calibreEspecie = new Map(calibres.map((c) => [c.id, c.especieId]))
  const articuloMap = new Map(articulos.map((a) => [a.id, a]))
  // Conjunto de etiquetas permitidas por artículo = etiquetaId principal ∪
  // etiquetasAdicionales (2026-10-12). La edición sólo acepta una etiqueta de
  // ese conjunto (fija = una sola permitida; dinámica = varias).
  const etiquetasPermitidasPorArticulo = new Map<number, Set<number>>(
    articulos.map((a) => {
      const set = new Set<number>()
      if (a.etiquetaId != null) set.add(a.etiquetaId)
      for (const e of a.etiquetasAdicionales) set.add(e.etiquetaId)
      return [a.id, set]
    }),
  )
  // Packing = Entidad tipo PACKING activa (FAS-DEV-QA-R3-010) — no cualquier Entidad.
  const packingSet = new Set(packings.filter((p) => p.activo && p.tipos.includes('PACKING')).map((p) => p.id))
  // Reglas por empresa (2026-12-20): PACKING_PRODUCTOR.PACKING inactivo → sin
  // restricción por asociación.
  const exigeAsociado = campoActivo(await obtenerReglasCalce(), 'PACKING_PRODUCTOR', 'PACKING')
  const asociados = exigeAsociado ? await repo.getPackingIdsAsociados(productorId) : []
  const packingsPermitidos = asociados.length > 0 ? new Set(asociados) : null

  data.lineas.forEach((l, i) => {
    const n = i + 1
    if (!especieSet.has(l.especieId)) throw new ValidationError(`Línea ${n}: la especie no existe o está bloqueada`)
    if (variedadEspecie.get(l.variedadId) == null) throw new ValidationError(`Línea ${n}: la variedad no existe`)
    if (variedadEspecie.get(l.variedadId) !== l.especieId) throw new ValidationError(`Línea ${n}: la variedad no pertenece a la especie`)
    if (categoriaEspecie.get(l.categoriaId) == null) throw new ValidationError(`Línea ${n}: la categoría no existe`)
    if (categoriaEspecie.get(l.categoriaId) !== l.especieId) throw new ValidationError(`Línea ${n}: la categoría no pertenece a la especie`)
    if (calibreEspecie.get(l.calibreId) == null) throw new ValidationError(`Línea ${n}: el calibre no existe`)
    if (calibreEspecie.get(l.calibreId) !== l.especieId) throw new ValidationError(`Línea ${n}: el calibre no pertenece a la especie`)
    const art = articuloMap.get(l.articuloId)
    if (!art) throw new ValidationError(`Línea ${n}: el artículo no existe`)
    if (art.tipo !== 'EMBALAJE') throw new ValidationError(`Línea ${n}: el artículo debe ser de tipo Embalaje`)
    const previa = l.id != null ? actualPorId.get(l.id) : undefined
    const conservaArticulo = previa != null && previa.articuloId === l.articuloId
    if (!art.activo && !conservaArticulo) throw new ValidationError(`Línea ${n}: el artículo está inactivo`)
    // Etiqueta fija/dinámica (2026-10-12), misma regla que la carga de Stock:
    //  - 1 permitida (fija): si la línea no trae etiqueta, se hereda; debe ser esa.
    //  - varias (dinámica): obligatoria y dentro del conjunto permitido.
    // Se normaliza `l.etiquetaId` in situ (la misma referencia viaja al repo).
    const permitidas = etiquetasPermitidasPorArticulo.get(l.articuloId) ?? new Set<number>()
    const conservaEtiqueta = conservaArticulo && l.etiquetaId != null && previa?.etiquetaId === l.etiquetaId
    if (conservaEtiqueta) {
      // Etiqueta que la línea ya tenía con este mismo artículo: se conserva.
    } else if (permitidas.size === 0) {
      throw new ValidationError(`Línea ${n}: el artículo no tiene una etiqueta configurada`)
    } else if (l.etiquetaId == null) {
      if (permitidas.size === 1) {
        l.etiquetaId = [...permitidas][0] // etiqueta fija heredada del maestro
      } else {
        throw new ValidationError(`Línea ${n}: la etiqueta es obligatoria — el artículo admite varias etiquetas`)
      }
    } else if (!permitidas.has(l.etiquetaId)) {
      throw new ValidationError(`Línea ${n}: la etiqueta no está permitida para el artículo`)
    }
    if (l.packingId != null && !packingSet.has(l.packingId)) throw new ValidationError(`Línea ${n}: el packing no existe, está inactivo o no es tipo Packing`)
    // Packings del Productor (2026-12-18): con packings asociados, solo esos
    // (más los que el pallet ya traía, para no bloquear la edición de datos
    // históricos). Sin asociados, cualquier Packing activo.
    if (l.packingId != null && packingsPermitidos && !packingsPermitidos.has(l.packingId) && !packingsActuales.includes(l.packingId)) {
      throw new ValidationError(`Línea ${n}: el packing no está asociado al productor del pallet`)
    }
    // CSG (2026-11-19): el predio debe ser del productor del pallet.
    if (l.predioId != null) {
      const dueno = predioProductor.get(l.predioId)
      if (dueno == null) throw new ValidationError(`Línea ${n}: el CSG (predio) no existe o fue eliminado`)
      if (dueno !== productorId) throw new ValidationError(`Línea ${n}: el CSG no pertenece al productor del pallet`)
    }
  })
}

// Todas las validaciones de la Edición de Stock, sin guardar (2026-12-24). La
// usa editarLote y también el Asistente (stock.corregir_pallet) para rechazar
// la corrección antes de mostrar el resumen. Ojo: normaliza `data` in situ
// (etiqueta fija heredada), igual que antes.
export async function validarEdicionLote(id: number, data: LoteEditarInput) {
  const lote = await repo.getLoteParaEditar(id)
  if (!lote) throw new NotFoundError('Lote', String(id))
  // Solo se edita stock libre: bloqueado si el pallet está reservado a un
  // Embarque (o despachado — un despachado siempre tiene embarqueId).
  if (lote.embarqueId != null) {
    throw new ValidationError('No se puede editar un lote reservado a un Embarque o ya despachado')
  }

  if (data.productorId != null) {
    const [productor] = await repo.getEntidadesByIds([data.productorId])
    // Productor = Entidad tipo PRODUCTOR activa (FAS-DEV-QA-R3-010).
    if (!productor || !productor.activo || !productor.tipos.includes('PRODUCTOR')) {
      throw new ValidationError('El productor seleccionado no existe, está inactivo o no es un Productor')
    }
  }
  await validarReferencias({ notaCalidadId: data.notaCalidadId, notaCondicionId: data.notaCondicionId })
  // Emisor de la Guía (2026-12-20): Entidad activa tipo PRODUCTOR o PLANTA.
  if (data.emisorGuiaId != null) {
    const [emisor] = await repo.getEntidadesByIds([data.emisorGuiaId])
    if (!emisor || !emisor.activo || !emisor.tipos.some((t) => t === 'PRODUCTOR' || t === 'PLANTA')) {
      throw new ValidationError('El Emisor de la Guía debe ser un Productor o una Planta activa')
    }
  }
  await validarLineasLote(data, data.productorId ?? lote.productorId, lote.lineas)

  if (data.numeroPallet !== undefined && data.numeroPallet !== lote.numeroPallet) {
    if (await repo.existeOtroPalletConFolio(id, data.numeroPallet, lote.temporadaId)) {
      throw new ValidationError(`Ya existe otro pallet con el folio "${data.numeroPallet}" en esta temporada`)
    }
  }
  return lote
}

export async function editarLote(id: number, data: LoteEditarInput, userId: string) {
  const lote = await validarEdicionLote(id, data)

  // `completo` siempre presente para el reclamo atómico del repo (si el body lo
  // omite, se conserva el valor actual — no es un cambio).
  return repo.editarLote(id, { ...data, completo: data.completo ?? lote.completo }, userId)
}

// Eliminar pallet (soft delete, 2026-10-12). Mismo guard de "stock libre" que
// editarLote: un pallet reservado/despachado (embarqueId != null) no se puede
// eliminar. El reclamo atómico del repo revalida ambas condiciones bajo lock.
export async function eliminarPallet(id: number, userId: string) {
  const lote = await repo.getLoteParaEditar(id)
  if (!lote) throw new NotFoundError('Lote', String(id))
  if (lote.embarqueId != null) {
    throw new ValidationError('No se puede eliminar un lote reservado a un Embarque o ya despachado')
  }
  const count = await repo.softDeletePallet(id, userId)
  if (count === 0) {
    throw new ValidationError('El lote fue reservado a un Embarque o eliminado mientras se procesaba — recarga e intenta de nuevo')
  }
}

// Predios (CSG) de un productor para el selector de la edición de Stock.
export async function prediosDeProductor(productorId: number) {
  return repo.listPrediosDeProductor(productorId)
}
