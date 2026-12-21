// Motor de validación / carga de Recepción (compras.md §7), en 4 etapas
// secuenciales — cada una junta TODOS sus errores antes de decidir si
// aborta (nunca corta en el primer fallo dentro de una etapa), pero una
// etapa con errores sí impide pasar a la siguiente (no tiene sentido buscar
// maestros para una fila que ni siquiera trae Especie).
//
//   Etapa 1 — Template: el mapeo de columnas del Template de Carga
//             realmente existe en este Excel.
//   Etapa 2 — Filas: cada fila trae los 8 campos completos y con formato
//             válido (sin tocar la BD todavía).
//   Etapa 3 — Maestros: cada valor de texto resuelve a un registro real
//             (especie/variedad/categoría/artículo/calibre/productor), más
//             la consistencia de agrupación en pallets (compras.md §4.5).
//             Si hay OC, además se compara contra sus líneas (§7.1/§7.2).
//   Etapa 4 — Inserción: todo cuadró — se crean Pallet/PalletLinea y se
//             actualizan los estados, todo en una transacción (todo o
//             nada, §7.3). Vive en recepciones.repository.ts porque
//             necesita correr dentro de la transacción/lock.
import { ValidationError } from '../../../shared/errors.js'
import * as repo from './recepciones.repository.js'
import { cargarPrimeraHoja, resolverMapeoColumnas, leerFilasCrudas, type FilaExcelCruda } from './recepciones.excel.js'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { campoActivo } from '../../../shared/reglas-calce.js'
import { obtenerConfigDespacho } from '../../config/empresas/despacho.js'
import { ETIQUETAS_DATO_DESPACHO, type DatoDespacho } from '../../../shared/despacho-empresa.js'
import { resolverDatosPorPallet } from '../../../shared/datos-despacho-pallet.js'
import { compararLineasOcConExcel, compararInstructivoConExcel, type FilaInstructivoParaComparar } from './recepciones.comparacion.js'
import { descripcionComercialArticulo } from '../../../shared/articulo-descripcion.js'

interface FilaResuelta {
  fila: number
  numeroPallet: string
  especieId: number
  especieLabel: string
  variedadId: number
  categoriaId: number
  articuloId: number
  calibreId: number
  calibreLabel: string
  cajas: number
  productorId: number
  comboLabel: string // "especie / variedad / categoría / artículo", para mensajes
  comboKey: string // especieId-variedadId-categoriaId-articuloId, para agrupar
  // Nota de Calidad/Condición y Completo/Incompleto (compras.md §4.8,
  // 2026-09-02) — opcionales por fila: `null` = la celda vino vacía (sin
  // opinión), no un valor en conflicto. Se validan/agregan al nivel de
  // Pallet en agruparEnPallets().
  notaCalidadId: number | null
  notaCondicionId: number | null
  completo: boolean | null
  // Fecha de embalaje/Etiqueta/Packing (compras.md §4.6, 2026-09-21) —
  // obligatorios por línea, NO se colapsan a nivel de Pallet (a diferencia
  // de las 3 de arriba): viajan tal cual hasta crear cada PalletLinea.
  fechaEmbalaje: Date
  etiquetaId: number
  etiquetaLabel?: string // para el mensaje de comparación contra la OC
  packingId: number
  // Predio de origen (2026-11-13): el del código CSG de la columna Productor;
  // null si el texto matcheó directo contra la Entidad productor.
  predioId: number | null
}

export interface RecepcionParaMotor {
  id: number
  origen: 'COMPRA' | 'PROCESO'
  ordenCompraId: number | null
  // Instructivos de Embalaje seleccionados (modo PROCESO, 2026-09-01).
  instructivoIds: number[]
  templateCargaId: number | null
  templateCarga: {
    // Ausente en el template de sistema de la carga asistida (en memoria).
    tipo?: string
    tieneCabecera: boolean
    filaCabecera: number | null
    filaPrimerRegistro: number
    campos: Array<{ campo: string; columna: string }>
  } | null
}

// ─── Etapa 2: filas completas y con datos válidos (sin BD) ────────────────

