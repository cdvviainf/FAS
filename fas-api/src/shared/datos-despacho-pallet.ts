// Datos de despacho por pallet (N° de guía, emisor, termógrafo, temperatura).
// Extraído de embarques.packing-list.motor.ts (2026-12-20) para compartirlo con
// la Recepción en modo de despacho RECEPCION (template RECEPCION_DESPACHO,
// Docs/empresas.md "Fase 2"). Lógica pura, sin BD.

/** Rango válido de temperatura del pallet (°C). */
export const TEMPERATURA_MIN = -50
export const TEMPERATURA_MAX = 50

/** Mínimo que necesita la resolución: una fila con N° de pallet y los 4 textos. */
export interface FilaDatosDespacho {
  numeroPallet: string
  numeroGuia: string
  emisorGuia: string
  termografo: string
  temperatura: string
}

// Entidad candidata a "Emisor de la Guía" — productor/planta del embarque.
export interface EntidadEmisorEmbarque {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string
  // Textos adicionales que también identifican a esta entidad como emisor
  // (2026-11-24): código/razón social/nombre de fantasía de la empresa activa
  // cuando la empresa actúa como tercero (emiteGuiaDespachoSistema=false).
  alias?: string[]
}

// Mensaje específico cuando el Emisor no calza con ninguna entidad (ej. es la
// empresa como tercero pero no existe la Entidad con su RUT). null = genérico.
export type MensajeEmisorNoEncontrado = (texto: string) => string | null

// Datos capturados por pallet en la reconciliación del Packing List.
export interface DatoPalletReconciliado {
  numeroPallet: string
  numeroGuia?: string
  emisorGuiaId?: number
  // Pallet cuyo Emisor de la Guía es "Agrosan" (la empresa exportadora): la guía
  // la emitirá Agrosan — queda sin emisorGuiaId ni N° de guía (pendiente).
  guiaEmitidaPorAgrosan?: boolean
  termografo?: string
  temperatura?: number
}

// Predicado: ¿el texto del Emisor de la Guía corresponde a "Agrosan" (la empresa
// activa)? Lo arma el service a partir del código/razón social de la empresa.
export type EsAgrosanEmisor = (texto: string) => boolean

