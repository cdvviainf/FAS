import { NotFoundError } from '../../../shared/errors.js'
import { empresaContext } from '../../../lib/empresa-context.js'
import { validarTemporadaDocumento } from '../../../shared/temporada-documento.js'
import * as nvRepo from '../../ventas/notas-venta/notas-venta.repository.js'
import {
  exportadorPorDefectoObligatorio,
  validarCalidadHasta,
  validarDetalle,
  validarReferenciasHeader,
} from '../../ventas/notas-venta/notas-venta.service.js'
import type { CierreExternoBody } from './cierres-externo.schema.js'

const soloFecha = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

// PUT idempotente (Docs/api-externa.md §4.2): valida con las MISMAS reglas que
// el Cierre de la app y delega la escritura atómica (crear o reemplazar
// cabecera + líneas) al repository, que re-verifica bloqueos bajo lock.
export async function guardarCierreExterno(codigoExterno: string, body: CierreExternoBody, userId: string, clienteApiId: number) {
  const header: nvRepo.CierreExternoHeader = {
    fecha: soloFecha(body.fecha),
    tipoVenta: body.tipoVenta,
    clienteId: body.clienteId,
    exportadorId: body.exportadorId ?? (await exportadorPorDefectoObligatorio()),
    consignatarioId: body.consignatarioId ?? null,
    notifyId: body.notifyId ?? null,
    tipoEmbarqueId: body.tipoEmbarqueId,
    mercadoId: body.mercadoId,
    paisDestinoId: body.paisDestinoId,
    puertoDestinoId: body.puertoDestinoId ?? null,
    monedaId: body.monedaId,
    clausulaVentaId: body.clausulaVentaId ?? null,
    condicionPagoId: body.condicionPagoId ?? null,
    formaPagoId: body.formaPagoId ?? null,
    contratoNaviero: body.contratoNaviero,
    observaciones: body.observaciones ?? null,
  }
  await validarReferenciasHeader(header)

  const detalles: nvRepo.CierreExternoLinea[] = []
  for (const d of body.detalles) {
    const { variedadId, variedadIds, variedadesTodas, ...resto } = d
    const linea = {
      ...resto,
      variedadesTodas: variedadesTodas ?? false,
      variedadIds: variedadIds ?? (variedadId != null ? [variedadId] : []),
      fechaCompromiso: soloFecha(d.fechaCompromiso),
      etiquetaId: d.etiquetaId ?? null,
      categoriaId: d.categoriaId ?? null,
      notaCalidadHastaId: d.notaCalidadHastaId ?? null,
      notaCondicionHastaId: d.notaCondicionHastaId ?? null,
    }
    const { etiquetaId } = await validarDetalle(linea)
    await validarCalidadHasta(linea.notaCalidadHastaId, linea.notaCondicionHastaId)
    detalles.push({ ...linea, etiquetaId })
  }

  // Temporada: la del header X-Temporada-Id (obligatoria al crear; el
  // repository lo exige y, al reemplazar, verifica que no cambie).
  const temporadaId = empresaContext.getStore()?.temporadaId ?? null
  if (temporadaId != null) await validarTemporadaDocumento(temporadaId)

  const { id, creado } = await nvRepo.guardarCierreExterno({
    clienteApiId, codigoExterno, header, detalles, temporadaId, userId,
  })

  const nv = await nvRepo.getCierreExternoRespuesta(id)
  if (!nv) throw new NotFoundError('Cierre Comercial', String(id))
  return {
    creado,
    data: {
      id: nv.id,
      folio: nv.folio,
      codigoExterno: nv.codigoExterno!,
      temporadaId: nv.temporadaId,
      creado,
      detalles: nv.detalles.map(({ calibres, precio, variedades, ...d }) => ({
        ...d,
        variedadIds: variedades.map((v) => v.variedadId),
        variedadId: !d.variedadesTodas && variedades.length === 1 ? variedades[0].variedadId : null,
        precio: precio.toFixed(4),
        calibreIds: calibres.map((c) => c.calibreId),
      })),
    },
  }
}