function validarFilasCompletas(filasCrudas: FilaExcelCruda[]): string[] {
  const errores: string[] = []
  for (const f of filasCrudas) {
    if (!f.numeroPallet) errores.push(`Fila ${f.fila}: falta el N° de Pallet`)
    if (!f.especie) errores.push(`Fila ${f.fila}: falta la Especie`)
    if (!f.variedad) errores.push(`Fila ${f.fila}: falta la Variedad`)
    if (!f.categoria) errores.push(`Fila ${f.fila}: falta la Categoría`)
    if (!f.articulo) errores.push(`Fila ${f.fila}: falta el Artículo/Embalaje`)
    if (!f.calibre) errores.push(`Fila ${f.fila}: falta el Calibre`)
    if (!f.productor) errores.push(`Fila ${f.fila}: falta el Productor`)
    if (!f.fechaEmbalaje) errores.push(`Fila ${f.fila}: falta la Fecha de Embalaje`)
    // La Etiqueta ya no es obligatoria acá (2026-10-12): su obligatoriedad
    // depende del artículo (fija → se hereda del maestro; dinámica → es
    // obligatoria). Se valida en Etapa 3a, donde el artículo ya está resuelto.
    if (!f.packing) errores.push(`Fila ${f.fila}: falta el Packing`)

    if (!f.cajas) {
      errores.push(`Fila ${f.fila}: faltan las Cajas`)
    } else {
      const cajas = Number(f.cajas.replace(',', '.'))
      if (!Number.isFinite(cajas) || !Number.isInteger(cajas) || cajas <= 0) {
        errores.push(`Fila ${f.fila}: Cajas "${f.cajas}" no es un número entero válido`)
      }
    }
  }
  return errores
}

// ─── Etapa 3a: resolución texto -> ID contra los maestros ─────────────────
// Asume que la Etapa 2 ya pasó limpia: todo campo llega no-vacío y `cajas`
// ya es un entero válido — acá solo se valida que el valor exista en BD.

// Solo dos estados válidos por fila; `null` es "la celda vino vacía", nunca
// el resultado de un texto no reconocido — eso es INVALIDO (error de Etapa
// 3, igual que un texto que no matchea ningún maestro).
const COMPLETO_INVALIDO = Symbol('COMPLETO_INVALIDO')
function parseCompletoTexto(texto: string): boolean | null | typeof COMPLETO_INVALIDO {
  const t = texto.trim().toUpperCase()
  if (t === '') return null
  if (['SI', 'SÍ', 'COMPLETO', 'TRUE', '1'].includes(t)) return true
  if (['NO', 'INCOMPLETO', 'FALSE', '0'].includes(t)) return false
  return COMPLETO_INVALIDO
}

// Fecha de Embalaje (compras.md §4.6, 2026-09-21) — obligatoria, sin el caso
// "celda vacía es válida" que tiene parseCompletoTexto arriba (la Etapa 2 ya
// rechazó filas sin texto en esta columna). Acepta SOLO:
//   - ISO yyyy-mm-dd (u ISO datetime completo) — textoCelda() ya convierte
//     una celda Date real de Excel a esto vía toISOString().
//   - dd-mm-yyyy / dd/mm/yyyy (formato manual típico de estos Excels).
// IMP-QA-R1-033 (QA ronda 1): NO se usa `new Date(texto)` como fallback
// genérico — Date.parse() del runtime acepta formatos no deseados (ej.
// "09/21/2026" en mes/día americano, o "September 21, 2026"), que
// silenciosamente interpretarían mal una fecha ambigua.
// Exportado junto con el símbolo (no solo usado internamente):
// embarques.packing-list.motor.ts (Packing List, compras.md §9.3) reusa el
// mismo parseo/validación de Fecha de Embalaje en vez de duplicarlo.
export const FECHA_INVALIDA = Symbol('FECHA_INVALIDA')
export function parseFechaEmbalajeTexto(texto: string): Date | typeof FECHA_INVALIDA {
  const t = texto.trim()

  const matchManual = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)
  if (matchManual) {
    const [, dd, mm, yyyy] = matchManual
    const fecha = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)))
    const valida = fecha.getUTCFullYear() === Number(yyyy) && fecha.getUTCMonth() === Number(mm) - 1 && fecha.getUTCDate() === Number(dd)
    return valida ? fecha : FECHA_INVALIDA
  }

  const matchIso = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?$/)
  if (matchIso) {
    const [, yyyy, mm, dd] = matchIso
    const fecha = new Date(t)
    const valida =
      !Number.isNaN(fecha.getTime()) &&
      fecha.getUTCFullYear() === Number(yyyy) &&
      fecha.getUTCMonth() === Number(mm) - 1 &&
      fecha.getUTCDate() === Number(dd)
    return valida ? fecha : FECHA_INVALIDA
  }

  return FECHA_INVALIDA
}

