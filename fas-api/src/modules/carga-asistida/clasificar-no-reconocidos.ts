import type { FilaFeedback, MensajeValidacion, Resultado } from '@agtechlive/data-norm'
import * as recepcionesRepo from '../compras/recepciones/recepciones.repository.js'
import { obtenerReglasCalce } from '../config/empresas/reglas-calce.js'
import { campoActivo } from '../../shared/reglas-calce.js'
import type { ReferenciaParaValores } from './carga-asistida.repository.js'
import { PERFIL_RECEPCION_CAMPOS, CAMPOS_CODIGO } from './perfil-recepcion.js'
import { CAMPOS_DE_REFERENCIA, permitidosDeReferencia } from './valores-validos.js'

// Clasificación de lo leído y no reconocido (Docs/carga-asistida/
// fas-integracion.md §5.1.c, 2026-12-09). Cuando DataNorm leyó un texto en una
// celda CODIGO pero no lo pudo asociar a un valor válido, la celda llega vacía
// a la validación y el motor solo diría "falta". Acá FAS busca lo leído en sus
// maestros completos y dice POR QUÉ no se reconoció, con un prefijo estable:
//
//   "No coincide con la OC …: …"          existe en el maestro, pero la OC (o los
//                                          Instructivos) no lo permite;
//   "No existe en el maestro: …"          no existe en FAS;
//   "Revisar: …"                           existe y está permitido (p. ej. por un
//                                          código equivalente que DataNorm no
//                                          conoce): basta elegirlo en la celda.
//
// Campos obligatorios → errores (la celda vacía bloquea igual). Opcionales
// (notas, etiqueta) → advertencias: si se deja vacía, el dato leído se pierde.

/** Por fila del resultado de la extracción (`origen`): campo → texto leído y no reconocido. */
export type Lecturas = Map<number, Record<string, string>>

const OPCIONALES = new Set(PERFIL_RECEPCION_CAMPOS.filter((c) => !c.obligatorio).map((c) => c.clave))
const ETIQUETA_CAMPO = new Map(PERFIL_RECEPCION_CAMPOS.map((c) => [c.clave, c.etiqueta]))
const POR_ESPECIE = new Set(['VARIEDAD', 'CATEGORIA', 'CALIBRE'])
const DE_REFERENCIA = new Set<string>(CAMPOS_DE_REFERENCIA)
const MAX_PERMITIDOS_EN_MENSAJE = 12

const vacio = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

/** Celdas CODIGO del resultado de la extracción con texto leído y sin valor reconocido. */
export function lecturasDeResultado(resultado: Pick<Resultado, 'filas'>): Lecturas {
  const lecturas: Lecturas = new Map()
  resultado.filas.forEach((fila, origen) => {
    const deLaFila: Record<string, string> = {}
    for (const campo of CAMPOS_CODIGO) {
      const celda = fila[campo]
      const texto = celda?.textoOriginal?.trim()
      if (celda && vacio(celda.valor) && texto) deLaFila[campo] = texto
    }
    if (Object.keys(deLaFila).length > 0) lecturas.set(origen, deLaFila)
  })
  return lecturas
}

type Encontrado = { id: number; codigo: string; descripcion: string } | null

export interface ContextoClasificacion {
  referencia: ReferenciaParaValores | null
  productoresEsperados: number[]
}

function nombreReferencia(ref: ReferenciaParaValores | null): string {
  if (!ref) return 'la referencia de la Recepción'
  return ref.tipo === 'OC' ? `la OC ${ref.nombre}` : ref.nombre.startsWith('Instructivos') ? `los ${ref.nombre}` : `el ${ref.nombre}`
}

function listaCorta(registros: { descripcion: string }[]): string {
  const nombres = registros.map((r) => r.descripcion)
  if (nombres.length === 0) return 'ninguno'
  return nombres.length > MAX_PERMITIDOS_EN_MENSAJE
    ? `${nombres.slice(0, MAX_PERMITIDOS_EN_MENSAJE).join(', ')} y ${nombres.length - MAX_PERMITIDOS_EN_MENSAJE} más`
    : nombres.join(', ')
}

async function buscarEnMaestro(campo: string, texto: string, especieId: number | null): Promise<Encontrado> {
  switch (campo) {
    case 'ESPECIE':
      return recepcionesRepo.findEspecieByTexto(texto)
    case 'VARIEDAD':
      return especieId == null ? null : recepcionesRepo.findVariedadByTexto(especieId, texto)
    case 'CATEGORIA':
      return especieId == null ? null : recepcionesRepo.findCategoriaByTexto(especieId, texto)
    case 'CALIBRE':
      return especieId == null ? null : recepcionesRepo.findCalibreByTexto(especieId, texto)
    case 'ARTICULO':
      return recepcionesRepo.findArticuloByTexto(texto)
    case 'ETIQUETA':
      return recepcionesRepo.findEtiquetaByTexto(texto)
    case 'NOTA_CALIDAD':
      return recepcionesRepo.findNotaCalidadByTexto(texto)
    case 'NOTA_CONDICION':
      return recepcionesRepo.findNotaCondicionByTexto(texto)
    case 'PACKING':
      return (await recepcionesRepo.resolverPackingPorTexto(texto)).packing
    default:
      return null
  }
}

