'use client'

import { Fragment, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Icons } from '@/components/icons'
import { formatMonto } from '@/lib/format'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { documentosService } from '@/features/documentos/service'
import { DocumentoPreviewDialog } from '@/features/documentos/components/documento-preview-dialog'
import { facturasKeys, proformasKeys } from '../queries'
import { facturaExportacionService, proformaService } from '../service'
import type { Proforma } from '../types'

const ITEM = 'FACT_EXPORTACION'

// Vista de detalle de una Proforma ya emitida (o anulada — FAS-PROF-EXP-003,
// QA ronda 2: el historial debe poder consultarse, no solo la activa del
// Embarque) — reusada desde la pantalla de emisión (Proforma activa del
// Embarque) y desde el detalle histórico por id (`/proforma/[id]`).
// `onEditar` (2026-12-24): ofrece "Editar" en una Proforma emitida, exista o no
// su Factura de Exportación.
export function ProformaDetalleView({ proforma, onEditar }: { proforma: Proforma; onEditar?: () => void }) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const puedeEscribir = usePuedeEscribir(ITEM)
  // PDF con control de copia (2026-11-07): vista previa BORRADOR + "Emitir
  // documento" (oficial) en el mismo diálogo que la OC y el Cierre.
  const [previewOpen, setPreviewOpen] = useState(false)
  const [descargandoExcel, setDescargandoExcel] = useState(false)
  async function descargarExcel() {
    setDescargandoExcel(true)
    try {
      await documentosService.descargarExcel('proforma', proforma.id, `Proforma_${proforma.codigo}.xlsx`)
    } catch (e) {
      toast.error((e as Error).message || 'No se pudo generar el Excel de la Proforma')
    } finally {
      setDescargandoExcel(false)
    }
  }

  // Desglose de la cláusula de venta. montoTotal es el valor cláusula/CIF; el
  // flete y el seguro restan para obtener el valor FOB de la mercadería. Cuando
  // la cláusula los exige, el detalle se muestra a valor FOB (igual que el PDF).
  const montoTotal = Number(proforma.montoTotal)
  const montoFlete = proforma.montoFlete == null ? null : Number(proforma.montoFlete)
  const montoSeguro = proforma.montoSeguro == null ? null : Number(proforma.montoSeguro)
  const fleteSumado = proforma.fleteSumaAlPrecio
  const tieneDesglose = montoFlete != null || montoSeguro != null
  const reduccion = (montoFlete ?? 0) + (montoSeguro ?? 0)
  const factor = fleteSumado ? 1 : (montoTotal > 0 && reduccion > 0 ? (montoTotal - reduccion) / montoTotal : 1)
  const subtotalFob = fleteSumado ? montoTotal : Math.round((montoTotal - reduccion) * 100) / 100
  const totalCif = Math.round((subtotalFob + reduccion) * 100) / 100
  const moneda = proforma.moneda.codigo

  // "Ver Cierre Comercial"/"Ver Factura" abren directamente su PDF en pestaña
  // nueva (2026-09-30; "pestaña nueva" reconfirmado 2026-10-06). Si el PDF no
  // está disponible, se avisa con un toast en vez de fallar en silencio.
  async function abrirPdfCierre(notaVentaId: number) {
    try {
      await documentosService.abrirPdf('cierre-comercial', notaVentaId)
    } catch (e) {
      toast.error((e as Error).message || 'No se pudo abrir el PDF del Cierre Comercial')
    }
  }
  async function abrirPdfFactura(facturaId: number) {
    try {
      await documentosService.abrirPdf('factura-exportacion', facturaId)
    } catch (e) {
      toast.error((e as Error).message || 'La Factura Comercial (PDF) aún no está disponible')
    }
  }

  const anular = useMutation({
    mutationFn: () => proformaService.anular(proforma.id),
    onSuccess: () => {
      toast.success('Proforma anulada')
      queryClient.invalidateQueries({ queryKey: proformasKeys.porEmbarque(proforma.embarqueId) })
      queryClient.invalidateQueries({ queryKey: proformasKeys.detalle(proforma.id) })
      queryClient.invalidateQueries({ queryKey: proformasKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al anular'),
  })

  // Factura activa del Embarque (si ya existe, se ofrece "Ver Factura" en vez
  // de "Generar" — el backend igual bloquea una segunda por CB2).
  const { data: facturaData } = useQuery({
    queryKey: facturasKeys.porEmbarque(proforma.embarqueId),
    queryFn: () => facturaExportacionService.obtenerPorEmbarque(proforma.embarqueId),
    staleTime: 10_000,
    enabled: proforma.estado === 'EMITIDA',
  })
  const facturaExistente = facturaData?.data ?? null

  const generarFactura = useMutation({
    mutationFn: () => facturaExportacionService.crearDesdeProforma(proforma.id),
    onSuccess: ({ data }) => {
      toast.success('Factura de Exportación creada (borrador)')
      router.push(`/dashboard/facturacion/exportacion/factura/${data.id}`)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al crear la Factura'),
  })

  return (
    <div className='max-w-5xl space-y-4'>
      <div className='flex items-start justify-between'>
        <div>
          <h2 className='flex items-center gap-2 text-xl font-semibold'>
            Proforma {proforma.codigo}
            <Badge variant={proforma.estado === 'EMITIDA' ? 'default' : 'secondary'}>
              {proforma.estado === 'EMITIDA' ? 'Emitida' : 'Anulada'}
            </Badge>
          </h2>
          <dl className='text-muted-foreground mt-1 grid gap-x-2 text-sm sm:grid-cols-[auto_1fr]'>
            <dt className='font-medium'>Embarque:</dt><dd>{proforma.embarque.numeroInstructivo}</dd>
            <dt className='font-medium'>Cliente:</dt><dd>{proforma.cliente.descripcion}</dd>
            <dt className='font-medium'>Moneda:</dt><dd>{proforma.moneda.codigo}</dd>
            {proforma.condicionPago && (
              <>
                <dt className='font-medium'>Condición de pago:</dt><dd>{proforma.condicionPago.descripcion}</dd>
              </>
            )}
          </dl>
        </div>
        <div className='flex flex-wrap gap-2'>
          {proforma.embarque.notaVentaId != null && (
            <Button variant='outline' onClick={() => abrirPdfCierre(proforma.embarque.notaVentaId!)}>
              <Icons.externalLink className='mr-2 h-4 w-4' /> Ver Cierre Comercial
            </Button>
          )}
          {proforma.estado === 'EMITIDA' && (
            <Button variant='outline' onClick={() => setPreviewOpen(true)}>
              <Icons.download className='mr-2 h-4 w-4' /> Ver PDF
            </Button>
          )}
          {/* Misma Proforma en Excel (2026-11-12): mismo contenido que el PDF. */}
          {proforma.estado === 'EMITIDA' && (
            <Button variant='outline' onClick={descargarExcel} isLoading={descargandoExcel}>
              <Icons.download className='mr-2 h-4 w-4' /> Exportar a Excel
            </Button>
          )}
          {proforma.estado === 'EMITIDA' && facturaExistente && (
            <Button variant='outline' onClick={() => abrirPdfFactura(facturaExistente.id)}>
              <Icons.billing className='mr-2 h-4 w-4' /> Ver Factura {facturaExistente.codigo}
            </Button>
          )}
          {puedeEscribir && proforma.estado === 'EMITIDA' && !facturaExistente && (
            <Button onClick={() => generarFactura.mutate()} isLoading={generarFactura.isPending}>
              <Icons.billing className='mr-2 h-4 w-4' /> Generar Factura de Exportación
            </Button>
          )}
          {puedeEscribir && proforma.estado === 'EMITIDA' && onEditar && (
            <Button variant='outline' onClick={onEditar}>
              <Icons.edit className='mr-2 h-4 w-4' /> Editar
            </Button>
          )}
          {/* Confirmación antes de anular (2026-12-24). */}
          {puedeEscribir && proforma.estado === 'EMITIDA' && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant='outline' isLoading={anular.isPending}>
                  Anular
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>¿Está seguro de anular la Proforma {proforma.codigo}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    La Proforma quedará ANULADA y no se puede deshacer. Para corregir precios, flete u otros datos
                    no necesita anularla: use &quot;Editar&quot;.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => anular.mutate()}>Sí, anular</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className='text-sm'>Líneas</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descripción</TableHead>
                <TableHead className='text-right'>Cajas</TableHead>
                <TableHead className='text-right'>Precio Unitario</TableHead>
                <TableHead className='text-right'>Monto</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {proforma.lineas.map((l) => {
                // "Separar cantidades": la sublínea va como fila propia debajo.
                const sep = l.separacionPrecioUnitario != null ? Number(l.separacionPrecioUnitario) : null
                const montoFruta = sep != null ? Number(l.precioUnitario) * l.cantidadCajas : Number(l.montoLinea)
                return (
                  <Fragment key={l.id}>
                    <TableRow>
                      <TableCell>{l.descripcion}</TableCell>
                      <TableCell className='text-right tabular-nums'>{formatMonto(l.cantidadCajas, 0)}</TableCell>
                      <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(Number(l.precioUnitario) * factor, 4)}</TableCell>
                      <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(montoFruta * factor)}</TableCell>
                    </TableRow>
                    {sep != null && l.separacionDescripcion && (
                      <TableRow className='bg-muted/30'>
                        <TableCell className='pl-6'>↳ {l.separacionDescripcion}</TableCell>
                        <TableCell className='text-right tabular-nums'>{formatMonto(l.cantidadCajas, 0)}</TableCell>
                        <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(sep * factor, 4)}</TableCell>
                        <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(sep * l.cantidadCajas * factor)}</TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3}>{tieneDesglose ? 'Valor FOB (mercadería)' : 'Total'}</TableCell>
                <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(tieneDesglose ? subtotalFob : montoTotal)}</TableCell>
              </TableRow>
              {montoFlete != null && (
                <TableRow>
                  <TableCell colSpan={3}>Flete</TableCell>
                  <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(montoFlete)}</TableCell>
                </TableRow>
              )}
              {montoSeguro != null && (
                <TableRow>
                  <TableCell colSpan={3}>Seguro</TableCell>
                  <TableCell className='text-right tabular-nums'>{moneda} {formatMonto(montoSeguro)}</TableCell>
                </TableRow>
              )}
              {tieneDesglose && (
                <TableRow>
                  <TableCell colSpan={3} className='font-semibold'>Total (valor cláusula)</TableCell>
                  <TableCell className='text-right font-semibold tabular-nums'>{moneda} {formatMonto(totalCif)}</TableCell>
                </TableRow>
              )}
            </TableFooter>
          </Table>
        </CardContent>
      </Card>
      <DocumentoPreviewDialog
        tipo='proforma'
        id={proforma.id}
        titulo={`Proforma ${proforma.codigo}`}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        puedeEmitir={puedeEscribir && proforma.estado === 'EMITIDA'}
      />
    </div>
  )
}
