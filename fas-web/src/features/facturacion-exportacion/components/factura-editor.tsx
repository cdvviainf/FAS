'use client'

import { Fragment, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Icons } from '@/components/icons'
import { AlertModal } from '@/components/modal/alert-modal'
import { formatMonto } from '@/lib/format'
import { TipoCambioFecha } from '@/components/shared/tipo-cambio-fecha'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { facturasKeys } from '../queries'
import { facturaExportacionService, hoyFecha, proformaService } from '../service'
import { DIMENSION_LABELS } from '../types'
import type { DimensionProforma, FacturaExportacion, ProformaLineaSugerida } from '../types'
import { FilaSeparacion, formatUnitarioSii, IncluirLoteCheckbox, SeparacionCantidadesControl } from './separacion-lote-controles'
import {
  aplicarSeparacionGeneral,
  aplicarSeparacionLinea,
  hayPrecioNegativo,
  montoLinea as calcularMontoLinea,
  separacionGeneral,
} from '../separacion-lote'

// "YYYY-MM-DD" para el input date desde una fecha ISO (o null).
function aFechaInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : ''
}

const ITEM = 'FACT_EXPORTACION'
const TODAS_LAS_DIMENSIONES: DimensionProforma[] = ['VARIEDAD', 'ARTICULO', 'CALIBRE', 'CATEGORIA', 'MARCA']

function lineasDesdeFactura(factura: FacturaExportacion): ProformaLineaSugerida[] {
  return factura.lineas.map((l) => ({
    descripcion: l.descripcion,
    especieId: l.especieId,
    variedadId: l.variedadId,
    articuloId: l.articuloId,
    calibreId: l.calibreId,
    categoriaId: l.categoriaId,
    etiquetaId: l.etiquetaId,
    cantidadCajas: l.cantidadCajas,
    montoLinea: Number(l.montoLinea),
    precioUnitario: Number(l.precioUnitario),
    separacion:
      l.separacionDescripcion != null && l.separacionPrecioUnitario != null
        ? { descripcion: l.separacionDescripcion, precioUnitario: Number(l.separacionPrecioUnitario) }
        : null,
  }))
}

// Separación general inicial = la de la primera línea separada (todas nacen con
// el mismo texto/valor general; el valor puede ajustarse por línea).
function separacionInicial(factura: FacturaExportacion): { activa: boolean; texto: string; valor: string } {
  const l = factura.lineas.find((x) => x.separacionDescripcion != null && x.separacionPrecioUnitario != null)
  return l
    ? { activa: true, texto: l.separacionDescripcion ?? '', valor: String(Number(l.separacionPrecioUnitario)) }
    : { activa: false, texto: '', valor: '' }
}

