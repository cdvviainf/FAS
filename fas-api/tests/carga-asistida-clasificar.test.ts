import { beforeEach, describe, expect, it, vi } from 'vitest'

// Clasificación de lo leído y no reconocido (fas-integracion.md §5.1.c): el
// repositorio de Recepciones se simula — solo importa la decisión.

const especies = [{ id: 1, codigo: 'CER', descripcion: 'Cereza' }]
const variedades = [
  { id: 10, codigo: 'LAP', descripcion: 'Lapins', especieId: 1 },
  { id: 11, codigo: 'SAN', descripcion: 'Santina', especieId: 1 },
]
const resolucionesPacking = new Map<string, { packing: { id: number; codigo: string; descripcion: string } | null; ambiguos: string[] }>()

vi.mock('../src/modules/compras/recepciones/recepciones.repository.js', () => {
  const porTexto = <T extends { codigo: string; descripcion: string }>(xs: T[], t: string) =>
    xs.find((x) => x.codigo.toUpperCase() === t.toUpperCase() || x.descripcion.toUpperCase() === t.toUpperCase()) ?? null
  return {
    findEspecieByTexto: vi.fn(async (t: string) => porTexto(especies, t)),
    findVariedadByTexto: vi.fn(async (especieId: number, t: string) => porTexto(variedades.filter((v) => v.especieId === especieId), t)),
    findCategoriaByTexto: vi.fn(async () => null),
    findCalibreByTexto: vi.fn(async () => null),
    findArticuloByTexto: vi.fn(async () => null),
    findEtiquetaByTexto: vi.fn(async () => null),
    findNotaCalidadByTexto: vi.fn(async () => null),
    findNotaCondicionByTexto: vi.fn(async () => null),
    resolverPackingPorTexto: vi.fn(async (t: string) => resolucionesPacking.get(t) ?? { packing: null, ambiguos: [] }),
    findProductorYPredioByTexto: vi.fn(async (t: string) =>
      t === '999'
        ? { productor: { id: 77, descripcion: 'Otro Productor' }, predio: { codigoCsg: '999', nombreCsg: 'Fundo Otro', descripcion: null }, ambiguos: [] }
        : null,
    ),
  }
})

const { clasificarNoReconocidos, lecturasDeResultado } = await import('../src/modules/carga-asistida/clasificar-no-reconocidos.js')

const linea = {
  especie: especies[0]!,
  variedad: { id: 10, codigo: 'LAP', descripcion: 'Lapins' },
  categoria: null,
  articulo: null,
  etiqueta: null,
  calibres: [],
}
const referenciaOc = { tipo: 'OC' as const, nombre: 'OC-2026-0012', lineas: [linea] }

function fila(origen: number | null, valores: Record<string, string | null>) {
  return { origen, valores }
}

describe('lecturasDeResultado', () => {
  it('toma solo celdas CODIGO sin valor y con texto leído', () => {
    const lecturas = lecturasDeResultado({
      filas: [
        {
          ESPECIE: { valor: 'CER', textoOriginal: 'Cereza', confianza: 'ALTA', fuente: 'ARCHIVO' },
          VARIEDAD: { valor: null, textoOriginal: ' Santina ', confianza: 'BAJA', fuente: 'ARCHIVO' },
          CAJAS: { valor: null, textoOriginal: 'abc', confianza: 'BAJA', fuente: 'ARCHIVO' },
          CALIBRE: { valor: null, confianza: 'BAJA', fuente: 'DEFECTO' },
        },
        { ESPECIE: { valor: 'CER', confianza: 'ALTA', fuente: 'ARCHIVO' } },
      ],
    })
    expect([...lecturas.entries()]).toEqual([[0, { VARIEDAD: 'Santina' }]])
  })
})

