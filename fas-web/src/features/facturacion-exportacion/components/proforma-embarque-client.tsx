'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Icons } from '@/components/icons'
import { formatMonto } from '@/lib/format'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { proformaPorEmbarqueOptions, proformasKeys } from '../queries'
import { abrirCierreComercial, hoyFecha, proformaService } from '../service'
import { DIMENSION_LABELS } from '../types'
import type { DimensionProforma, Proforma, ProformaLinea, ProformaLineaSugerida } from '../types'
import { ProformaDetalleView } from './proforma-detalle-view'
import { FilaSeparacion, IncluirLoteCheckbox, SeparacionCantidadesControl } from './separacion-lote-controles'
import {
  aplicarSeparacionGeneral,
  aplicarSeparacionLinea,
  hayPrecioNegativo,
  montoLinea as calcularMontoLinea,
  separacionGeneral,
} from '../separacion-lote'
import type { SeparacionLinea } from '../types'

const ITEM = 'FACT_EXPORTACION'
const TODAS_LAS_DIMENSIONES: DimensionProforma[] = ['VARIEDAD', 'ARTICULO', 'CALIBRE', 'CATEGORIA', 'MARCA']

export function ProformaEmbarqueClient({ embarqueId }: { embarqueId: number }) {
  const { data, isPending } = useQuery(proformaPorEmbarqueOptions(embarqueId))
  const [editando, setEditando] = useState(false)

  if (isPending) return <p className='text-muted-foreground text-sm'>Cargando...</p>

  if (!data?.data) return <ProformaForm embarqueId={embarqueId} />
  if (editando) {
    return <ProformaForm embarqueId={embarqueId} proforma={data.data} onCerrar={() => setEditando(false)} />
  }
  return <ProformaDetalleView proforma={data.data} onEditar={() => setEditando(true)} />
}

// Clave de agrupación de una línea (los 6 ids; las dimensiones no elegidas van
// en null tanto en la sugerencia como en la Proforma guardada).
function claveLinea(l: Pick<ProformaLineaSugerida, 'especieId' | 'variedadId' | 'articuloId' | 'calibreId' | 'categoriaId' | 'etiquetaId'>) {
  return [l.especieId, l.variedadId, l.articuloId, l.calibreId, l.categoriaId, l.etiquetaId].map((v) => v ?? '-').join('|')
}

// Al editar: toma la fruta actual del Embarque (sugerencia) y le pone el precio
// y la separación que ya tenía la Proforma en cada línea que calce.
function precargarLineas(sugeridas: ProformaLineaSugerida[], previas: ProformaLinea[], sep: SeparacionLinea | null) {
  const porClave = new Map(previas.map((p) => [claveLinea(p), p]))
  return sugeridas.map((l) => {
    const previa = porClave.get(claveLinea(l))
    if (!previa) return aplicarSeparacionLinea(l, sep)
    const precioUnitario = Number(previa.precioUnitario)
    const separacion =
      previa.separacionDescripcion && previa.separacionPrecioUnitario != null
        ? { descripcion: previa.separacionDescripcion, precioUnitario: Number(previa.separacionPrecioUnitario) }
        : null
    return { ...l, precioUnitario, separacion, montoLinea: calcularMontoLinea(l.cantidadCajas, precioUnitario, separacion) }
  })
}