// ─── Datos por pallet (guía 2026-10-23; termógrafo/temperatura 2026-10-25) ───
// Resuelve, para cada pallet, los datos declarados en el Excel: N° de guía,
// emisor (acotado a los productores/plantas del embarque), termógrafo y
// temperatura. Todas las columnas son opcionales (celda vacía = no se declara).
// Dentro de un mismo pallet deben ser consistentes: si distintas filas traen
// valores distintos de una misma columna, es discrepancia (ese pallet no se
// persiste). Cada columna es independiente: `undefined` = NO declarada (no se
// toca el valor existente del pallet); un valor = declarada. Nunca se escribe
// null implícito por una celda vacía (QA-APL-003).
export function resolverDatosPorPallet(
  filas: FilaDatosDespacho[],
  entidadesEmisor: EntidadEmisorEmbarque[],
  esAgrosan: EsAgrosanEmisor,
  mensajeNoEncontrado: MensajeEmisorNoEncontrado,
): { datosPorPallet: DatoPalletReconciliado[]; errores: string[] } {
  const errores: string[] = []

  const norm = (s: string) => s.trim().toLowerCase()
  // "código - nombre" (formato del dropdown) o solo el código/nombre.
  const codigoAntes = (s: string) => (s.includes(' - ') ? s.split(' - ')[0] : s).trim().toLowerCase()
  const matchEmisor = (texto: string): EntidadEmisorEmbarque | null => {
    const t = norm(texto)
    const tc = codigoAntes(texto)
    return (
      entidadesEmisor.find(
        (e) =>
          norm(e.codigo) === tc || norm(e.codigo) === t || norm(e.descripcion) === t || norm(e.razonSocial) === t ||
          (e.alias ?? []).some((a) => norm(a) === t || norm(a) === tc),
      ) ?? null
    )
  }

  // Valores distintos no vacíos de una columna dentro del pallet.
  const distintos = (filasPallet: FilaDatosDespacho[], get: (f: FilaDatosDespacho) => string) =>
    new Set(filasPallet.map((f) => (get(f) ?? '').trim()).filter(Boolean))

  // Agrupar las filas por pallet para exigir consistencia dentro del pallet.
  const porPallet = new Map<string, FilaDatosDespacho[]>()
  for (const f of filas) {
    const arr = porPallet.get(f.numeroPallet) ?? []
    arr.push(f)
    porPallet.set(f.numeroPallet, arr)
  }

  const datosPorPallet: DatoPalletReconciliado[] = []

  for (const [numeroPallet, filasPallet] of porPallet) {
    const numerosGuia = distintos(filasPallet, (f) => f.numeroGuia)
    const emisoresTexto = distintos(filasPallet, (f) => f.emisorGuia)
    const termografosPallet = distintos(filasPallet, (f) => f.termografo)
    const temperaturasTexto = distintos(filasPallet, (f) => f.temperatura)

    if (
      numerosGuia.size === 0 && emisoresTexto.size === 0 &&
      termografosPallet.size === 0 && temperaturasTexto.size === 0
    ) continue // pallet sin ningún dato declarado

    // Consistencia: una sola columna con valor único por pallet.
    let inconsistente = false
    const exigirUnico = (set: Set<string>, etiqueta: string) => {
      if (set.size > 1) {
        errores.push(`Pallet "${numeroPallet}": el Packing List trae ${etiqueta} distintos en sus filas (${[...set].join(', ')})`)
        inconsistente = true
      }
    }
    exigirUnico(numerosGuia, 'N° de Guía')
    exigirUnico(emisoresTexto, 'Emisores de la Guía')
    exigirUnico(termografosPallet, 'Termógrafos')
    exigirUnico(temperaturasTexto, 'Temperaturas')
    if (inconsistente) continue

    let emisorGuiaId: number | undefined
    let guiaEmitidaPorAgrosan = false
    if (emisoresTexto.size === 1) {
      const texto = [...emisoresTexto][0]
      if (esAgrosan(texto)) {
        // La guía la emite Agrosan (la empresa): sin emisor-entidad ni N° de guía.
        guiaEmitidaPorAgrosan = true
      } else {
        const emisor = matchEmisor(texto)
        if (!emisor) {
          errores.push(
            `Pallet "${numeroPallet}": ` +
              (mensajeNoEncontrado(texto) ??
                `el Emisor de la Guía "${texto}" no corresponde a un productor, planta del Embarque ni a la empresa`),
          )
          continue
        }
        emisorGuiaId = emisor.id
      }
    }

    let temperatura: number | undefined
    if (temperaturasTexto.size === 1) {
      // Acepta coma o punto decimal (ej. "0,5" o "-0.5").
      const n = Number([...temperaturasTexto][0].replace(',', '.'))
      // Rango (2026-12-20, decisión del usuario): -50 a 50 °C, igual que en
      // Edición de Stock (la columna es Decimal(5,2)).
      if (!Number.isFinite(n) || n < TEMPERATURA_MIN || n > TEMPERATURA_MAX) {
        errores.push(
          `Pallet "${numeroPallet}": la Temperatura "${[...temperaturasTexto][0]}" no es un número válido entre ${TEMPERATURA_MIN} y ${TEMPERATURA_MAX} °C`,
        )
        continue
      }
      temperatura = n
    }

    // Solo se incluye lo declarado: columna vacía → undefined → no se toca.
    datosPorPallet.push({
      numeroPallet,
      numeroGuia: numerosGuia.size === 1 ? [...numerosGuia][0] : undefined,
      emisorGuiaId,
      guiaEmitidaPorAgrosan: guiaEmitidaPorAgrosan || undefined,
      termografo: termografosPallet.size === 1 ? [...termografosPallet][0] : undefined,
      temperatura,
    })
  }

  return { datosPorPallet, errores }
}