describe('clasificarNoReconocidos', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolucionesPacking.clear()
  })

  it('PACKING ambiguo informa candidatos sin emitir el mensaje genérico "elíjalo"', async () => {
    resolucionesPacking.set('CSP-DUP', {
      packing: null,
      ambiguos: ['PACK-01 - Packing Norte', 'PACK-02 - Packing Sur'],
    })

    const { errores } = await clasificarNoReconocidos(
      [fila(0, { PACKING: null })],
      new Map([[0, { PACKING: 'CSP-DUP' }]]),
      { referencia: referenciaOc, productoresEsperados: [5] },
    )

    expect(errores).toHaveLength(1)
    expect(errores[0]).toMatchObject({ fila: 0, campo: 'PACKING' })
    expect(errores[0]!.mensaje).toContain('corresponde a varios packings (PACK-01 - Packing Norte, PACK-02 - Packing Sur)')
    expect(errores[0]!.mensaje).toContain('elija el packing en la celda')
    expect(errores[0]!.mensaje).not.toContain('elíjalo')
  })

  it('PACKING único sigue el flujo común de revisión', async () => {
    resolucionesPacking.set('PACK-01', {
      packing: { id: 31, codigo: 'PACK-01', descripcion: 'Packing Norte' },
      ambiguos: [],
    })

    const { errores } = await clasificarNoReconocidos(
      [fila(0, { PACKING: null })],
      new Map([[0, { PACKING: 'PACK-01' }]]),
      { referencia: referenciaOc, productoresEsperados: [5] },
    )

    expect(errores).toHaveLength(1)
    expect(errores[0]!.mensaje).toBe('Revisar: Packing «PACK-01» corresponde a «Packing Norte» (PACK-01): elíjalo en la celda.')
  })

  it('PACKING inexistente informa que no existe en el maestro', async () => {
    const { errores } = await clasificarNoReconocidos(
      [fila(0, { PACKING: null })],
      new Map([[0, { PACKING: 'PACK-X' }]]),
      { referencia: referenciaOc, productoresEsperados: [5] },
    )

    expect(errores).toHaveLength(1)
    expect(errores[0]!.mensaje).toBe('No existe en el maestro: Packing «PACK-X».')
  })

  it('distingue "no coincide con la OC" de "no existe en el maestro" y de "revisar"', async () => {
    const filas = [
      fila(0, { ESPECIE: 'CER', VARIEDAD: null }),
      fila(1, { ESPECIE: 'CER', VARIEDAD: null }),
      fila(2, { ESPECIE: 'CER', VARIEDAD: null }),
    ]
    const lecturas = new Map([
      [0, { VARIEDAD: 'Santina' }],
      [1, { VARIEDAD: 'Lapinz' }],
      [2, { VARIEDAD: 'lapins' }],
    ])
    const { errores, advertencias } = await clasificarNoReconocidos(filas, lecturas, { referencia: referenciaOc, productoresEsperados: [5] })
    expect(advertencias).toEqual([])
    expect(errores).toHaveLength(3)
    expect(errores[0]).toMatchObject({ fila: 0, campo: 'VARIEDAD' })
    expect(errores[0]!.mensaje).toMatch(/^No coincide con la OC OC-2026-0012: .*Santina.*Permitidos: Lapins\.$/)
    expect(errores[1]!.mensaje).toMatch(/^No existe en el maestro: .*Lapinz/)
    expect(errores[2]!.mensaje).toMatch(/^Revisar: .*«Lapins» \(LAP\)/)
  })

  it('en PROCESO nombra los Instructivos', async () => {
    const referencia = { tipo: 'INSTRUCTIVOS' as const, nombre: 'Instructivos 15, 16', lineas: [linea] }
    const { errores } = await clasificarNoReconocidos([fila(0, { ESPECIE: 'CER', VARIEDAD: null })], new Map([[0, { VARIEDAD: 'Santina' }]]), {
      referencia,
      productoresEsperados: [],
    })
    expect(errores[0]!.mensaje).toMatch(/^No coincide con los Instructivos 15, 16: /)
  })

  it('un CSG de otro productor no coincide con la referencia', async () => {
    const { errores } = await clasificarNoReconocidos([fila(0, { PRODUCTOR: null })], new Map([[0, { PRODUCTOR: '999' }]]), {
      referencia: referenciaOc,
      productoresEsperados: [5],
    })
    expect(errores[0]).toMatchObject({ fila: 0, campo: 'PRODUCTOR' })
    expect(errores[0]!.mensaje).toMatch(/^No coincide con la OC OC-2026-0012: «999» es de Otro Productor/)
  })

  it('un campo opcional no reconocido es advertencia, no error', async () => {
    const { errores, advertencias } = await clasificarNoReconocidos([fila(0, { NOTA_CALIDAD: null })], new Map([[0, { NOTA_CALIDAD: 'Premium' }]]), {
      referencia: referenciaOc,
      productoresEsperados: [5],
    })
    expect(errores).toEqual([])
    expect(advertencias[0]!.mensaje).toMatch(/^No existe en el maestro: .*Premium.*se carga sin este dato\.$/)
  })

  it('ignora celdas ya completadas por el usuario y filas agregadas', async () => {
    const filas = [fila(0, { ESPECIE: 'CER', VARIEDAD: 'LAP' }), fila(null, { ESPECIE: 'CER', VARIEDAD: null })]
    const { errores, advertencias } = await clasificarNoReconocidos(filas, new Map([[0, { VARIEDAD: 'Santina' }]]), {
      referencia: referenciaOc,
      productoresEsperados: [5],
    })
    expect(errores).toEqual([])
    expect(advertencias).toEqual([])
  })

  it('usa la fila de la extracción (origen), no la posición en la grilla', async () => {
    const filas = [fila(3, { ESPECIE: 'CER', VARIEDAD: null })]
    const { errores } = await clasificarNoReconocidos(filas, new Map([[3, { VARIEDAD: 'Santina' }]]), {
      referencia: referenciaOc,
      productoresEsperados: [5],
    })
    expect(errores[0]).toMatchObject({ fila: 0, campo: 'VARIEDAD' })
  })
})