async function resolverContraMaestros(
  filasCrudas: FilaExcelCruda[],
  productoresEsperados: number[] = [],
): Promise<{ filas: FilaResuelta[]; errores: string[] }> {
  const cacheEspecie = new Map<string, Awaited<ReturnType<typeof repo.findEspecieByTexto>>>()
  const cacheVariedad = new Map<string, Awaited<ReturnType<typeof repo.findVariedadByTexto>>>()
  const cacheCategoria = new Map<string, Awaited<ReturnType<typeof repo.findCategoriaByTexto>>>()
  const cacheCalibre = new Map<string, Awaited<ReturnType<typeof repo.findCalibreByTexto>>>()
  const cacheArticulo = new Map<string, Awaited<ReturnType<typeof repo.findArticuloByTexto>>>()
  const cacheProductor = new Map<string, Awaited<ReturnType<typeof repo.findProductorYPredioByTexto>>>()
  const cacheNotaCalidad = new Map<string, Awaited<ReturnType<typeof repo.findNotaCalidadByTexto>>>()
  const cacheNotaCondicion = new Map<string, Awaited<ReturnType<typeof repo.findNotaCondicionByTexto>>>()
  const cacheEtiqueta = new Map<string, Awaited<ReturnType<typeof repo.findEtiquetaByTexto>>>()
  const cachePacking = new Map<string, Awaited<ReturnType<typeof repo.resolverPackingPorTexto>>>()
  const cacheAsociados = new Map<number, { id: number; nombre: string }[]>()

  const errores: string[] = []
  const filas: FilaResuelta[] = []

  const validarPackingAsociado = campoActivo(await obtenerReglasCalce(), 'PACKING_PRODUCTOR', 'PACKING')

  for (const cruda of filasCrudas) {
    const erroresFila: string[] = []

    const keyEspecie = cruda.especie.toLowerCase()
    if (!cacheEspecie.has(keyEspecie)) cacheEspecie.set(keyEspecie, await repo.findEspecieByTexto(cruda.especie))
    const especie = cacheEspecie.get(keyEspecie)
    if (!especie) erroresFila.push(`Fila ${cruda.fila}: Especie "${cruda.especie}" no existe en el maestro`)

    // Variedad/Categoría/Calibre están scoped por especie — sin especie
    // resuelta no hay contra qué buscarlos, así que se saltan (ya se
    // reportó el problema de raíz arriba; no tiene sentido duplicarlo tres
    // veces más para la misma fila).
    let variedad: Awaited<ReturnType<typeof repo.findVariedadByTexto>> = null
    let categoria: Awaited<ReturnType<typeof repo.findCategoriaByTexto>> = null
    let calibre: Awaited<ReturnType<typeof repo.findCalibreByTexto>> = null
    if (especie) {
      const keyVariedad = `${especie.id}:${cruda.variedad.toLowerCase()}`
      if (!cacheVariedad.has(keyVariedad)) cacheVariedad.set(keyVariedad, await repo.findVariedadByTexto(especie.id, cruda.variedad))
      variedad = cacheVariedad.get(keyVariedad) ?? null
      if (!variedad) erroresFila.push(`Fila ${cruda.fila}: Variedad "${cruda.variedad}" no existe para la especie "${especie.descripcion}"`)

      const keyCategoria = `${especie.id}:${cruda.categoria.toLowerCase()}`
      if (!cacheCategoria.has(keyCategoria)) cacheCategoria.set(keyCategoria, await repo.findCategoriaByTexto(especie.id, cruda.categoria))
      categoria = cacheCategoria.get(keyCategoria) ?? null
      if (!categoria) erroresFila.push(`Fila ${cruda.fila}: Categoría "${cruda.categoria}" no existe para la especie "${especie.descripcion}"`)

      const keyCalibre = `${especie.id}:${cruda.calibre.toLowerCase()}`
      if (!cacheCalibre.has(keyCalibre)) cacheCalibre.set(keyCalibre, await repo.findCalibreByTexto(especie.id, cruda.calibre))
      calibre = cacheCalibre.get(keyCalibre) ?? null
      if (!calibre) erroresFila.push(`Fila ${cruda.fila}: Calibre "${cruda.calibre}" no existe para la especie "${especie.descripcion}"`)
    }

    const keyArticulo = cruda.articulo.toLowerCase()
    if (!cacheArticulo.has(keyArticulo)) cacheArticulo.set(keyArticulo, await repo.findArticuloByTexto(cruda.articulo))
    const articulo = cacheArticulo.get(keyArticulo)
    if (!articulo) erroresFila.push(`Fila ${cruda.fila}: Artículo/Embalaje "${cruda.articulo}" no existe en el maestro`)

    const keyProductor = cruda.productor.toLowerCase()
    if (!cacheProductor.has(keyProductor)) cacheProductor.set(keyProductor, await repo.findProductorYPredioByTexto(cruda.productor, productoresEsperados))
    const productorYPredio = cacheProductor.get(keyProductor)
    const productor = productorYPredio?.productor
    if (productorYPredio?.ambiguos.length) {
      erroresFila.push(`Fila ${cruda.fila}: el CSG "${cruda.productor}" está en Predios de varios productores (${productorYPredio.ambiguos.join(', ')}) — no se puede determinar a cuál corresponde`)
    } else if (!productor) erroresFila.push(`Fila ${cruda.fila}: Productor "${cruda.productor}" no existe en el maestro`)

    // Opcionales (compras.md §4.8): solo se resuelven/validan si la celda
    // trae texto — vacío es válido y queda en `null`.
    let notaCalidadId: number | null = null
    if (cruda.notaCalidad) {
      const keyNotaCalidad = cruda.notaCalidad.toLowerCase()
      if (!cacheNotaCalidad.has(keyNotaCalidad)) cacheNotaCalidad.set(keyNotaCalidad, await repo.findNotaCalidadByTexto(cruda.notaCalidad))
      const notaCalidad = cacheNotaCalidad.get(keyNotaCalidad)
      if (!notaCalidad) erroresFila.push(`Fila ${cruda.fila}: Nota de Calidad "${cruda.notaCalidad}" no existe en el maestro`)
      else notaCalidadId = notaCalidad.id
    }

    let notaCondicionId: number | null = null
    if (cruda.notaCondicion) {
      const keyNotaCondicion = cruda.notaCondicion.toLowerCase()
      if (!cacheNotaCondicion.has(keyNotaCondicion)) cacheNotaCondicion.set(keyNotaCondicion, await repo.findNotaCondicionByTexto(cruda.notaCondicion))
      const notaCondicion = cacheNotaCondicion.get(keyNotaCondicion)
      if (!notaCondicion) erroresFila.push(`Fila ${cruda.fila}: Nota de Condición "${cruda.notaCondicion}" no existe en el maestro`)
      else notaCondicionId = notaCondicion.id
    }

    const completoParseado = parseCompletoTexto(cruda.completo)
    let completo: boolean | null = null
    if (completoParseado === COMPLETO_INVALIDO) {
      erroresFila.push(`Fila ${cruda.fila}: valor de Completo/Incompleto "${cruda.completo}" no es reconocido (usa SI/NO)`)
    } else {
      completo = completoParseado
    }

    // Obligatorios (compras.md §4.6): Etapa 2 ya garantizó que la celda no
    // viene vacía — acá se resuelve/valida el formato/existencia.
    const fechaParseada = parseFechaEmbalajeTexto(cruda.fechaEmbalaje)
    if (fechaParseada === FECHA_INVALIDA) {
      erroresFila.push(`Fila ${cruda.fila}: Fecha de Embalaje "${cruda.fechaEmbalaje}" no es una fecha válida (usa dd-mm-aaaa)`)
    }

    // Etiqueta (2026-10-12): la obligatoriedad y el conjunto permitido dependen
    // del artículo. Set permitido = etiquetaId principal ∪ etiquetasAdicionales.
    //  - 1 sola permitida (fija): si no viene en el Excel se hereda del maestro;
    //    si viene, debe ser esa misma.
    //  - varias permitidas (dinámica): es obligatoria y debe ser una del conjunto.
    let etiquetaIdFinal: number | null = null
    const textoEtiqueta = cruda.etiqueta.trim()
    let etiquetaResuelta: Awaited<ReturnType<typeof repo.findEtiquetaByTexto>> = null
    if (textoEtiqueta !== '') {
      const keyEtiqueta = textoEtiqueta.toLowerCase()
      if (!cacheEtiqueta.has(keyEtiqueta)) cacheEtiqueta.set(keyEtiqueta, await repo.findEtiquetaByTexto(textoEtiqueta))
      etiquetaResuelta = cacheEtiqueta.get(keyEtiqueta) ?? null
      if (!etiquetaResuelta) erroresFila.push(`Fila ${cruda.fila}: Etiqueta "${cruda.etiqueta}" no existe en el maestro`)
    }
    if (articulo) {
      const permitidas = new Set<number>()
      if (articulo.etiquetaId != null) permitidas.add(articulo.etiquetaId)
      for (const a of articulo.etiquetasAdicionales) permitidas.add(a.etiquetaId)
      if (textoEtiqueta !== '') {
        if (etiquetaResuelta && !permitidas.has(etiquetaResuelta.id)) {
          erroresFila.push(`Fila ${cruda.fila}: la Etiqueta "${cruda.etiqueta}" no está permitida para el artículo "${descripcionComercialArticulo(articulo)}"`)
        } else if (etiquetaResuelta) {
          etiquetaIdFinal = etiquetaResuelta.id
        }
      } else if (permitidas.size === 0) {
        erroresFila.push(`Fila ${cruda.fila}: el artículo "${descripcionComercialArticulo(articulo)}" no tiene una etiqueta configurada`)
      } else if (permitidas.size === 1) {
        etiquetaIdFinal = [...permitidas][0] // etiqueta fija heredada del maestro
      } else {
        erroresFila.push(`Fila ${cruda.fila}: la Etiqueta es obligatoria — el artículo "${descripcionComercialArticulo(articulo)}" admite varias etiquetas`)
      }
    }

    // Packings del Productor (2026-12-18): si el Productor de la línea tiene
    // packings asociados, el Packing debe ser uno de ellos (error); si no
    // tiene ninguno, se acepta cualquier Packing activo.
    // Reglas por empresa (2026-12-20): con PACKING_PRODUCTOR.PACKING inactivo
    // no se exige la asociación (cualquier Packing activo).
    let asociados: { id: number; nombre: string }[] | undefined
    if (productor && validarPackingAsociado) {
      if (!cacheAsociados.has(productor.id)) {
        const mapa = await repo.getPackingsAsociadosPorProductor([productor.id])
        cacheAsociados.set(productor.id, mapa.get(productor.id) ?? [])
      }
      const lista = cacheAsociados.get(productor.id)!
      if (lista.length > 0) asociados = lista
    }
    const keyPacking = `${asociados ? productor!.id : '*'}|${cruda.packing.toLowerCase()}`
    if (!cachePacking.has(keyPacking)) {
      cachePacking.set(keyPacking, await repo.resolverPackingPorTexto(cruda.packing, asociados?.map((a) => a.id)))
    }
    const resolucionPacking = cachePacking.get(keyPacking)!
    const packing = resolucionPacking.packing
    if (resolucionPacking.ambiguos.length > 0) {
      erroresFila.push(
        `Fila ${cruda.fila}: el Packing "${cruda.packing}" corresponde a varios packings (${resolucionPacking.ambiguos.join('; ')}) — use el código del packing${asociados ? '' : ' o asocie el packing al productor'}`,
      )
    } else if (!packing) {
      erroresFila.push(
        asociados
          ? `Fila ${cruda.fila}: el Packing "${cruda.packing}" no está asociado al productor "${productor!.descripcion}" — packings permitidos: ${asociados.map((a) => a.nombre).join(', ')}`
          : `Fila ${cruda.fila}: Packing "${cruda.packing}" no existe en el maestro`,
      )
    }

    if (erroresFila.length > 0) {
      errores.push(...erroresFila)
      continue
    }

    // Etapa 2 ya garantizó formato; acá solo falta el parseo final.
    const cajas = Number(cruda.cajas.replace(',', '.'))
    const e = especie!, v = variedad!, c = categoria!, cal = calibre!, art = articulo!, prod = productor!
    const pack = packing!
    filas.push({
      fila: cruda.fila,
      numeroPallet: cruda.numeroPallet,
      especieId: e.id,
      especieLabel: e.descripcion,
      variedadId: v.id,
      categoriaId: c.id,
      articuloId: art.id,
      calibreId: cal.id,
      calibreLabel: cal.descripcion,
      cajas,
      fechaEmbalaje: fechaParseada as Date,
      etiquetaId: etiquetaIdFinal!,
      etiquetaLabel: etiquetaResuelta?.descripcion ?? textoEtiqueta,
      packingId: pack.id,
      productorId: prod.id,
      predioId: productorYPredio?.predio?.id ?? null,
      comboLabel: `${e.descripcion} / ${v.descripcion} / ${c.descripcion} / ${art.descripcion}`,
      comboKey: `${e.id}-${v.id}-${c.id}-${art.id}`,
      notaCalidadId,
      notaCondicionId,
      completo,
    })
  }

  return { filas, errores }
}

