import { Prisma, type PrismaClient } from '@prisma/client'

// Candado "sin borrado físico" (2026-12-04, regla de Christian): en FAS nada se
// borra físicamente — todo es soft delete (`eliminadoEn` / `eliminadoPor`).
// Esta extensión rechaza en tiempo de ejecución cualquier `delete` /
// `deleteMany`, directo o anidado dentro de un create/update/upsert, salvo en
// los modelos de la lista blanca de abajo.
//
// La lista blanca NO es para agregar modelos nuevos: solo contiene
//   (a) las tablas técnicas de Better Auth (sesiones, cuentas, verificaciones),
//       que la librería gestiona vía `prismaAdapter` con este mismo cliente, y
//   (b) los borrados heredados que aún faltan por migrar (fases 2–4 de
//       QA/plan-eliminar-borrado-fisico-dic2026.md). Cada fase QUITA sus modelos
//       de esta lista; al terminar la fase 4 solo quedan los de Better Auth.
// El test tests/sin-borrado-fisico.test.ts mantiene la misma regla en el código
// fuente (falla ante cualquier borrado nuevo).
export const MODELOS_BORRADO_TECNICO = new Set(['Session', 'Account', 'Verification'])

export const MODELOS_BORRADO_PENDIENTE = new Set([
  // Fase 2 — reemplazo de líneas al editar un documento
  'InstructivoEmbalajeDetalle',
  'SolicitudInspeccionLinea',
  'ReclamoPalletLinea',
  'RecetaDetalle',
  'ProductorContratoLinea',
  'ProformaProductorLinea',
  'SolicitudPagoLinea',
  'FacturaExportacionLinea',
  'FacturaNacionalLinea',
  'DocumentoManualLinea',
  'DocumentoManualReferencia',
  'EmbarqueStackingRango',
  'TemplateCargaCampo',
  'BodegaContacto',
  'EntidadRelacionCliente',
  'EmpresaClausulaOc',
  // Fase 3 — relaciones N:M / multiselect
  'OrdenCompraLineaCalibre',
  'NotaVentaDetalleCalibre',
  'InstructivoEmbalajeCalidadPermitida',
  'OrdenCompraSolicitudInspeccion',
  'OrdenCompraInstructivoEmbalaje',
  'SolicitudInspeccionAsignado',
  'SolicitudInspeccionPais',
  'SolicitudInspeccionDefecto',
  'SolicitudInspeccionMadurez',
  'ReclamoDefecto',
  'MercadoPais',
  'DefectoEspecie',
  'CaracteristicaMadurezEspecie',
  'NotaCalidadEspecie',
  'NotaCondicionEspecie',
  'ConceptoLiquidacionEspecie',
  'ArticuloCodigoEquivalente',
  'ArticuloEtiqueta',
  'PerfilAcceso',
  'UsuarioEmpresa',
  // Fase 4 — snapshots de cuotas regenerados
  'OrdenCompraCuotaPago',
  'OrdenCompraMaterialCuotaPago',
  'NotaVentaCuotaPago',
  'ProformaMaterialCuotaPago',
  'ProformaProductorCuotaPago',
  'FacturaExportacionCuota',
  'FacturaNacionalCuota',
  'CondicionPagoCuota',
])

export function borradoFisicoPermitido(modelo: string): boolean {
  return MODELOS_BORRADO_TECNICO.has(modelo) || MODELOS_BORRADO_PENDIENTE.has(modelo)
}

export class BorradoFisicoProhibidoError extends Error {
  constructor(modelo: string, via: string) {
    super(
      `Borrado físico prohibido en ${modelo} (${via}). En FAS todo es soft delete: ` +
        'marca eliminadoEn/eliminadoPor y filtra eliminadoEn = null en las lecturas.',
    )
    this.name = 'BorradoFisicoProhibidoError'
  }
}

// Relación → modelo destino, derivado del DMMF (mismo criterio que
// prisma-tenancy.ts: no mantener listas a mano de "modelo.campo").
const RELACIONES_POR_MODELO = new Map<string, Map<string, string>>(
  Prisma.dmmf.datamodel.models.map((m) => [
    m.name,
    new Map(m.fields.filter((f) => f.kind === 'object' && f.relationName).map((f) => [f.name, f.type])),
  ]),
)

// Busca, en el payload de una escritura sobre `modelo`, un `delete`/`deleteMany`
// anidado dentro de una relación. Devuelve el modelo destino prohibido o null.
export function borradoAnidadoProhibido(modelo: string, valor: unknown): string | null {
  if (!valor || typeof valor !== 'object') return null
  if (Array.isArray(valor)) {
    for (const el of valor) {
      const r = borradoAnidadoProhibido(modelo, el)
      if (r) return r
    }
    return null
  }
  const relaciones = RELACIONES_POR_MODELO.get(modelo)
  if (!relaciones) return null
  for (const [campo, subvalor] of Object.entries(valor as Record<string, unknown>)) {
    if (!subvalor || typeof subvalor !== 'object') continue
    const destino = relaciones.get(campo)
    if (destino) {
      const ops = subvalor as Record<string, unknown>
      if (('delete' in ops || 'deleteMany' in ops) && !borradoFisicoPermitido(destino)) return destino
      const r = borradoAnidadoProhibido(destino, subvalor)
      if (r) return r
    } else {
      const r = borradoAnidadoProhibido(modelo, subvalor)
      if (r) return r
    }
  }
  return null
}

export function withSinBorradoFisico(client: PrismaClient): PrismaClient {
  return client.$extends({
    name: 'sin-borrado-fisico',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (model) {
            if ((operation === 'delete' || operation === 'deleteMany') && !borradoFisicoPermitido(model)) {
              throw new BorradoFisicoProhibidoError(model, operation)
            }
            const a = args as { data?: unknown; create?: unknown; update?: unknown }
            for (const v of [a.data, a.create, a.update]) {
              const destino = borradoAnidadoProhibido(model, v)
              if (destino) throw new BorradoFisicoProhibidoError(destino, `escritura anidada desde ${model}`)
            }
          }
          return query(args)
        },
      },
    },
  }) as unknown as PrismaClient
}
