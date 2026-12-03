// Prellenado del formato base del Packing List (2026-11-30) — análogo al
// formato guiado por OC de la Recepción (recepciones.service.ts
// construirGuiaOc). Desde 2026-12-03 no se prellenan filas por pallet: ver
// construirGuiaFormatoPackingList.
//
// Puro (sin BD) a propósito: se testea solo. Los textos son los que el
// cargador (embarques.packing-list.motor.ts) vuelve a resolver contra los
// maestros, mismo criterio que la Recepción: descripción del maestro para
// especie/variedad/categoría/calibre/etiqueta, CÓDIGO para el artículo y
// "código CSG - Nombre CSG" para el productor (findProductorYPredioByTexto
// matchea por el CSG, desempatando por el productor del pallet).
export interface PalletParaFormatoPackingList {
  numeroPallet: string
  numeroGuiaDespacho: string | null
  guiaEmitidaPorAgrosan: boolean
  termografo: string | null
  // Decimal de Prisma o número — se normaliza con Number().
  temperatura: { toString(): string } | number | null
  emisorGuia: { codigo: string; razonSocial: string } | null
  productor: { codigo: string; predios: Array<{ codigoCsg: string | null; nombreCsg: string | null }> }
  lineas: Array<{
    cajas: number
    fechaEmbalaje: Date | null
    especie: { descripcion: string }
    variedad: { descripcion: string }
    categoria: { descripcion: string }
    calibre: { descripcion: string }
    articulo: { codigo: string }
    etiqueta: { descripcion: string } | null
    predio: { codigoCsg: string | null; nombreCsg: string | null } | null
  }>
}

function textoCsg(p: { codigoCsg: string | null; nombreCsg: string | null }): string | null {
  const csg = p.codigoCsg?.trim()
  if (!csg) return null
  const nombre = p.nombreCsg?.trim()
  return nombre ? `${csg} - ${nombre}` : csg
}

// Productor de la línea: el Predio de origen (CSG cargado en la Recepción); si
// la línea no lo tiene (cargas anteriores al 2026-11-13), el primer predio con
// CSG del productor del pallet; si tampoco hay, el código de la Entidad (el
// cargador también acepta el match directo contra la Entidad).
function textoProductor(
  linea: PalletParaFormatoPackingList['lineas'][number],
  productor: PalletParaFormatoPackingList['productor'],
): string {
  if (linea.predio) {
    const t = textoCsg(linea.predio)
    if (t) return t
  }
  for (const p of productor.predios) {
    const t = textoCsg(p)
    if (t) return t
  }
  return productor.codigo
}

// Guía del formato base (2026-12-03): YA NO se prellena una fila por línea de
// pallet. N° de pallet, cajas y fecha de embalaje quedan en blanco (los
// completa el usuario con lo que realmente se despacha). Para especie,
// variedad, categoría, calibre, artículo, productor y etiqueta se toman los
// valores distintos de los pallets reservados: si hay uno solo se precarga en
// todas las filas; si hay varios, la celda queda vacía con un dropdown que solo
// permite esos valores. Termógrafo, temperatura y N° de guía quedan vacíos.
export const CAMPOS_GUIA_PACKING_LIST = [
  'ESPECIE', 'VARIEDAD', 'CATEGORIA', 'CALIBRE', 'ARTICULO', 'PRODUCTOR', 'ETIQUETA',
] as const

export interface GuiaCampoPackingList {
  precarga?: string
  opciones?: string[]
}

function valoresLinea(
  l: PalletParaFormatoPackingList['lineas'][number],
  productor: PalletParaFormatoPackingList['productor'],
): Record<(typeof CAMPOS_GUIA_PACKING_LIST)[number], string | null> {
  return {
    ESPECIE: l.especie.descripcion,
    VARIEDAD: l.variedad.descripcion,
    CATEGORIA: l.categoria.descripcion,
    CALIBRE: l.calibre.descripcion,
    ARTICULO: l.articulo.codigo,
    PRODUCTOR: textoProductor(l, productor),
    ETIQUETA: l.etiqueta?.descripcion ?? null,
  }
}

export function construirGuiaFormatoPackingList(
  pallets: PalletParaFormatoPackingList[],
): { lineas: number; guia: Record<string, GuiaCampoPackingList> } {
  const distintos = new Map<string, Set<string>>(CAMPOS_GUIA_PACKING_LIST.map((c) => [c, new Set<string>()]))
  let lineas = 0
  for (const p of pallets) {
    for (const l of p.lineas) {
      lineas += 1
      for (const [campo, valor] of Object.entries(valoresLinea(l, p.productor))) {
        const v = valor?.trim()
        if (v) distintos.get(campo)!.add(v)
      }
    }
  }
  const guia: Record<string, GuiaCampoPackingList> = {}
  for (const [campo, set] of distintos) {
    const valores = [...set].sort((a, b) => a.localeCompare(b, 'es'))
    if (valores.length === 1) guia[campo] = { precarga: valores[0] }
    else if (valores.length > 1) guia[campo] = { opciones: valores }
  }
  return { lineas, guia }
}