// Formulario de emisión y, con `proforma`, de edición (2026-12-24): una
// Proforma emitida se puede editar aunque ya exista su Factura de Exportación.
export function ProformaForm({ embarqueId, proforma, onCerrar }: { embarqueId: number; proforma?: Proforma; onCerrar?: () => void }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const editando = proforma != null
  const sepInicial = proforma?.lineas.find((l) => l.separacionDescripcion && l.separacionPrecioUnitario != null) ?? null
  const [dimensiones, setDimensiones] = useState<DimensionProforma[]>(proforma?.dimensionesAgrupacion ?? [])
  const [idioma, setIdioma] = useState<'EN' | 'ES'>(proforma?.idioma === 'ES' ? 'ES' : 'EN')
  const [fechaDocumento, setFechaDocumento] = useState<string>(
    proforma ? (proforma.fechaDocumento ?? proforma.fechaEmision).slice(0, 10) : hoyFecha(),
  )
  const [lineas, setLineas] = useState<ProformaLineaSugerida[]>([])
  const [montoFlete, setMontoFlete] = useState<string>(proforma?.montoFlete != null ? String(Number(proforma.montoFlete)) : '')
  const [montoSeguro, setMontoSeguro] = useState<string>(proforma?.montoSeguro != null ? String(Number(proforma.montoSeguro)) : '')
  const [fleteSumaAlPrecio, setFleteSumaAlPrecio] = useState<boolean>(proforma?.fleteSumaAlPrecio ?? false)
  const [observaciones, setObservaciones] = useState<string>(proforma?.observaciones ?? '')
  // "Separar cantidades" (2026-11-10): texto y valor general aplicados a cada línea.
  const [sepActiva, setSepActiva] = useState(sepInicial != null)
  const [sepTexto, setSepTexto] = useState(sepInicial?.separacionDescripcion ?? '')
  const [sepValor, setSepValor] = useState(sepInicial?.separacionPrecioUnitario != null ? String(Number(sepInicial.separacionPrecioUnitario)) : '')
  // Separación vigente para re-aplicarla cuando cambia la sugerencia (agrupación).
  const sepGeneralRef = useRef<SeparacionLinea | null>(
    sepInicial ? separacionGeneral(true, sepInicial.separacionDescripcion ?? '', String(sepInicial.separacionPrecioUnitario)) : null,
  )
  // Al editar, la primera sugerencia se completa con los precios guardados.
  const precargaRef = useRef<ProformaLinea[] | null>(proforma?.lineas ?? null)

  const { data: sugerencia, isPending: cargandoSugerencia } = useQuery({
    queryKey: ['proforma-sugerencia', embarqueId, dimensiones],
    queryFn: () => proformaService.sugerirLineas(embarqueId, dimensiones),
    enabled: embarqueId > 0,
  })

  useEffect(() => {
    const previas = precargaRef.current
    if (previas && sugerencia) {
      precargaRef.current = null
      setLineas(precargarLineas(sugerencia.data, previas, sepGeneralRef.current))
      return
    }
    setLineas(aplicarSeparacionGeneral(sugerencia?.data ?? [], sepGeneralRef.current))
  }, [sugerencia])

  function cambiarSeparacion(cambios: { activa?: boolean; texto?: string; valor?: string }) {
    const activa = cambios.activa ?? sepActiva
    const texto = cambios.texto ?? sepTexto
    const valor = cambios.valor ?? sepValor
    setSepActiva(activa)
    setSepTexto(texto)
    setSepValor(valor)
    const sep = separacionGeneral(activa, texto, valor)
    sepGeneralRef.current = sep
    setLineas((prev) => aplicarSeparacionGeneral(prev, sep))
  }

  function cambiarValorSeparacion(index: number, valor: number) {
    setLineas((prev) =>
      prev.map((l, i) =>
        i === index && l.separacion ? aplicarSeparacionLinea(l, { descripcion: l.separacion.descripcion, precioUnitario: valor }) : l,
      ),
    )
  }

  const clausula = sugerencia?.clausula ?? null
  const requiereFlete = clausula?.requiereFlete ?? false
  const requiereSeguro = clausula?.requiereSeguro ?? false
  const faltantesExtranjera = sugerencia?.faltantesExtranjera ?? []
  const notaVentaId = sugerencia?.notaVentaId ?? null
  const enBloqueadoPorFaltantes = idioma === 'EN' && faltantesExtranjera.length > 0

  function toggleDimension(dim: DimensionProforma, marcado: boolean) {
    setDimensiones((prev) => (marcado ? [...prev, dim] : prev.filter((d) => d !== dim)))
  }

  function actualizarLinea(index: number, cambios: Partial<ProformaLineaSugerida>) {
    setLineas((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l
        const actualizada = { ...l, ...cambios }
        // El usuario edita el precio unitario; el monto de línea se deriva.
        actualizada.montoLinea = calcularMontoLinea(actualizada.cantidadCajas, actualizada.precioUnitario, actualizada.separacion)
        return actualizada
      }),
    )
  }

  const montoTotal = lineas.reduce((acc, l) => acc + l.montoLinea, 0)
  const fleteNum = requiereFlete ? Number(montoFlete) || 0 : 0
  const seguroNum = requiereSeguro ? Number(montoSeguro) || 0 : 0
  const subtotalFob = fleteSumaAlPrecio ? Math.round(montoTotal * 100) / 100 : Math.round((montoTotal - fleteNum - seguroNum) * 100) / 100
  const totalCif = Math.round((subtotalFob + fleteNum + seguroNum) * 100) / 100

  const emitir = useMutation({
    mutationFn: () => {
      const body = {
        dimensiones,
        idioma,
        fechaDocumento: fechaDocumento || null,
        lineas: lineas.map((l) => ({
          descripcion: l.descripcion,
          especieId: l.especieId,
          variedadId: l.variedadId,
          articuloId: l.articuloId,
          calibreId: l.calibreId,
          categoriaId: l.categoriaId,
          etiquetaId: l.etiquetaId,
          cantidadCajas: l.cantidadCajas,
          precioUnitario: l.precioUnitario,
          separacion: l.separacion ?? null,
        })),
        montoFlete: requiereFlete ? Number(montoFlete) || 0 : null,
        montoSeguro: requiereSeguro ? Number(montoSeguro) || 0 : null,
        fleteSumaAlPrecio,
        observaciones: observaciones.trim() || null,
      }
      return proforma ? proformaService.editar(proforma.id, body) : proformaService.emitir(embarqueId, body)
    },
    onSuccess: () => {
      toast.success(editando ? 'Proforma actualizada' : 'Proforma emitida')
      queryClient.invalidateQueries({ queryKey: proformasKeys.porEmbarque(embarqueId) })
      if (proforma) queryClient.invalidateQueries({ queryKey: proformasKeys.detalle(proforma.id) })
      queryClient.invalidateQueries({ queryKey: proformasKeys.all })
      onCerrar?.()
    },
    onError: (e: Error) => toast.error(e.message || (editando ? 'Error al guardar la Proforma' : 'Error al emitir la Proforma')),
  })

  function handleEmitir() {
    if (lineas.length === 0) {
      toast.error('No hay líneas para emitir — este Embarque no tiene pallets con fruta')
      return
    }
    if (sepActiva && !separacionGeneral(sepActiva, sepTexto, sepValor)) {
      toast.error('Separar cantidades: indica el texto y un valor unitario mayor a 0')
      return
    }
    if (lineas.some((l) => l.separacion && !(l.separacion.precioUnitario > 0))) {
      toast.error('Separar cantidades: el valor separado de cada línea debe ser mayor a 0')
      return
    }
    if (hayPrecioNegativo(lineas)) {
      toast.error('Separar cantidades: el valor separado no puede superar el precio de la línea')
      return
    }
    if (requiereFlete && (!montoFlete || Number(montoFlete) <= 0)) {
      toast.error('La cláusula de venta exige informar el monto de Flete')
      return
    }
    if (requiereSeguro && (!montoSeguro || Number(montoSeguro) <= 0)) {
      toast.error('La cláusula de venta exige informar el monto de Seguro')
      return
    }
    if ((requiereFlete || requiereSeguro) && subtotalFob <= 0) {
      toast.error('El Flete y el Seguro no pueden igualar ni superar el valor de venta')
      return
    }
    if (enBloqueadoPorFaltantes) {
      toast.error(`No se puede emitir en inglés: faltan descripciones extranjeras (${faltantesExtranjera.join(' · ')})`)
      return
    }
    if (!fechaDocumento) {
      toast.error('La fecha del documento es obligatoria')
      return
    }
    emitir.mutate()
  }

  return (
    <div className='max-w-5xl space-y-4'>
      <h2 className='text-xl font-semibold'>{proforma ? `Editar Proforma ${proforma.codigo}` : 'Emitir Proforma'}</h2>
      {editando && (
        <p className='text-muted-foreground text-sm'>
          Los cambios actualizan la Proforma (y su PDF). Si ya existe la Factura de Exportación, esta no se modifica.
        </p>
      )}

      <Card>
        <CardHeader><CardTitle className='text-sm'>Agrupación de líneas</CardTitle></CardHeader>
        <CardContent className='space-y-3'>
          <p className='text-muted-foreground text-xs'>
            Especie siempre se factura por separado. Marca qué más quieres desglosar en cada línea.
          </p>
          <div className='flex flex-wrap gap-4'>
            {TODAS_LAS_DIMENSIONES.map((dim) => (
              <label key={dim} className='flex items-center gap-2 text-sm'>
                <Checkbox checked={dimensiones.includes(dim)} onCheckedChange={(c) => toggleDimension(dim, !!c)} />
                {DIMENSION_LABELS[dim]}
              </label>
            ))}
          </div>
          <SeparacionCantidadesControl activa={sepActiva} texto={sepTexto} valor={sepValor} onChange={cambiarSeparacion} />
          <div className='flex flex-wrap items-end gap-4'>
            <div className='w-[180px] space-y-1.5'>
              <Label>Idioma del PDF</Label>
              <Select value={idioma} onValueChange={(v) => setIdioma(v as 'EN' | 'ES')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value='EN'>Inglés</SelectItem>
                  <SelectItem value='ES'>Español</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className='w-[180px] space-y-1.5'>
              <Label>Fecha del documento</Label>
              <Input type='date' value={fechaDocumento} onChange={(e) => setFechaDocumento(e.target.value)} className='h-9' />
            </div>
            {notaVentaId != null && (
              <Button variant='outline' size='sm' onClick={() => abrirCierreComercial(notaVentaId)}>
                <Icons.externalLink className='mr-2 h-4 w-4' /> Ver Cierre Comercial
              </Button>
            )}
          </div>
          <div className='space-y-1.5'>
            <div className='flex items-center justify-between gap-4'>
              <Label>Observaciones</Label>
              <IncluirLoteCheckbox
                observaciones={observaciones}
                numeroInstructivo={sugerencia?.numeroInstructivo ?? null}
                onChange={setObservaciones}
              />
            </div>
            <Textarea
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              rows={3}
              maxLength={100}
              placeholder='Observaciones libres del documento (máx. 100 caracteres, se muestran en el PDF)'
            />
          </div>
          {enBloqueadoPorFaltantes && (
            <p className='text-xs text-destructive'>
              No se puede emitir en inglés: falta la descripción extranjera de — {faltantesExtranjera.join(' · ')}.
              Complétala en el mantenedor o usa español.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className='text-sm'>Líneas sugeridas</CardTitle></CardHeader>
        <CardContent>
          {cargandoSugerencia ? (
            <p className='text-muted-foreground text-sm'>Calculando...</p>
          ) : lineas.length === 0 ? (
            <p className='text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm'>
              Este Embarque no tiene pallets con fruta.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Descripción</TableHead>
                  <TableHead className='text-right'>Cajas</TableHead>
                  <TableHead className='w-36 text-right'>Precio Unitario</TableHead>
                  <TableHead className='w-36 text-right'>Total Línea</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lineas.map((l, i) => (
                  <Fragment key={i}>
                  <TableRow>
                    {/* Descripción derivada de los mantenedores según idioma
                        (se arma en el PDF); no es texto libre. */}
                    <TableCell className='text-sm'>{l.descripcion}</TableCell>
                    <TableCell className='text-right tabular-nums'>{formatMonto(l.cantidadCajas, 0)}</TableCell>
                    <TableCell>
                      <Input
                        type='number'
                        min={0}
                        step='0.0001'
                        value={l.precioUnitario}
                        onChange={(e) => actualizarLinea(i, { precioUnitario: Number(e.target.value) })}
                        className='h-8 text-right'
                      />
                    </TableCell>
                    <TableCell className='text-right tabular-nums'>
                      {formatMonto(l.separacion ? Math.round(l.precioUnitario * l.cantidadCajas * 100) / 100 : l.montoLinea)}
                    </TableCell>
                  </TableRow>
                  <FilaSeparacion linea={l} onValorChange={(v) => cambiarValorSeparacion(i, v)} />
                  </Fragment>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className='text-right tabular-nums'>{formatMonto(lineas.reduce((a, l) => a + l.cantidadCajas, 0), 0)}</TableCell>
                  <TableCell />
                  <TableCell className='text-right tabular-nums'>{formatMonto(montoTotal)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </CardContent>
      </Card>

      {(requiereFlete || requiereSeguro) && (
        <Card>
          <CardHeader>
            <CardTitle className='text-sm'>
              Cláusula de venta{clausula?.descripcion ? ` — ${clausula.descripcion}` : ''}
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-3'>
            <div className='flex items-center gap-3'>
              <Switch
                id='fleteSumaAlPrecio'
                checked={fleteSumaAlPrecio}
                onCheckedChange={setFleteSumaAlPrecio}
              />
              <Label htmlFor='fleteSumaAlPrecio'>El flete/seguro se suma al precio de venta</Label>
            </div>
            <p className='text-muted-foreground text-xs'>
              {fleteSumaAlPrecio
                ? 'El precio de venta es el valor FOB de la mercadería; el Flete y el Seguro se SUMAN encima. El total de la cláusula = precio + flete + seguro.'
                : 'El Flete y el Seguro son un monto cerrado dentro del total: restan al valor de venta para obtener el valor FOB de la mercadería. El total y las cuotas siguen sobre el valor de la cláusula.'}
            </p>
            <div className='flex flex-wrap gap-4'>
              {requiereFlete && (
                <div className='space-y-1.5'>
                  <Label>Flete *</Label>
                  <Input
                    type='number'
                    min={0}
                    step='0.01'
                    value={montoFlete}
                    onChange={(e) => setMontoFlete(e.target.value)}
                    className='h-8 w-40 text-right'
                  />
                </div>
              )}
              {requiereSeguro && (
                <div className='space-y-1.5'>
                  <Label>Seguro *</Label>
                  <Input
                    type='number'
                    min={0}
                    step='0.01'
                    value={montoSeguro}
                    onChange={(e) => setMontoSeguro(e.target.value)}
                    className='h-8 w-40 text-right'
                  />
                </div>
              )}
            </div>
            <div className='space-y-1 border-t pt-2 text-sm tabular-nums'>
              <div className='flex justify-between'>
                <span className='text-muted-foreground'>Valor FOB (mercadería)</span>
                <span>{formatMonto(subtotalFob)}</span>
              </div>
              {requiereFlete && (
                <div className='flex justify-between'>
                  <span className='text-muted-foreground'>Flete</span>
                  <span>{formatMonto(fleteNum)}</span>
                </div>
              )}
              {requiereSeguro && (
                <div className='flex justify-between'>
                  <span className='text-muted-foreground'>Seguro</span>
                  <span>{formatMonto(seguroNum)}</span>
                </div>
              )}
              <div className='flex justify-between font-semibold'>
                <span>Total (valor cláusula)</span>
                <span>{formatMonto(totalCif)}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {puedeEscribir && (
        <div className='flex gap-2'>
          <Button onClick={handleEmitir} isLoading={emitir.isPending} disabled={lineas.length === 0}>
            <Icons.check className='mr-2 h-4 w-4' /> {editando ? 'Guardar cambios' : 'Emitir Proforma'}
          </Button>
          {onCerrar && (
            <Button variant='outline' onClick={onCerrar} disabled={emitir.isPending}>
              Cancelar
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