export async function clasificarNoReconocidos(
  filas: FilaFeedback[],
  lecturas: Lecturas,
  ctx: ContextoClasificacion,
): Promise<{ errores: MensajeValidacion[]; advertencias: MensajeValidacion[] }> {
  const errores: MensajeValidacion[] = []
  const advertencias: MensajeValidacion[] = []
  if (lecturas.size === 0) return { errores, advertencias }

  const cache = new Map<string, Promise<unknown>>()
  const memo = <T>(clave: string, f: () => Promise<T>): Promise<T> => {
    if (!cache.has(clave)) cache.set(clave, f())
    return cache.get(clave) as Promise<T>
  }
  // Reglas por empresa (2026-12-20): sin PACKING_PRODUCTOR.PACKING activo el
  // Packing no se restringe por asociación (cualquiera que exista es correcto).
  const validarPackingAsociado = campoActivo(await obtenerReglasCalce(), 'PACKING_PRODUCTOR', 'PACKING')
  const lineas = ctx.referencia?.lineas ?? []
  const refTexto = nombreReferencia(ctx.referencia)
  const prefijoNoCoincide = `No coincide con ${refTexto}`

  for (const [indice, fila] of filas.entries()) {
    if (fila.origen === null) continue
    const leidas = lecturas.get(fila.origen)
    if (!leidas) continue

    // Especie de la fila: la elegida o, si no, la leída (para acotar variedad/categoría/calibre).
    let especieId: number | null | undefined
    const especieDeFila = async () => {
      if (especieId !== undefined) return especieId
      const texto = !vacio(fila.valores.ESPECIE) ? String(fila.valores.ESPECIE) : leidas.ESPECIE
      const especie = texto ? await memo(`ESPECIE|${texto}`, () => recepcionesRepo.findEspecieByTexto(texto)) : null
      especieId = especie?.id ?? null
      return especieId
    }

    // Productor de la fila (para los packings asociados): el del predio (CSG)
    // elegido o leído, o el único productor esperado → `determinado`. Si no se
    // determina (varios esperados), `asociados` es la unión de los esperados y
    // solo sirve para descartar un packing que no es de ninguno (FAS-PDN-QA-R1-002).
    // `asociados` null = sin restricción (el productor —o alguno de los
    // esperados, si no se determinó— no tiene asociaciones).
    let productorFila:
      | { determinado: boolean; nombre: string | null; asociados: { id: number; nombre: string }[] | null }
      | undefined
    const productorDeFila = async () => {
      if (productorFila) return productorFila
      if (!validarPackingAsociado) return (productorFila = { determinado: true, nombre: null, asociados: null })
      const csg = !vacio(fila.valores.PRODUCTOR) ? String(fila.valores.PRODUCTOR) : leidas.PRODUCTOR
      const r = csg ? await memo(`PRODUCTOR|${csg}`, () => recepcionesRepo.findProductorYPredioByTexto(csg, ctx.productoresEsperados)) : null
      const delPredio = r && r.ambiguos.length === 0 && r.productor && ctx.productoresEsperados.includes(r.productor.id) ? r.productor : null
      const ids = delPredio ? [delPredio.id] : ctx.productoresEsperados
      const mapa = await memo(`ASOCIADOS|${ids.join(',')}`, () => recepcionesRepo.getPackingsAsociadosPorProductor(ids))
      const todosTienen = ids.length > 0 && ids.every((id) => (mapa.get(id)?.length ?? 0) > 0)
      const asociados = todosTienen ? [...new Map(ids.flatMap((id) => mapa.get(id)!).map((a) => [a.id, a])).values()] : null
      productorFila = { determinado: ids.length === 1, nombre: delPredio?.descripcion ?? null, asociados }
      return productorFila
    }

    for (const campo of CAMPOS_CODIGO) {
      const texto = leidas[campo]
      if (!texto || !vacio(fila.valores[campo])) continue
      const destino = OPCIONALES.has(campo) ? advertencias : errores
      const etiqueta = ETIQUETA_CAMPO.get(campo) ?? campo
      const sufijoOpcional = OPCIONALES.has(campo) ? ' Si la deja vacía, se carga sin este dato.' : ''
      const agregar = (mensaje: string) => destino.push({ fila: indice, campo, mensaje: `${mensaje}${sufijoOpcional}` })

      if (campo === 'PRODUCTOR') {
        const r = await memo(`PRODUCTOR|${texto}`, () => recepcionesRepo.findProductorYPredioByTexto(texto, ctx.productoresEsperados))
        if (!r) {
          agregar(`No existe en el maestro: ${etiqueta} «${texto}» no corresponde a ningún predio ni productor.`)
        } else if (r.ambiguos.length > 0) {
          agregar(`${prefijoNoCoincide}: el CSG «${texto}» está en predios de varios productores (${r.ambiguos.join(', ')}).`)
        } else if (r.productor && !ctx.productoresEsperados.includes(r.productor.id)) {
          agregar(`${prefijoNoCoincide}: «${texto}» es de ${r.productor.descripcion}, que no es productor de ${refTexto}.`)
        } else if (r.predio) {
          agregar(`Revisar: el CSG «${texto}» corresponde al predio ${r.predio.nombreCsg || r.predio.descripcion || r.predio.codigoCsg} de ${r.productor!.descripcion}: elíjalo en la celda.`)
        } else {
          agregar(`Revisar: «${texto}» es el productor ${r.productor!.descripcion}, pero la columna debe identificar el predio (CSG): elija el predio en la celda.`)
        }
        continue
      }

      // Packing (2026-12-18, regla del usuario para DataNorm): 1) se busca en
      // el maestro; 2) si el Productor de la fila tiene packings asociados, el
      // encontrado debe estar entre ellos — si no, "existe pero no está
      // asociado"; 3) sin asociados, cualquiera es correcto. Un CSP repetido se
      // desempata con los asociados; si aún es ambiguo, se informa (nunca se
      // elige uno al azar, FAS-PVC-QA-R3-001).
      if (campo === 'PACKING') {
        const prod = await productorDeFila()
        const asociados = prod.asociados
        let r = await memo(`PACKING|*|${texto}`, () => recepcionesRepo.resolverPackingPorTexto(texto))
        if (r.ambiguos.length > 0 && asociados) {
          const ids = asociados.map((a) => a.id)
          const acotado = await memo(`PACKING|${ids.join(',')}|${texto}`, () => recepcionesRepo.resolverPackingPorTexto(texto, ids))
          if (!acotado.packing && acotado.ambiguos.length === 0) {
            // Ningún coincidente está asociado (FAS-PDN-QA-R2-003).
            const aQuien = prod.determinado ? `al productor${prod.nombre ? ` ${prod.nombre}` : ''}` : 'a los productores de la Recepción'
            agregar(
              `${prefijoNoCoincide}: ${etiqueta} «${texto}» existe en el maestro (varios packings: ${r.ambiguos.join(', ')}), pero ninguno está asociado ${aQuien}. Permitidos: ${listaCorta(asociados.map((a) => ({ descripcion: a.nombre })))}.`,
            )
            continue
          }
          r = acotado
        }
        if (r.ambiguos.length > 0) {
          agregar(`Revisar: ${etiqueta} «${texto}» corresponde a varios packings (${r.ambiguos.join(', ')}): elija el packing en la celda.`)
          continue
        }
        if (!r.packing) {
          agregar(`No existe en el maestro: ${etiqueta} «${texto}».`)
          continue
        }
        if (asociados && !asociados.some((a) => a.id === r.packing!.id)) {
          const aQuien = prod.determinado ? `al productor${prod.nombre ? ` ${prod.nombre}` : ''}` : 'a los productores de la Recepción'
          agregar(
            `${prefijoNoCoincide}: ${etiqueta} «${texto}» (${r.packing.descripcion}) existe en el maestro, pero no está asociado ${aQuien}. Permitidos: ${listaCorta(asociados.map((a) => ({ descripcion: a.nombre })))}.`,
          )
          continue
        }
        if (asociados && !prod.determinado) {
          agregar(`Revisar: ${etiqueta} «${texto}» corresponde a «${r.packing.descripcion}» (${r.packing.codigo}), pero no se sabe de qué productor es la fila: complete primero el Predio (CSG) de la fila para validar el packing.`)
          continue
        }
        agregar(`Revisar: ${etiqueta} «${texto}» corresponde a «${r.packing.descripcion}» (${r.packing.codigo}): elíjalo en la celda.`)
        continue
      }

      let idEspecie: number | null = null
      if (POR_ESPECIE.has(campo)) {
        idEspecie = await especieDeFila()
        if (idEspecie == null) {
          agregar(`Revisar: ${etiqueta} «${texto}» no se puede verificar sin la Especie de la fila: complete primero la Especie.`)
          continue
        }
      }
      const encontrado = await memo(`${campo}|${idEspecie ?? ''}|${texto}`, () => buscarEnMaestro(campo, texto, idEspecie))
      if (!encontrado) {
        agregar(`No existe en el maestro: ${etiqueta} «${texto}»${POR_ESPECIE.has(campo) ? ' (para la especie de la fila)' : ''}.`)
        continue
      }
      if (DE_REFERENCIA.has(campo) && lineas.length > 0) {
        const permitidos = permitidosDeReferencia(lineas, campo, POR_ESPECIE.has(campo) ? idEspecie! : undefined)
        if (!permitidos.some((p) => p.id === encontrado.id)) {
          agregar(
            `${prefijoNoCoincide}: ${etiqueta} «${texto}» (${encontrado.descripcion}) existe en el maestro, pero no está en ${refTexto}. Permitidos: ${listaCorta(permitidos)}.`,
          )
          continue
        }
      }
      agregar(`Revisar: ${etiqueta} «${texto}» corresponde a «${encontrado.descripcion}» (${encontrado.codigo}): elíjalo en la celda.`)
    }
  }
  return { errores, advertencias }
}