// ─── Etapa 3b: agrupación en pallets (compras.md §4.5: un pallet puede tener varias líneas) ─

function agruparEnPallets(filas: FilaResuelta[]) {
  const porPallet = new Map<string, FilaResuelta[]>()
  for (const f of filas) {
    const arr = porPallet.get(f.numeroPallet) ?? []
    arr.push(f)
    porPallet.set(f.numeroPallet, arr)
  }

  const errores: string[] = []
  const pallets: Array<{
    numeroPallet: string
    productorId: number
    notaCalidadId: number | null
    notaCondicionId: number | null
    completo: boolean
    lineas: Array<{
      especieId: number
      variedadId: number
      categoriaId: number
      articuloId: number
      calibreId: number
      cajas: number
      fechaEmbalaje: Date
      etiquetaId: number
      packingId: number
      predioId: number | null
    }>
  }> = []

  for (const [numeroPallet, lineasDelPallet] of porPallet) {
    const productores = new Set(lineasDelPallet.map((l) => l.productorId))
    if (productores.size > 1) {
      errores.push(`Pallet "${numeroPallet}": trae más de un Productor distinto entre sus filas — un pallet debe tener un único productor`)
      continue
    }

    // Nota Calidad/Condición/Completo se guardan a nivel de Pallet completo
    // (compras.md §4.8) — si dos filas del mismo pallet traen valores no
    // vacíos distintos, es una inconsistencia de datos y se rechaza la
    // carga completa (decisión del usuario, 2026-09-02). Una celda vacía
    // (`null`) nunca cuenta como "distinta" de un valor presente.
    const notasCalidad = new Set(lineasDelPallet.map((l) => l.notaCalidadId).filter((v): v is number => v !== null))
    if (notasCalidad.size > 1) {
      errores.push(`Pallet "${numeroPallet}": trae más de una Nota de Calidad distinta entre sus filas`)
      continue
    }
    const notasCondicion = new Set(lineasDelPallet.map((l) => l.notaCondicionId).filter((v): v is number => v !== null))
    if (notasCondicion.size > 1) {
      errores.push(`Pallet "${numeroPallet}": trae más de una Nota de Condición distinta entre sus filas`)
      continue
    }
    const completos = new Set(lineasDelPallet.map((l) => l.completo).filter((v): v is boolean => v !== null))
    if (completos.size > 1) {
      errores.push(`Pallet "${numeroPallet}": trae valores distintos de Completo/Incompleto entre sus filas`)
      continue
    }

    pallets.push({
      numeroPallet,
      productorId: lineasDelPallet[0].productorId,
      notaCalidadId: notasCalidad.values().next().value ?? null,
      notaCondicionId: notasCondicion.values().next().value ?? null,
      completo: completos.values().next().value ?? false,
      lineas: lineasDelPallet.map((l) => ({
        especieId: l.especieId,
        variedadId: l.variedadId,
        categoriaId: l.categoriaId,
        articuloId: l.articuloId,
        calibreId: l.calibreId,
        cajas: l.cajas,
        fechaEmbalaje: l.fechaEmbalaje,
        etiquetaId: l.etiquetaId,
        packingId: l.packingId,
        predioId: l.predioId,
      })),
    })
  }

  return { pallets, errores }
}

