// Prellenado del formato base del Packing List (2026-11-30) — análogo al
// formato guiado por OC de la Recepción (recepciones.service.ts
// construirGuiaOc): el Excel que se descarga desde el Embarque trae una fila
// por línea de pallet reservado con lo que el sistema ya conoce, y deja vacío
// lo que debe completar el usuario (N° de guía, emisor, termógrafo,
// temperatura… salvo que el pallet ya los tenga de una carga anterior).
//
// Puro (sin BD) a propósito: se testea solo. Los textos son los que el
// cargador (embarques.packing-list.motor.ts) vuelve a resolver contra los
// maestros, mismo criterio que la Recepción: descripción del maestro para
// especie/variedad/categoría/calibre/etiqueta, CÓDIGO para el artículo y
// "código CSG - Nombre CSG" para el productor (findProductorYPredioByTexto
// matchea por el CSG, desempatando por el productor del pallet).
import type { ValorCeldaFormato } from '../../config/templates-carga/templates-carga.excel.js'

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

// Emisor de la Guía ya registrado en el pallet (de una carga anterior), con el
// mismo texto que ofrece el dropdown: "código - razón social" o el nombre de la
// empresa cuando la guía la emite la empresa.
function textoEmisor(p: PalletParaFormatoPackingList, etiquetaEmpresa: string): string | null {
  if (p.guiaEmitidaPorAgrosan) return etiquetaEmpresa
  if (p.emisorGuia) return `${p.emisorGuia.codigo} - ${p.emisorGuia.razonSocial}`
  return null
}

function numeroTemperatura(t: PalletParaFormatoPackingList['temperatura']): number | null {
  if (t == null) return null
  const n = Number(t.toString())
  return Number.isFinite(n) ? n : null
}

// Una fila por línea de pallet, por `campo` del Template PACKING_LIST.
export function construirFilasFormatoPackingList(
  pallets: PalletParaFormatoPackingList[],
  etiquetaEmpresa: string,
): Array<Record<string, ValorCeldaFormato>> {
  const filas: Array<Record<string, ValorCeldaFormato>> = []
  for (const p of pallets) {
    const emisor = textoEmisor(p, etiquetaEmpresa)
    const temperatura = numeroTemperatura(p.temperatura)
    for (const l of p.lineas) {
      filas.push({
        NUMERO_PALLET: p.numeroPallet,
        ESPECIE: l.especie.descripcion,
        VARIEDAD: l.variedad.descripcion,
        CATEGORIA: l.categoria.descripcion,
        CALIBRE: l.calibre.descripcion,
        ARTICULO: l.articulo.codigo,
        CAJAS: l.cajas,
        PRODUCTOR: textoProductor(l, p.productor),
        ETIQUETA: l.etiqueta?.descripcion ?? null,
        FECHA_EMBALAJE: l.fechaEmbalaje,
        // Datos por pallet: solo si ya existen (carga anterior); si no, quedan
        // vacíos para que el usuario los complete.
        TERMOGRAFO: p.termografo?.trim() || null,
        TEMPERATURA: temperatura,
        NUMERO_GUIA: p.guiaEmitidaPorAgrosan ? null : p.numeroGuiaDespacho?.trim() || null,
        EMISOR_GUIA: emisor,
      })
    }
  }
  return filas
}