export function FacturaEditor({ factura }: { factura: FacturaExportacion }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const embarqueId = factura.embarque.id

  const [dimensiones, setDimensiones] = useState<DimensionProforma[]>(factura.dimensionesAgrupacion)
  const [lineas, setLineas] = useState<ProformaLineaSugerida[]>(() => lineasDesdeFactura(factura))
  const [regrupando, setRegrupando] = useState(false)
  // "Separar cantidades" (2026-11-10): texto y valor general aplicados a cada línea.
  const [sepInicial] = useState(() => separacionInicial(factura))
  const [sepActiva, setSepActiva] = useState(sepInicial.activa)
  const [sepTexto, setSepTexto] = useState(sepInicial.texto)
  const [sepValor, setSepValor] = useState(sepInicial.valor)
  const [confirmarFirma, setConfirmarFirma] = useState(false)
  // Cambios locales sin persistir: mientras `dirty`, el temporal enviado no
  // refleja la pantalla, así que Firmar se bloquea y Enviar guarda primero
  // (FAS-COB-F1-007).
  const [dirty, setDirty] = useState(false)

  const [idioma, setIdioma] = useState<'ES' | 'EN'>(factura.idioma === 'EN' ? 'EN' : 'ES')
  // Sugerir hoy si la Factura aún no tiene fecha (la fecha es obligatoria).
  const [fechaDocumento, setFechaDocumento] = useState<string>(aFechaInput(factura.fechaDocumento) || hoyFecha())

  const clausula = factura.embarque.notaVenta?.clausulaVenta ?? null
  const requiereFlete = clausula?.requiereFlete ?? false
  const requiereSeguro = clausula?.requiereSeguro ?? false
  const [montoFlete, setMontoFlete] = useState<string>(factura.montoFlete ?? '')
  const [montoSeguro, setMontoSeguro] = useState<string>(factura.montoSeguro ?? '')
  // Modo del flete: false = resta al precio de venta (default); true = suma.
  const [fleteSumaAlPrecio, setFleteSumaAlPrecio] = useState<boolean>(factura.fleteSumaAlPrecio)

  // Tipo de cambio: solo aplica si la moneda no es la base (CLP). Lo exige el SII
  // para emitir el DTE 110 en moneda extranjera.
  const esMonedaExtranjera = factura.moneda.codigo !== 'CLP'
  const [tipoCambio, setTipoCambio] = useState<string>(factura.tipoCambio ?? '')
  const [fechaTipoCambio, setFechaTipoCambio] = useState<string | null>(factura.fechaTipoCambio)
  // Fuente del TC traído por API en esta sesión (no se persiste; solo informativa).
  const [fuenteTipoCambio, setFuenteTipoCambio] = useState<string | null>(null)
  const [observaciones, setObservaciones] = useState<string>(factura.observaciones ?? '')

  // El DTE del SII (110) se emite siempre en español (2026-11-13): el idioma de
  // la Factura solo afecta la pantalla, así que no bloquea el envío al SII.

  // Estado del flujo SII (derivado del DocumentoDte): borrador enviado = temporal.
  const borradorEnviado = factura.dte?.estado === 'TEMPORAL_CREADO'
  const esRechazada = factura.estado === 'RECHAZADA'

  const montoTotal = lineas.reduce((acc, l) => acc + l.montoLinea, 0)
  // Modo resta (default): el precio de venta (montoTotal) es el CIF; el FOB de la
  // mercadería = montoTotal − flete − seguro. Modo suma (fleteSumaAlPrecio): el
  // precio de venta ya es el FOB; el flete/seguro se suman → total cláusula mayor.
  const fleteNum = requiereFlete ? Number(montoFlete) || 0 : 0
  const seguroNum = requiereSeguro ? Number(montoSeguro) || 0 : 0
  const subtotalFob = fleteSumaAlPrecio ? Math.round(montoTotal * 100) / 100 : Math.round((montoTotal - fleteNum - seguroNum) * 100) / 100
  const totalCif = Math.round((subtotalFob + fleteNum + seguroNum) * 100) / 100
  // Detalle tal como irá al documento del SII (espejo de construirPayloadDte,
  // 2026-11-17): con Flete/Seguro, resta → la fruta a FOB (unitario × factor,
  // 6 decimales); suma → al precio de cierre. Flete/Seguro siempre como ítems.
  const conFleteSeguro = requiereFlete || requiereSeguro
  const factorSii =
    fleteSumaAlPrecio || montoTotal <= 0 || fleteNum + seguroNum <= 0 ? 1 : (montoTotal - fleteNum - seguroNum) / montoTotal
  const unitarioSii = (precioCierre: number) => Math.round(precioCierre * factorSii * 1_000_000) / 1_000_000
  const r2 = (n: number) => Math.round(n * 100) / 100
  const totalDocumentoSii = r2(
    lineas.reduce(
      (acc, l) =>
        acc +
        r2(l.cantidadCajas * unitarioSii(l.precioUnitario)) +
        (l.separacion ? r2(l.cantidadCajas * unitarioSii(l.separacion.precioUnitario)) : 0),
      0,
    ) +
      fleteNum +
      seguroNum,
  )

  async function toggleDimension(dim: DimensionProforma, marcado: boolean) {
    const nuevas = marcado ? [...dimensiones, dim] : dimensiones.filter((d) => d !== dim)
    setDimensiones(nuevas)
    setDirty(true)
    // Reagrupar recalcula las líneas canónicas contra los pallets reales (mismo
    // endpoint que la Proforma) — resetea los precios a los sugeridos.
    setRegrupando(true)
    try {
      const res = await proformaService.sugerirLineas(embarqueId, nuevas)
      // Las líneas nuevas vuelven a llevar la separación general vigente.
      setLineas(aplicarSeparacionGeneral(res.data, separacionGeneral(sepActiva, sepTexto, sepValor)))
    } catch {
      toast.error('No se pudieron recalcular las líneas')
    } finally {
      setRegrupando(false)
    }
  }

  function actualizarLinea(index: number, cambios: Partial<ProformaLineaSugerida>) {
    setDirty(true)
    setLineas((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l
        const actualizada = { ...l, ...cambios }
        actualizada.montoLinea = calcularMontoLinea(actualizada.cantidadCajas, actualizada.precioUnitario, actualizada.separacion)
        return actualizada
      }),
    )
  }

  function cambiarSeparacion(cambios: { activa?: boolean; texto?: string; valor?: string }) {
    const activa = cambios.activa ?? sepActiva
    const texto = cambios.texto ?? sepTexto
    const valor = cambios.valor ?? sepValor
    setSepActiva(activa)
    setSepTexto(texto)
    setSepValor(valor)
    setDirty(true)
    setLineas((prev) => aplicarSeparacionGeneral(prev, separacionGeneral(activa, texto, valor)))
  }

  function cambiarValorSeparacion(index: number, valor: number) {
    setDirty(true)
    setLineas((prev) =>
      prev.map((l, i) =>
        i === index && l.separacion ? aplicarSeparacionLinea(l, { descripcion: l.separacion.descripcion, precioUnitario: valor }) : l,
      ),
    )
  }

  // Validación local de "Separar cantidades" antes de guardar (el backend
  // también la exige). Devuelve el mensaje de error o null.
  function errorSeparacion(): string | null {
    if (sepActiva && !separacionGeneral(sepActiva, sepTexto, sepValor)) {
      return 'Separar cantidades: indica el texto y un valor unitario mayor a 0'
    }
    if (lineas.some((l) => l.separacion && !(l.separacion.precioUnitario > 0))) {
      return 'Separar cantidades: el valor separado de cada línea debe ser mayor a 0'
    }
    if (hayPrecioNegativo(lineas)) return 'Separar cantidades: el valor separado no puede superar el precio de la línea'
    return null
  }

  const guardar = useMutation({
    mutationFn: () => {
      const errSep = errorSeparacion()
      if (errSep) return Promise.reject(new Error(errSep))
      return facturaExportacionService.actualizar(factura.id, {
        dimensiones,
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
        idioma,
        fechaDocumento: fechaDocumento || null,
        montoFlete: requiereFlete ? Number(montoFlete) || 0 : null,
        montoSeguro: requiereSeguro ? Number(montoSeguro) || 0 : null,
        fleteSumaAlPrecio,
        tipoCambio: esMonedaExtranjera ? Number(tipoCambio) || null : null,
        // Fecha de la paridad observada (la real del Banco Central cuando viene
        // de "Obtener"); null en ingreso manual → el backend sella con la fecha
        // de edición. BRT-R1-003.
        fechaTipoCambio: esMonedaExtranjera ? (fechaTipoCambio ? fechaTipoCambio.slice(0, 10) : null) : null,
        observaciones: observaciones.trim() || null,
      })
    },
    onSuccess: () => {
      setDirty(false)
      toast.success('Factura guardada')
      queryClient.invalidateQueries({ queryKey: facturasKeys.detalle(factura.id) })
      queryClient.invalidateQueries({ queryKey: facturasKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar la Factura'),
  })

  function invalidarTodo() {
    queryClient.invalidateQueries({ queryKey: facturasKeys.detalle(factura.id) })
    queryClient.invalidateQueries({ queryKey: facturasKeys.porEmbarque(factura.embarqueId) })
    queryClient.invalidateQueries({ queryKey: facturasKeys.all })
  }

  // Enviar borrador = guardar primero (persiste idioma/fecha/precios/flete y
  // descarta el temporal viejo) y luego crear el temporal fresco desde lo
  // persistido — así el temporal SIEMPRE refleja la pantalla (FAS-COB-F1-007).
  const enviarSii = useMutation({
    mutationFn: async () => {
      await guardar.mutateAsync()
      return facturaExportacionService.enviarSii(factura.id)
    },
    onSuccess: () => { setDirty(false); toast.success('Borrador enviado al SII') },
    onError: (e: Error) => toast.error(e.message || 'Error al enviar el borrador al SII'),
    // Refresca en éxito y en error: el backend puede haber cambiado el estado del
    // DocumentoDte aunque la operación termine en error (FAS-COB-F1-002).
    onSettled: () => invalidarTodo(),
  })

  const firmar = useMutation({
    mutationFn: () => facturaExportacionService.firmar(factura.id),
    onSuccess: () => { toast.success('Factura firmada (timbrada)') },
    onError: (e: Error) => toast.error(e.message || 'Error al firmar el DTE'),
    // Un rechazo del SII deja la Factura en RECHAZADA en el backend: hay que
    // refetch en error también para reflejar el estado y el motivo (FAS-COB-F1-002).
    onSettled: () => { setConfirmarFirma(false); invalidarTodo() },
  })

  const obtenerTc = useMutation({
    // Envía la fechaDocumento del formulario (aún sin guardar) para que la
    // paridad sea la de esa fecha, no la de hoy (2026-10-06).
    mutationFn: () => facturaExportacionService.obtenerTipoCambio(factura.id, fechaDocumento || undefined),
    onSuccess: ({ data }) => {
      setTipoCambio(String(data.valor))
      setFechaTipoCambio(data.fecha)
      setFuenteTipoCambio(data.fuente ?? null)
      setDirty(true)
      toast.success(`Tipo de cambio ${data.valor} CLP/${data.moneda} (${data.fecha})`)
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo obtener el tipo de cambio'),
  })

  const reabrir = useMutation({
    mutationFn: () => facturaExportacionService.reabrir(factura.id),
    onSuccess: () => { toast.success('Factura reabierta como borrador'); invalidarTodo() },
    onError: (e: Error) => toast.error(e.message || 'Error al reabrir la Factura'),
  })

  // Faltantes del panel pre-vuelo (receptor + bloque Aduana): bloquean el envío
  // al SII, igual que el gate del backend (2026-11-07).
  const faltanDatosSii = (factura.validacion?.faltantes.length ?? 0) > 0

  // Validaciones comunes antes de tocar el SII.
  function validarPrevio(): boolean {
    if (!fechaDocumento) {
      toast.error('La fecha del documento es obligatoria')
      return false
    }
    if (requiereFlete && (!montoFlete || Number(montoFlete) <= 0)) {
      toast.error('La cláusula de venta exige informar el monto de Flete')
      return false
    }
    if (requiereSeguro && (!montoSeguro || Number(montoSeguro) <= 0)) {
      toast.error('La cláusula de venta exige informar el monto de Seguro')
      return false
    }
    if ((requiereFlete || requiereSeguro) && subtotalFob <= 0) {
      toast.error('El Flete y el Seguro no pueden igualar ni superar el valor de venta')
      return false
    }
    if (esMonedaExtranjera && (!tipoCambio || Number(tipoCambio) <= 0)) {
      toast.error('Indica el tipo de cambio (el SII lo exige para facturar en moneda extranjera)')
      return false
    }
    if (faltanDatosSii) {
      toast.error(`No se puede enviar al SII hasta completar: ${factura.validacion!.faltantes.join('; ')}`)
      return false
    }
    return true
  }

  // Diagnóstico: abre en una pestaña nueva el payload exacto que se manda a
  // simpleDTE (+ resumen de códigos Aduana), sin enviar nada.
  const verPayload = useMutation({
    mutationFn: () => facturaExportacionService.previsualizarPayloadDte(factura.id),
    onSuccess: ({ data }) => {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer')
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo obtener el payload'),
  })

  // Rescata el PDF del borrador (DTE temporal) desde LibreDTE y lo abre.
  const verBorrador = useMutation({
    mutationFn: () => facturaExportacionService.verPdfBorrador(factura.id),
    onError: (e: Error) => toast.error(e.message || 'No se pudo obtener el PDF del borrador'),
  })

  function handleEnviarSii() {
    if (!validarPrevio()) return
    enviarSii.mutate()
  }
  function handleFirmar() {
    if (dirty) {
      toast.error('Tienes cambios sin guardar — envía el borrador al SII antes de firmar')
      return
    }
    if (!borradorEnviado) {
      toast.error('Primero envía el borrador al SII')
      return
    }
    if (!validarPrevio()) return
    setConfirmarFirma(true)
  }

  return (
    <div className='max-w-5xl space-y-4'>
      <div className='flex items-start justify-between'>
        <div>
          <h2 className='flex items-center gap-2 text-xl font-semibold'>
            Factura {factura.codigo}
            <Badge variant={esRechazada ? 'destructive' : borradorEnviado ? 'default' : 'secondary'}>
              {esRechazada ? 'Rechazada' : borradorEnviado ? 'Borrador enviado al SII' : 'Borrador'}
            </Badge>
          </h2>
          <dl className='text-muted-foreground mt-1 grid gap-x-2 text-sm sm:grid-cols-[auto_1fr]'>
            <dt className='font-medium'>Embarque:</dt><dd>{factura.embarque.numeroInstructivo}</dd>
            <dt className='font-medium'>Cliente:</dt><dd>{factura.cliente.descripcion}</dd>
            <dt className='font-medium'>Moneda:</dt><dd>{factura.moneda.codigo}</dd>
            {factura.condicionPago && (
              <>
                <dt className='font-medium'>Condición de pago:</dt><dd>{factura.condicionPago.descripcion}</dd>
              </>
            )}
            {factura.proforma && (
              <>
                <dt className='font-medium'>Proforma:</dt><dd>{factura.proforma.codigo}</dd>
              </>
            )}
          </dl>
        </div>
      </div>

      {esRechazada && factura.errorMensajeSii && (
        <div className='rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive'>
          <p className='font-medium'>El SII rechazó el timbrado</p>
          <p className='text-xs'>{factura.errorMensajeSii}</p>
        </div>
      )}

      {factura.validacion && (
        <Card>
          <CardHeader className='flex-row items-center justify-between gap-2 space-y-0'>
            <CardTitle className='text-sm'>Datos para el SII (receptor y bloque Aduana)</CardTitle>
            {factura.validacion.faltantes.length > 0 ? (
              <Badge variant='destructive'>Faltan {factura.validacion.faltantes.length} dato(s)</Badge>
            ) : (
              <Badge className='bg-emerald-600'>Completo</Badge>
            )}
          </CardHeader>
          <CardContent className='space-y-3'>
            {factura.validacion.faltantes.length > 0 && (
              <p className='text-destructive text-xs'>
                Completa los datos del cliente marcados en la ficha de la entidad (Entidades) y el{' '}
                <span className='font-medium'>Código de Aduana (SII)</span> del dato marcado (en el mantenedor de
                Cláusula de Venta, Modalidad, Tipo de Embarque, Puerto o País) o selecciónalo en el Cierre Comercial /
                Embarque. El envío al SII queda bloqueado hasta completarlo.
              </p>
            )}
            {/* Lista explícita de faltantes (2026-11-17): incluye requisitos que no
                tienen fila propia en el panel (DUS, emisor, cuotas/vencimiento,
                sello/naviera del contenedor), que antes solo sumaban al contador. */}
            {factura.validacion.faltantes.length > 0 && (
              <ul className='text-destructive list-disc space-y-0.5 pl-5 text-xs font-medium'>
                {factura.validacion.faltantes.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
            {/* Receptor (cliente extranjero) — 2026-11-07. Bloquea igual que Aduana. */}
            {factura.validacion.receptor?.length > 0 && (
              <div className='rounded-md border p-3'>
                <p className='mb-1 text-xs font-medium'>Receptor (cliente)</p>
                <table className='w-full text-sm'>
                  <tbody>
                    {factura.validacion.receptor.map((c) => (
                      <tr key={c.campo} className={c.falta ? 'text-destructive' : ''}>
                        <td className='w-40 py-0.5 pr-3'>{c.etiqueta} <span className='text-destructive'>*</span></td>
                        <td className='py-0.5'>
                          {c.valor ?? `⚠ Sin ${c.etiqueta.toLowerCase()}`}
                          {c.valor != null && c.falta && <span className='font-medium'> ⚠ supera 20 caracteres</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className='overflow-x-auto'>
              <table className='w-full text-sm'>
                <thead>
                  <tr className='text-muted-foreground text-left text-xs'>
                    <th className='py-1 pr-3 font-medium'>Campo</th>
                    <th className='py-1 pr-3 font-medium'>Valor</th>
                    <th className='py-1 font-medium'>Código SII</th>
                  </tr>
                </thead>
                <tbody>
                  {factura.validacion.bloqueAduana.map((it) => (
                    <tr key={it.etiqueta} className={it.falta ? 'text-destructive' : ''}>
                      <td className='py-1 pr-3'>
                        {it.etiqueta}
                        {it.requerido && <span className='text-destructive'> *</span>}
                      </td>
                      <td className='py-1 pr-3'>{it.valor ?? (it.requerido ? '⚠ Sin dato' : '—')}</td>
                      <td className='py-1'>
                        {it.codigoAduana?.trim()
                          ? it.codigoAduana
                          : it.requerido
                            ? <span className='font-medium'>⚠ Falta código de Aduana</span>
                            : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Transporte y pesos (informativo; el DUS sí es obligatorio — decisión 2026-11-13). */}
            <dl className='text-muted-foreground grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr_auto_1fr]'>
              <dt className='font-medium'>Naviera:</dt><dd>{factura.validacion.transporte.naviera ?? '—'}</dd>
              <dt className='font-medium'>Nave:</dt><dd>{factura.validacion.transporte.nave ?? '—'}</dd>
              <dt className='font-medium'>Booking:</dt><dd>{factura.validacion.transporte.booking ?? '—'}</dd>
              <dt className='font-medium'>Contenedor:</dt><dd>{factura.validacion.transporte.contenedor ?? '—'}</dd>
              <dt className='font-medium'>Sello:</dt><dd>{factura.validacion.transporte.sello ?? '—'}</dd>
              <dt className='font-medium'>B/L (AWB):</dt><dd>{factura.validacion.transporte.awbBl ?? '—'}</dd>
              <dt className={factura.validacion.transporte.dus ? 'font-medium' : 'text-destructive font-medium'}>DUS: <span className='text-destructive'>*</span></dt>
              <dd className={factura.validacion.transporte.dus ? undefined : 'text-destructive font-medium'}>{factura.validacion.transporte.dus ?? '⚠ Sin DUS'}</dd>
              <dt className='font-medium'>Bultos (cajas):</dt><dd>{factura.validacion.pesos.totBultos}</dd>
              <dt className='font-medium'>Peso neto:</dt><dd>{factura.validacion.pesos.pesoNeto != null ? `${factura.validacion.pesos.pesoNeto} kg` : '—'}</dd>
              <dt className='font-medium'>Peso bruto:</dt><dd>{factura.validacion.pesos.pesoBruto != null ? `${factura.validacion.pesos.pesoBruto} kg` : '—'}</dd>
            </dl>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className='text-sm'>Documento</CardTitle></CardHeader>
        <CardContent className='flex flex-wrap items-end gap-4'>
          <div className='space-y-1.5'>
            <Label>Idioma</Label>
            <Select value={idioma} onValueChange={(v) => { setIdioma(v as 'ES' | 'EN'); setDirty(true) }}>
              <SelectTrigger className='h-9 w-40'><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value='ES'>Español</SelectItem>
                <SelectItem value='EN'>Inglés</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1.5'>
            <Label>Fecha del documento</Label>
            <Input type='date' value={fechaDocumento} onChange={(e) => { setFechaDocumento(e.target.value); setDirty(true) }} className='h-9 w-44' disabled={!puedeEscribir} />
          </div>
          {esMonedaExtranjera && (
            <div className='space-y-1.5'>
              <Label>Tipo de cambio (CLP/{factura.moneda.codigo})</Label>
              <div className='flex items-center gap-2'>
                <Input
                  type='number'
                  min={0}
                  step='0.0001'
                  value={tipoCambio}
                  onChange={(e) => { setTipoCambio(e.target.value); setFechaTipoCambio(null); setDirty(true) }}
                  className='h-9 w-32 text-right'
                  disabled={!puedeEscribir}
                />
                <Button type='button' variant='outline' size='sm' onClick={() => obtenerTc.mutate()} isLoading={obtenerTc.isPending} disabled={!puedeEscribir}>
                  <Icons.download className='mr-2 h-4 w-4' /> Obtener
                </Button>
              </div>
              <TipoCambioFecha fecha={fechaTipoCambio} fuente={fechaTipoCambio ? fuenteTipoCambio : null} />
              <p className='text-muted-foreground text-xs'>El SII lo exige para facturar en moneda extranjera.</p>
            </div>
          )}
          <div className='w-full space-y-1.5'>
            <div className='flex items-center justify-between gap-4'>
              <Label>Observaciones</Label>
              <IncluirLoteCheckbox
                observaciones={observaciones}
                numeroInstructivo={factura.embarque.numeroInstructivo ?? null}
                disabled={!puedeEscribir}
                onChange={(v) => { setObservaciones(v); setDirty(true) }}
              />
            </div>
            <Textarea
              value={observaciones}
              onChange={(e) => { setObservaciones(e.target.value); setDirty(true) }}
              rows={3}
              maxLength={100}
              placeholder='Observaciones libres del documento (máx. 100 caracteres)'
              disabled={!puedeEscribir}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className='text-sm'>Agrupación de líneas</CardTitle></CardHeader>
        <CardContent className='space-y-3'>
          <p className='text-muted-foreground text-xs'>
            Especie siempre se factura por separado. Marca qué más quieres desglosar (al cambiar, se recalculan las líneas).
          </p>
          <div className='flex flex-wrap gap-4'>
            {TODAS_LAS_DIMENSIONES.map((dim) => (
              <label key={dim} className='flex items-center gap-2 text-sm'>
                <Checkbox
                  checked={dimensiones.includes(dim)}
                  disabled={regrupando || !puedeEscribir}
                  onCheckedChange={(c) => toggleDimension(dim, !!c)}
                />
                {DIMENSION_LABELS[dim]}
              </label>
            ))}
          </div>
          <SeparacionCantidadesControl
            activa={sepActiva}
            texto={sepTexto}
            valor={sepValor}
            disabled={regrupando || !puedeEscribir}
            onChange={cambiarSeparacion}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className='text-sm'>Líneas</CardTitle></CardHeader>
        <CardContent>
          {regrupando ? (
            <p className='text-muted-foreground text-sm'>Recalculando...</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Descripción</TableHead>
                  <TableHead className='text-right'>Cajas</TableHead>
                  <TableHead className='w-36 text-right'>{conFleteSeguro ? 'Precio Cierre' : 'Precio Unitario'}</TableHead>
                  {conFleteSeguro && <TableHead className='w-36 text-right'>Precio Unitario</TableHead>}
                  <TableHead className='w-36 text-right'>Total Línea</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lineas.map((l, i) => (
                  <Fragment key={i}>
                  <TableRow>
                    {/* Descripción derivada de los mantenedores según idioma (se
                        arma en el PDF/DTE); no es texto libre. */}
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
                        disabled={!puedeEscribir}
                      />
                    </TableCell>
                    {conFleteSeguro && (
                      <TableCell className='text-right tabular-nums'>{formatUnitarioSii(unitarioSii(l.precioUnitario))}</TableCell>
                    )}
                    <TableCell className='text-right tabular-nums'>
                      {conFleteSeguro
                        ? formatMonto(r2(l.cantidadCajas * unitarioSii(l.precioUnitario)))
                        : formatMonto(l.separacion ? Math.round(l.precioUnitario * l.cantidadCajas * 100) / 100 : l.montoLinea)}
                    </TableCell>
                  </TableRow>
                  <FilaSeparacion
                    linea={l}
                    disabled={!puedeEscribir}
                    onValorChange={(v) => cambiarValorSeparacion(i, v)}
                    unitarioSii={conFleteSeguro ? unitarioSii : undefined}
                  />
                  </Fragment>
                ))}
                {/* Flete/Seguro como ítems propios del documento del SII. */}
                {requiereFlete && (
                  <TableRow>
                    <TableCell className='text-sm'>FLETE</TableCell>
                    <TableCell className='text-right tabular-nums'>1</TableCell>
                    <TableCell />
                    <TableCell className='text-right tabular-nums'>{formatUnitarioSii(fleteNum)}</TableCell>
                    <TableCell className='text-right tabular-nums'>{formatMonto(fleteNum)}</TableCell>
                  </TableRow>
                )}
                {requiereSeguro && (
                  <TableRow>
                    <TableCell className='text-sm'>SEGURO</TableCell>
                    <TableCell className='text-right tabular-nums'>1</TableCell>
                    <TableCell />
                    <TableCell className='text-right tabular-nums'>{formatUnitarioSii(seguroNum)}</TableCell>
                    <TableCell className='text-right tabular-nums'>{formatMonto(seguroNum)}</TableCell>
                  </TableRow>
                )}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className='text-right tabular-nums'>{formatMonto(lineas.reduce((a, l) => a + l.cantidadCajas, 0), 0)}</TableCell>
                  <TableCell />
                  {conFleteSeguro && <TableCell />}
                  <TableCell className='text-right tabular-nums'>
                    {factura.moneda.codigo} {formatMonto(conFleteSeguro ? totalDocumentoSii : montoTotal)}
                  </TableCell>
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
                onCheckedChange={(v) => { setFleteSumaAlPrecio(v); setDirty(true) }}
                disabled={!puedeEscribir}
              />
              <label htmlFor='fleteSumaAlPrecio' className='text-sm font-medium'>El flete/seguro se suma al precio de venta</label>
            </div>
            <p className='text-muted-foreground text-xs'>
              {fleteSumaAlPrecio
                ? 'El precio de venta es el valor FOB de la mercadería; el Flete y el Seguro se SUMAN encima. El total de la cláusula (CIF) y las cuotas = precio + flete + seguro.'
                : 'El Flete y el Seguro son un monto cerrado dentro del total: restan al valor de venta para obtener el valor FOB de la mercadería (lo que se timbra en el detalle del DTE). El total y las cuotas siguen sobre el valor de la cláusula.'}
            </p>
            <div className='flex flex-wrap gap-4'>
              {requiereFlete && (
                <div className='space-y-1.5'>
                  <label className='text-sm font-medium'>Flete ({factura.moneda.codigo}) *</label>
                  <Input
                    type='number'
                    min={0}
                    step='0.01'
                    value={montoFlete}
                    onChange={(e) => { setMontoFlete(e.target.value); setDirty(true) }}
                    className='h-8 w-40 text-right'
                    disabled={!puedeEscribir}
                  />
                </div>
              )}
              {requiereSeguro && (
                <div className='space-y-1.5'>
                  <label className='text-sm font-medium'>Seguro ({factura.moneda.codigo}) *</label>
                  <Input
                    type='number'
                    min={0}
                    step='0.01'
                    value={montoSeguro}
                    onChange={(e) => { setMontoSeguro(e.target.value); setDirty(true) }}
                    className='h-8 w-40 text-right'
                    disabled={!puedeEscribir}
                  />
                </div>
              )}
            </div>
            <div className='space-y-1 border-t pt-2 text-sm tabular-nums'>
              <div className='flex justify-between'>
                <span className='text-muted-foreground'>Valor FOB (mercadería)</span>
                <span>{factura.moneda.codigo} {formatMonto(subtotalFob)}</span>
              </div>
              {requiereFlete && (
                <div className='flex justify-between'>
                  <span className='text-muted-foreground'>Flete</span>
                  <span>{factura.moneda.codigo} {formatMonto(fleteNum)}</span>
                </div>
              )}
              {requiereSeguro && (
                <div className='flex justify-between'>
                  <span className='text-muted-foreground'>Seguro</span>
                  <span>{factura.moneda.codigo} {formatMonto(seguroNum)}</span>
                </div>
              )}
              <div className='flex justify-between font-semibold'>
                <span>Total (valor cláusula)</span>
                <span>{factura.moneda.codigo} {formatMonto(totalCif)}</span>
              </div>
              <p className='text-muted-foreground pt-1 text-xs'>
                {fleteSumaAlPrecio
                  ? 'En el documento del SII el flete/seguro va como ítem aparte: precio de cierre + flete = total.'
                  : 'En el documento del SII la fruta va a valor FOB (precio de cierre − flete) y el flete/seguro como ítem aparte: total = precio de cierre.'}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {puedeEscribir && (
        <div className='flex flex-wrap gap-2'>
          <Button variant='outline' onClick={() => guardar.mutate()} isLoading={guardar.isPending} disabled={regrupando}>
            <Icons.check className='mr-2 h-4 w-4' /> Guardar
          </Button>
          <Button variant='ghost' size='sm' onClick={() => verPayload.mutate()} isLoading={verPayload.isPending} title='Ver el JSON exacto que se manda al SII (diagnóstico)'>
            <Icons.page className='mr-2 h-4 w-4' /> Ver payload SII
          </Button>
          {borradorEnviado && (
            <Button variant='ghost' size='sm' onClick={() => verBorrador.mutate()} isLoading={verBorrador.isPending} title='Rescata el PDF del borrador desde LibreDTE'>
              <Icons.page className='mr-2 h-4 w-4' /> Ver borrador (PDF)
            </Button>
          )}
          {esRechazada && (
            <Button variant='outline' onClick={() => reabrir.mutate()} isLoading={reabrir.isPending}>
              <Icons.edit className='mr-2 h-4 w-4' /> Reabrir para editar
            </Button>
          )}
          {/* Paso 1: enviar el borrador al SII (crea el DTE temporal). */}
          <Button
            variant={borradorEnviado ? 'outline' : 'default'}
            onClick={handleEnviarSii}
            isLoading={enviarSii.isPending}
            disabled={regrupando || lineas.length === 0 || faltanDatosSii}
            title={faltanDatosSii ? 'Completa los datos marcados en rojo en «Datos para el SII»' : undefined}
          >
            <Icons.upload className='mr-2 h-4 w-4' /> {borradorEnviado ? 'Reenviar borrador al SII' : 'Enviar borrador al SII'}
          </Button>
          {/* Paso 2: firmar (timbrar el folio real). Habilitado tras enviar y
              sin cambios sin guardar (FAS-COB-F1-007). */}
          <Button onClick={handleFirmar} disabled={regrupando || lineas.length === 0 || !borradorEnviado || dirty}>
            <Icons.billing className='mr-2 h-4 w-4' /> Firmar (timbrar)
          </Button>
          {dirty && <p className='w-full text-xs text-muted-foreground'>Tienes cambios sin guardar. Envía el borrador al SII para incluirlos antes de firmar.</p>}
        </div>
      )}

      <AlertModal
        isOpen={confirmarFirma}
        onClose={() => setConfirmarFirma(false)}
        onConfirm={() => firmar.mutate()}
        loading={firmar.isPending}
        title='Firmar Factura de Exportación (DTE 110)'
        description='Se timbrará el documento con folio real ante el SII vía LibreDTE. Esta acción no se puede deshacer.'
      />
    </div>
  )
}