// ─── Etapa 3c: comparación contra OC (compras.md §7.1/§7.2) ───────────────

// Chequeo optimista, sin lock — da feedback rápido al usuario en el caso
// común. No es la autoridad final: la Orden de Compra puede seguir
// editándose entre este chequeo y la transacción de creación de pallets, así
// que repo.crearPalletsYValidar vuelve a leer la OC y a comparar (misma
// función pura) bajo lock antes de confirmar (QA-RCV-007).
async function compararContraOc(ordenCompraId: number, filas: FilaResuelta[]) {
  const oc = await repo.getOrdenCompraConLineas(ordenCompraId)
  if (!oc) throw new ValidationError('La Orden de Compra de esta Recepción ya no existe')
  return compararLineasOcConExcel(oc.lineas, filas, await obtenerReglasCalce())
}

// ─── Etapa 3c-b: comparación contra el Instructivo (fruta de proceso) ─────
// Chequeo optimista, sin lock — igual que compararContraOc: da feedback
// rápido, pero no es la autoridad final. repo.crearPalletsYValidar vuelve a
// comparar bajo lock antes de confirmar. Devuelve ADVERTENCIAS, no errores
// (2026-09-02: Calidad ya no valida el Instructivo — ver
// procesarCargaExcel, que decide si abortar según si el usuario ya las
// aceptó).
async function compararContraInstructivo(filas: FilaResuelta[], instructivoIds: number[]): Promise<string[]> {
  const detalle = await repo.getDetalleInstructivos(instructivoIds)
  const filasParaComparar: FilaInstructivoParaComparar[] = filas.map((f) => ({
    numeroPallet: f.numeroPallet,
    especieId: f.especieId,
    variedadId: f.variedadId,
    categoriaId: f.categoriaId,
    articuloId: f.articuloId,
    calibreId: f.calibreId,
  }))
  return compararInstructivoConExcel(detalle, filasParaComparar, await obtenerReglasCalce())
}

// ─── Etapas 1 a 3 (comunes a la carga y a la validación en seco) ──────────

type TemplateLectura = NonNullable<RecepcionParaMotor['templateCarga']>

async function ejecutarEtapas1a3(recepcion: RecepcionParaMotor, buffer: Buffer, template: TemplateLectura) {
  const hoja = await cargarPrimeraHoja(buffer)

  // Etapa 1 — Template: columnas mapeadas que de verdad existen en el Excel.
  const { indicePorCampo, errores: erroresMapeo } = resolverMapeoColumnas(hoja, template)
  if (erroresMapeo.length > 0) {
    throw new ValidationError('Etapa 1 — El Template de Carga no coincide con este Excel', { diferencias: erroresMapeo })
  }

  // Modo de despacho RECEPCION (2026-12-20, empresas.md "Fase 2"): los datos
  // de despacho que la empresa marca como obligatorios deben venir mapeados en
  // el template y con valor en cada fila; se exigen al cargar la Recepción.
  const despacho = await obtenerConfigDespacho()
  const conDespacho = despacho.modo === 'RECEPCION'
  // FAS-MDE-004: la Recepción pudo tomar el template mixto cuando la empresa
  // estaba en modo RECEPCION; si el modo cambió, la carga se rechaza en vez de
  // descartar en silencio los datos de despacho.
  if (template.tipo === 'RECEPCION_DESPACHO' && !conDespacho) {
    throw new ValidationError(
      'El template Recepción + Despacho solo se usa en empresas que despachan sin Packing List; cambie el template de la Recepción',
    )
  }
  if (conDespacho) {
    const sinColumna = [...despacho.obligatorios].filter((d) => !indicePorCampo.has(d))
    if (sinColumna.length > 0) {
      throw new ValidationError('Etapa 1 — El Template de Carga no trae los datos de despacho obligatorios', {
        diferencias: sinColumna.map(
          (d) => `Falta la columna "${ETIQUETAS_DATO_DESPACHO[d]}": es obligatoria para esta empresa (use un template Recepción + Despacho)`,
        ),
      })
    }
  }

  const filasCrudas = leerFilasCrudas(hoja, template, indicePorCampo)

  // Etapa 2 — Filas: completas y con formato válido, sin tocar la BD.
  const erroresFilas = validarFilasCompletas(filasCrudas)
  if (conDespacho) {
    const valorDe: Record<DatoDespacho, (f: (typeof filasCrudas)[number]) => string> = {
      NUMERO_GUIA: (f) => f.numeroGuia,
      EMISOR_GUIA: (f) => f.emisorGuia,
      TERMOGRAFO: (f) => f.termografo,
      TEMPERATURA: (f) => f.temperatura,
    }
    for (const f of filasCrudas) {
      for (const d of despacho.obligatorios) {
        if (!valorDe[d](f).trim()) erroresFilas.push(`Fila ${f.fila}: falta ${ETIQUETAS_DATO_DESPACHO[d]} (obligatorio para esta empresa)`)
      }
    }
  }
  if (erroresFilas.length > 0) {
    throw new ValidationError('Etapa 2 — Hay filas incompletas o con datos inválidos', { diferencias: erroresFilas })
  }

  // Etapa 3 — Maestros: cada valor resuelve a un registro real, la
  // agrupación en pallets es consistente y (si hay OC) todo cuadra contra
  // sus líneas.
  // CSG compartido entre productores (2026-11-19): desempata el productor de
  // la OC (COMPRA) o de los Instructivos (PROCESO).
  const productoresEsperados = await repo.productoresEsperadosRecepcion(recepcion.ordenCompraId, recepcion.instructivoIds)
  const { filas, errores: erroresMaestros } = await resolverContraMaestros(filasCrudas, productoresEsperados)
  if (erroresMaestros.length > 0) {
    throw new ValidationError('Etapa 3 — Hay datos que no existen en los maestros', { diferencias: erroresMaestros })
  }

  const { pallets: palletsAgrupados, errores: erroresAgrupacion } = agruparEnPallets(filas)
  if (erroresAgrupacion.length > 0) {
    throw new ValidationError('Etapa 3 — Inconsistencias al agrupar los pallets', { diferencias: erroresAgrupacion })
  }

  // Datos de despacho por pallet (modo RECEPCION): misma resolución que el
  // Packing List — consistentes dentro del pallet; el Emisor debe ser un
  // productor esperado o la Planta de la Recepción (sin "emite la empresa":
  // en este modo no hay emisión de Guía).
  let pallets: Array<(typeof palletsAgrupados)[number] & Partial<Record<'numeroGuiaDespacho' | 'termografo', string>> & { emisorGuiaId?: number; temperatura?: number }> =
    palletsAgrupados
  if (conDespacho) {
    const entidades = await repo.getEntidadesEmisorRecepcion(recepcion.id, productoresEsperados)
    const { datosPorPallet, errores: erroresDespacho } = resolverDatosPorPallet(
      filasCrudas,
      entidades,
      () => false,
      (texto) => `el Emisor de la Guía "${texto}" no corresponde al productor ni a la Planta de la Recepción`,
    )
    if (erroresDespacho.length > 0) {
      throw new ValidationError('Etapa 3 — Datos de despacho inválidos', { diferencias: erroresDespacho })
    }
    const porNumero = new Map(datosPorPallet.map((d) => [d.numeroPallet, d]))
    pallets = palletsAgrupados.map((p) => {
      const d = porNumero.get(p.numeroPallet)
      if (!d) return p
      return {
        ...p,
        ...(d.numeroGuia !== undefined ? { numeroGuiaDespacho: d.numeroGuia } : {}),
        ...(d.emisorGuiaId !== undefined ? { emisorGuiaId: d.emisorGuiaId } : {}),
        ...(d.termografo !== undefined ? { termografo: d.termografo } : {}),
        ...(d.temperatura !== undefined ? { temperatura: d.temperatura } : {}),
      }
    })
  }
  return { filas, pallets }
}

// Advertencias aceptables (cantidades vs OC en COMPRA; características vs
// Instructivos en PROCESO). Los errores estructurales contra la OC abortan.
async function advertenciasDeReferencia(recepcion: RecepcionParaMotor, filas: FilaResuelta[]): Promise<string[]> {
  if (recepcion.origen === 'COMPRA' && recepcion.ordenCompraId) {
    const { advertencias, errores } = await compararContraOc(recepcion.ordenCompraId, filas)
    if (errores.length > 0) {
      throw new ValidationError('Etapa 3 — No coincide la OC con la carga', { diferencias: errores })
    }
    return advertencias
  }
  if (recepcion.origen === 'PROCESO') return compararContraInstructivo(filas, recepcion.instructivoIds)
  return []
}

function templateDeLaRecepcion(recepcion: RecepcionParaMotor, templateLectura?: TemplateLectura): TemplateLectura {
  // Carga asistida (2026-12-08): el Excel lo genera FAS con el Template de
  // sistema en memoria (fas-integracion.md §9.2); la Recepción conserva su
  // templateCargaId (o ninguno) — no se persiste otro.
  if (templateLectura) return templateLectura
  if (!recepcion.templateCargaId || !recepcion.templateCarga) {
    throw new ValidationError('Esta Recepción no tiene un Template de Carga asignado — selecciona uno antes de subir el Excel')
  }
  return recepcion.templateCarga
}

// ─── Validación en seco (carga asistida, fas-integracion.md §5.1/§9.2) ─────
// Etapas 1 a 3 sin insertar nada ni cambiar el estado de la Recepción. Los
// errores se lanzan igual que en la carga (ValidationError con `diferencias`);
// las advertencias se devuelven para que el usuario las acepte.
export async function validarCargaExcel(recepcion: RecepcionParaMotor, buffer: Buffer, templateLectura?: TemplateLectura) {
  const template = templateDeLaRecepcion(recepcion, templateLectura)
  const { filas, pallets } = await ejecutarEtapas1a3(recepcion, buffer, template)
  const advertencias = await advertenciasDeReferencia(recepcion, filas)
  return {
    advertencias,
    resumen: { pallets: pallets.length, cajas: filas.reduce((a, f) => a + f.cajas, 0) },
  }
}

// ─── Entrada principal ─────────────────────────────────────────────────────

export async function procesarCargaExcel(
  recepcion: RecepcionParaMotor,
  buffer: Buffer,
  opciones: { aceptarAdvertencias: boolean; userId: string; templateLectura?: TemplateLectura },
) {
  const template = templateDeLaRecepcion(recepcion, opciones.templateLectura)
  const { filas, pallets } = await ejecutarEtapas1a3(recepcion, buffer, template)

  // El origen se lee del valor ya persistido en la Recepción (fijado al
  // crearla, ver recepciones.repository.ts createRecepcion). COMPRA = con OC,
  // PROCESO = sin OC (2026-10-01: se eliminó CONSIGNACION).
  const origen = recepcion.origen

  if (origen === 'COMPRA' && recepcion.ordenCompraId) {
    const { advertencias, errores } = await compararContraOc(recepcion.ordenCompraId, filas)
    // Estructurales (calibre fuera de lista, fruta no en la OC) → siempre abortan.
    if (errores.length > 0) {
      throw new ValidationError('Etapa 3 — No coincide la OC con la carga', { diferencias: errores })
    }
    // Cantidades (pallets/cajas de más o de menos) → advertencia aceptable:
    // "recepcionar cantidades distintas a la OC" (2026-10-26). Se avisa y, si el
    // usuario acepta, se recepciona igual (mismo flujo que PROCESO).
    if (!opciones.aceptarAdvertencias && advertencias.length > 0) {
      throw new ValidationError('La carga tiene diferencias de cantidad con la Orden de Compra', { advertencias })
    }
  }

  if (origen === 'PROCESO' && !opciones.aceptarAdvertencias) {
    const advertencias = await compararContraInstructivo(filas, recepcion.instructivoIds)
    if (advertencias.length > 0) {
      throw new ValidationError('La carga no coincide con los Instructivos de Embalaje seleccionados', { advertencias })
    }
  }

  // Etapa 4 — Inserción: todo cuadró, se cargan los pallets. `filas` viaja
  // también para que repo.crearPalletsYValidar pueda re-hacer la
  // comparación contra OC bajo lock, contra una lectura fresca (QA-RCV-007)
  // — el chequeo optimista de arriba no es la autoridad final.
  // `recepcion.templateCargaId` viaja también — IMPQ-RCV-001 (ronda 2): las
  // Etapas 1-3 (incluido el mapeo de columnas de esta misma llamada) corren
  // FUERA del lock, con el template leído al inicio de subirAdjunto(). Si un
  // PATCH concurrente cambia el template de la Recepción antes de que esta
  // carga tome el lock, el Excel ya se mapeó con el template viejo — crear
  // pallets igual dejaría la Recepción persistida con OTRO template al que
  // realmente se usó para leer el archivo, sin trazabilidad. Se aborta y se
  // pide reintentar en vez de eso.
  const recepcionActualizada = await repo.crearPalletsYValidar(
    recepcion.id,
    origen,
    recepcion.ordenCompraId,
    recepcion.instructivoIds,
    recepcion.templateCargaId,
    filas,
    pallets,
    opciones,
  )
  return {
    recepcion: recepcionActualizada,
    resumen: { pallets: pallets.length, cajas: filas.reduce((a, f) => a + f.cajas, 0) },
  }
}
