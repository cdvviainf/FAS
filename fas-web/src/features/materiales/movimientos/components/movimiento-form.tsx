'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AlertModal } from '@/components/modal/alert-modal'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { entidadesService } from '@/features/entidades/service'
import { createMantenedorService } from '@/features/mantenedor-simple/service'
import { articulosService } from '../../articulos/service'
import { tiposMovimientoService } from '../../tipos-movimiento/service'
import { ordenesCompraMaterialService } from '../../ordenes-compra/service'
import { ordenesCompraMaterialKeys } from '../../ordenes-compra/queries'
import { movimientosService } from '../service'
import { movimientosKeys, movimientoDetailOptions } from '../queries'
import { ESTADO_MOVIMIENTO_LABELS } from '../types'
import { RecepcionOcDialog } from './recepcion-oc-dialog'
import type { MovimientoDetalleInput, MovimientoDetalleItem, MovimientoUpdateInput, ErrorImportacionFila } from '../types'

const bodegasService = createMantenedorService('bodegas')

const ITEM = 'OPER_MATERIALES'

// Fecha local de hoy 'AAAA-MM-DD' (no UTC: de noche en Chile ya sería mañana).
function hoy(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Cantidad/precio se escriben como texto (2026-12-01): con `value={n || ''}`
// el 0 inicial se borraba y no se podía digitar 0,00234. Coma o punto decimal.
function parseDecimal(texto: string): number {
  const t = texto.trim().replace(',', '.')
  if (t === '' || t === '.') return NaN
  return /^\d*\.?\d*$/.test(t) ? Number(t) : NaN
}

function toIsoLocal(dateOnly: boolean, value: string): string {
  if (dateOnly) return new Date(`${value}T00:00:00`).toISOString()
  return new Date(value).toISOString()
}

interface HeaderFields {
  entidadId: number | null
  // Solo clase ENTRADA (R22); obligatoria si el tipo tiene requiereOC.
  ordenCompraMaterialId: number | null
  fechaMovimiento: string
  bodegaOrigenId: number | null
  bodegaDestinoId: number | null
  guiaReferencia: string
  observacion: string
  transporteEntidadId: number | null
  choferRut: string
  choferNombre: string
  placaCamion: string
  placaRemolque: string
  // Solo fecha 'AAAA-MM-DD' (2026-12-01); se sugiere el día de hoy.
  horaSalida: string
  horaEstimadaLlegada: string
}

const HEADER_EMPTY: HeaderFields = {
  entidadId: null,
  ordenCompraMaterialId: null,
  fechaMovimiento: new Date().toISOString().slice(0, 10),
  bodegaOrigenId: null,
  bodegaDestinoId: null,
  guiaReferencia: '',
  observacion: '',
  transporteEntidadId: null,
  choferRut: '',
  choferNombre: '',
  placaCamion: '',
  placaRemolque: '',
  horaSalida: hoy(),
  horaEstimadaLlegada: hoy(),
}

const LINEA_EMPTY: MovimientoDetalleInput = { articuloId: 0, cantidad: 0, precioUnitario: null }

interface MovimientoFormProps {
  movimientoId?: number
}

export function MovimientoForm({ movimientoId }: MovimientoFormProps) {
  const isEdit = !!movimientoId
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)

  const [tipoMovimientoId, setTipoMovimientoId] = useState<number | null>(null)
  const [fechaCrear, setFechaCrear] = useState(() => new Date().toISOString().slice(0, 10))
  const [fields, setFields] = useState<HeaderFields>(HEADER_EMPTY)
  const [linea, setLinea] = useState<MovimientoDetalleInput>(LINEA_EMPTY)
  const [lineaTexto, setLineaTexto] = useState({ cantidad: '', precio: '' })
  const [recepcionOcOpen, setRecepcionOcOpen] = useState(false)
  const [editingLineaId, setEditingLineaId] = useState<number | null>(null)
  const [deleteLineaId, setDeleteLineaId] = useState<number | null>(null)
  const [confirmarOpen, setConfirmarOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [anularOpen, setAnularOpen] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [importErrores, setImportErrores] = useState<ErrorImportacionFila[]>([])

  const { data: movimientoRes, isLoading } = useQuery({ ...movimientoDetailOptions(movimientoId ?? 0), enabled: isEdit })
  const movimiento = movimientoRes?.data

  // Prellenado desde el botón "Registrar ingreso" de una Orden de Compra de
  // Materiales EMITIDA (materiales.md R22, /ordenes-compra/:id) — solo tiene
  // sentido antes de crear el borrador; una vez creado, el vínculo ya quedó
  // guardado en el Movimiento (ver createMutation.onSuccess más abajo).
  const ordenCompraMaterialIdParamRaw = searchParams.get('ordenCompraMaterialId')
  const ordenCompraMaterialIdParam = !isEdit && ordenCompraMaterialIdParamRaw ? Number(ordenCompraMaterialIdParamRaw) : null
  const { data: ocMaterialPrefill } = useQuery({
    queryKey: ['orden-compra-material-prefill', ordenCompraMaterialIdParam],
    queryFn: () => ordenesCompraMaterialService.getById(ordenCompraMaterialIdParam!),
    enabled: !!ordenCompraMaterialIdParam,
    staleTime: 60_000,
  })

  // Si viene desde "Registrar ingreso" de una OC de Materiales, solo tiene
  // sentido un tipo ENTRADA (materiales.md R22 — el vínculo se rechaza para
  // cualquier otra clase) — se filtra acá en vez de dejar que el usuario
  // elija cualquiera y descubra el rechazo recién al fallar el PATCH.
  const { data: tiposMovimiento } = useQuery({
    queryKey: ['tipos-movimiento-options', ordenCompraMaterialIdParam != null ? 'ENTRADA' : 'ALL'],
    queryFn: () => tiposMovimientoService.list({
      modulo: 'MATERIALES', activo: true, limit: 500,
      ...(ordenCompraMaterialIdParam != null ? { clase: 'ENTRADA' as const } : {}),
    }),
    staleTime: 60_000,
  })
  const tipoMovimiento = isEdit ? movimiento?.tipoMovimiento : tiposMovimiento?.data.find((t) => t.id === tipoMovimientoId)

  // Único tipo ENTRADA disponible al venir desde una OC: se preselecciona
  // solo (mismo criterio que dejar elegir cuando hay más de uno).
  useEffect(() => {
    if (ordenCompraMaterialIdParam == null || tipoMovimientoId != null) return
    const opciones = tiposMovimiento?.data ?? []
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preselecciona el único tipo ENTRADA disponible al venir desde "Registrar ingreso" de una OC
    if (opciones.length === 1) setTipoMovimientoId(opciones[0].id)
  }, [ordenCompraMaterialIdParam, tipoMovimientoId, tiposMovimiento])

  const { data: bodegas } = useQuery({
    queryKey: ['bodegas-options-movimiento'],
    queryFn: () => bodegasService.list({ soloActivos: true, limit: 500 }),
    staleTime: 60_000,
  })
  // R27 (2026-12-01): si el movimiento toca una bodega TERCEROS (material en
  // poder de productores/plantas), la entidad es obligatoria aunque el tipo de
  // movimiento no la exija — de ella se deriva el saldo por tercero.
  const esBodegaTerceros = (id: number | null) =>
    id != null && !!(bodegas?.data ?? []).find((b) => b.id === id && (b as { tipos?: string[] }).tipos?.includes('TERCEROS'))
  const claseMov = tipoMovimiento?.clase
  const tocaBodegaTerceros =
    ((claseMov === 'SALIDA' || claseMov === 'TRASLADO') && esBodegaTerceros(fields.bodegaOrigenId)) ||
    ((claseMov === 'ENTRADA' || claseMov === 'TRASLADO') && esBodegaTerceros(fields.bodegaDestinoId))
  const muestraEntidad = !!tipoMovimiento?.entidadRelacionada || tocaBodegaTerceros

  const { data: entidades } = useQuery({
    queryKey: ['entidades-options-movimiento'],
    queryFn: () => entidadesService.list({ limit: 500 }),
    staleTime: 60_000,
    enabled: muestraEntidad,
  })
  const entidadesFiltradas = (entidades?.data ?? []).filter(
    (e) => !tipoMovimiento?.entidadRelacionada || e.tipos.includes(tipoMovimiento.entidadRelacionada),
  )

  const { data: transportistas } = useQuery({
    queryKey: ['entidades-transporte-options'],
    queryFn: () => entidadesService.list({ tipo: 'EMPRESA_TRANSPORTE', limit: 500 }),
    staleTime: 60_000,
    enabled: !!tipoMovimiento?.emiteDTE,
  })

  // OCs de Materiales EMITIDAS para recepcionar (R22) — del proveedor elegido.
  const esEntrada = tipoMovimiento?.clase === 'ENTRADA'
  const { data: ocsRecepcion } = useQuery({
    queryKey: ['oc-recepcion-opciones', fields.entidadId],
    queryFn: () => movimientosService.ordenesCompraRecepcion(fields.entidadId),
    enabled: isEdit && esEntrada,
    staleTime: 30_000,
  })
  const opcionesOc = (() => {
    const lista = (ocsRecepcion?.data ?? []).map((o) => ({ id: o.id, label: `${o.numero} — ${o.entidadProveedor.descripcion}` }))
    // La OC ya vinculada puede no estar EMITIDA (p. ej. quedó RECEPCIONADA).
    const vinculada = movimiento?.ordenCompraMaterial
    if (vinculada && !lista.some((o) => o.id === vinculada.id)) lista.unshift({ id: vinculada.id, label: vinculada.numero })
    return lista
  })()

  const { data: articulos } = useQuery({
    queryKey: ['articulos-options-movimiento'],
    queryFn: () => articulosService.list({ activo: true, limit: 500 }),
    staleTime: 60_000,
  })

  useEffect(() => {
    if (!movimiento) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza el estado local del form con la respuesta del server al cargar/refrescar (mismo patrón que orden-compra-form.tsx)
    setFields({
      entidadId: movimiento.entidadId,
      ordenCompraMaterialId: movimiento.ordenCompraMaterialId,
      fechaMovimiento: movimiento.fechaMovimiento.slice(0, 10),
      bodegaOrigenId: movimiento.bodegaOrigenId,
      bodegaDestinoId: movimiento.bodegaDestinoId,
      guiaReferencia: movimiento.guiaReferencia ?? '',
      observacion: movimiento.observacion ?? '',
      transporteEntidadId: movimiento.transporteEntidadId,
      choferRut: movimiento.choferRut ?? '',
      choferNombre: movimiento.choferNombre ?? '',
      placaCamion: movimiento.placaCamion ?? '',
      placaRemolque: movimiento.placaRemolque ?? '',
      horaSalida: movimiento.horaSalida ? movimiento.horaSalida.slice(0, 10) : hoy(),
      horaEstimadaLlegada: movimiento.horaEstimadaLlegada ? movimiento.horaEstimadaLlegada.slice(0, 10) : hoy(),
    })
  }, [movimiento])

  // Viene de "Registrar ingreso" de la OC: abre la selección de artículos.
  const seleccionarOcParam = isEdit && searchParams.get('seleccionarOc') === '1'
  useEffect(() => {
    if (!seleccionarOcParam || !movimiento?.ordenCompraMaterialId || movimiento.estado !== 'BORRADOR') return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- abre la selección de artículos al llegar desde "Registrar ingreso"
    setRecepcionOcOpen(true)
    router.replace(`/dashboard/operaciones/movimientos/${movimiento.id}`)
  }, [seleccionarOcParam, movimiento, router])

  const createMutation = useMutation({
    mutationFn: () => movimientosService.create({ tipoMovimientoId: tipoMovimientoId!, fechaMovimiento: toIsoLocal(true, fechaCrear) }),
    onSuccess: async (res) => {
      toast.success('Borrador de movimiento creado')
      // Vincula de inmediato con la OC de Materiales que originó este
      // ingreso (R22) y precarga la entidad proveedora — la cabecera recién
      // creada no tiene más datos que tipoMovimientoId/fechaMovimiento, así
      // que un PATCH aparte es la única forma de dejarlo guardado sin que el
      // usuario tenga que escribir el ID a mano.
      if (ordenCompraMaterialIdParam) {
        try {
          await movimientosService.update(res.data.id, {
            ordenCompraMaterialId: ordenCompraMaterialIdParam,
            entidadId: ocMaterialPrefill?.data.entidadProveedorId ?? null,
          })
          // Recepciones parciales (2026-12-01, R22): ya no se precargan todas
          // las líneas — el usuario elige artículos y cantidades en el
          // diálogo de la OC, que se abre al llegar al borrador.
        } catch (e) {
          // Sin vínculo/líneas completos no queda un Movimiento útil para
          // este flujo — se compensa eliminando el borrador recién creado
          // (soft delete, todavía BORRADOR) en vez de redirigir a un registro
          // a medias que el usuario tendría que descubrir y corregir a mano.
          await movimientosService.remove(res.data.id).catch(() => {})
          queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
          toast.error(e instanceof Error ? e.message : 'No se pudo registrar el ingreso contra la Orden de Compra de Materiales — inténtalo de nuevo')
          return
        }
      }
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
      router.push(`/dashboard/operaciones/movimientos/${res.data.id}${ordenCompraMaterialIdParam ? '?seleccionarOc=1' : ''}`)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al crear el movimiento'),
  })

  function buildHeaderPayload(): MovimientoUpdateInput {
    return {
      entidadId: fields.entidadId,
      ...(tipoMovimiento?.clase === 'ENTRADA' ? { ordenCompraMaterialId: fields.ordenCompraMaterialId } : {}),
      fechaMovimiento: toIsoLocal(true, fields.fechaMovimiento),
      bodegaOrigenId: fields.bodegaOrigenId,
      bodegaDestinoId: fields.bodegaDestinoId,
      guiaReferencia: fields.guiaReferencia.trim() || null,
      observacion: fields.observacion.trim() || null,
      transporteEntidadId: fields.transporteEntidadId,
      choferRut: fields.choferRut.trim() || null,
      choferNombre: fields.choferNombre.trim() || null,
      placaCamion: fields.placaCamion.trim() || null,
      placaRemolque: fields.placaRemolque.trim() || null,
      // Solo fecha (2026-12-01); únicamente en tipos que emiten DTE.
      ...(tipoMovimiento?.emiteDTE
        ? { horaSalida: fields.horaSalida || null, horaEstimadaLlegada: fields.horaEstimadaLlegada || null }
        : {}),
    }
  }

  // Elegir la OC la vincula de inmediato (sin salir del formulario) y abre la
  // selección de artículos; el proveedor se toma de la OC.
  const vincularOcMutation = useMutation({
    mutationFn: (oc: { id: number | null; entidadProveedorId: number | null }) =>
      movimientosService.update(movimientoId!, {
        ordenCompraMaterialId: oc.id,
        ...(oc.entidadProveedorId ? { entidadId: oc.entidadProveedorId } : {}),
      }),
    onSuccess: (_res, oc) => {
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      if (oc.id) {
        toast.success('Orden de Compra vinculada')
        setRecepcionOcOpen(true)
      } else {
        toast.success('Orden de Compra desvinculada')
      }
    },
    onError: (e: Error) => {
      toast.error(e.message || 'No se pudo vincular la Orden de Compra')
      setFields((f) => ({ ...f, ordenCompraMaterialId: movimiento?.ordenCompraMaterialId ?? null }))
    },
  })

  function handleSeleccionarOc(valor: string) {
    const id = valor === 'none' ? null : Number(valor)
    const opcion = (ocsRecepcion?.data ?? []).find((o) => o.id === id)
    setFields((f) => ({ ...f, ordenCompraMaterialId: id, ...(opcion ? { entidadId: opcion.entidadProveedorId } : {}) }))
    vincularOcMutation.mutate({ id, entidadProveedorId: opcion?.entidadProveedorId ?? null })
  }

  const updateMutation = useMutation({
    mutationFn: () => movimientosService.update(movimientoId!, buildHeaderPayload()),
    onSuccess: () => {
      toast.success('Cabecera actualizada')
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
      // Al guardar cambios se vuelve al listado (2026-11-09).
      router.push('/dashboard/operaciones/movimientos')
    },
    onError: (e: Error) => toast.error(e.message || 'Error al actualizar la cabecera'),
  })

  // Movimiento CONFIRMADO (2026-12-15): solo fecha, guía de referencia y
  // observación siguen editables (PATCH /cabecera). La fecha no cambia si la
  // Guía DTE ya está timbrada (lo valida el backend).
  const updateConfirmadoMutation = useMutation({
    mutationFn: () => movimientosService.updateCabeceraConfirmado(movimientoId!, {
      fechaMovimiento: toIsoLocal(true, fields.fechaMovimiento),
      guiaReferencia: fields.guiaReferencia.trim() || null,
      observacion: fields.observacion.trim() || null,
    }),
    onSuccess: () => {
      toast.success('Cambios guardados')
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar los cambios'),
  })

  const deleteMutation = useMutation({
    mutationFn: () => movimientosService.remove(movimientoId!),
    onSuccess: () => {
      toast.success('Borrador eliminado')
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
      router.push('/dashboard/operaciones/movimientos')
    },
    onError: (e: Error) => toast.error(e.message || 'Error al eliminar el movimiento'),
  })

  const addLineaMutation = useMutation({
    mutationFn: (data: MovimientoDetalleInput) => movimientosService.addLinea(movimientoId!, data),
    onSuccess: () => {
      toast.success('Línea agregada')
      setLinea(LINEA_EMPTY)
      setLineaTexto({ cantidad: '', precio: '' })
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al agregar la línea'),
  })

  const updateLineaMutation = useMutation({
    mutationFn: (data: MovimientoDetalleInput) => movimientosService.updateLinea(movimientoId!, editingLineaId!, data),
    onSuccess: () => {
      toast.success('Línea actualizada')
      setLinea(LINEA_EMPTY)
      setLineaTexto({ cantidad: '', precio: '' })
      setEditingLineaId(null)
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al actualizar la línea'),
  })

  const removeLineaMutation = useMutation({
    mutationFn: (detalleId: number) => movimientosService.removeLinea(movimientoId!, detalleId),
    onSuccess: () => {
      toast.success('Línea eliminada')
      setDeleteLineaId(null)
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al eliminar la línea'),
  })

  const plantillaDetalleMutation = useMutation({
    mutationFn: () => movimientosService.descargarPlantillaDetalle(),
    onError: (e: Error) => toast.error(e.message || 'No se pudo descargar la plantilla'),
  })

  const importarDetalleMutation = useMutation({
    mutationFn: (archivo: File) => movimientosService.importarDetalle(movimientoId!, archivo),
    onSuccess: ({ data }) => {
      setImportErrores(data.errores)
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      if (data.errores.length === 0) {
        toast.success(`${data.importadas} de ${data.total} líneas importadas`)
      } else {
        toast.warning(`${data.importadas} de ${data.total} líneas importadas — ${data.errores.length} con error`)
      }
    },
    onError: (e: Error) => toast.error(e.message || 'Error al importar el archivo'),
  })

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // permite re-subir el mismo archivo
    if (file) importarDetalleMutation.mutate(file)
  }

  const confirmarMutation = useMutation({
    mutationFn: () => movimientosService.confirmar(movimientoId!),
    onSuccess: () => {
      toast.success('Movimiento confirmado — el saldo ya se actualizó')
      setConfirmarOpen(false)
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al confirmar el movimiento'),
  })

  const anularRecepcionMutation = useMutation({
    mutationFn: () => movimientosService.anularRecepcion(movimientoId!),
    onSuccess: (res) => {
      toast.success(`Recepción anulada — se generó el movimiento inverso #${res.data.id}`)
      setAnularOpen(false)
      queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimientoId!) })
      queryClient.invalidateQueries({ queryKey: movimientosKeys.all })
      if (movimiento?.ordenCompraMaterialId) {
        queryClient.invalidateQueries({ queryKey: ordenesCompraMaterialKeys.detail(movimiento.ordenCompraMaterialId) })
      }
    },
    onError: (e: Error) => {
      toast.error(e.message || 'Error al anular la recepción')
      setAnularOpen(false)
    },
  })

  function handleGuardarLinea() {
    const cantidad = parseDecimal(lineaTexto.cantidad)
    const precio = lineaTexto.precio.trim() === '' ? null : parseDecimal(lineaTexto.precio)
    if (Number.isNaN(cantidad) || cantidad <= 0) return toast.error('La cantidad debe ser un número mayor a 0')
    if ((lineaTexto.cantidad.split(/[.,]/)[1]?.length ?? 0) > 3) return toast.error('La cantidad admite máximo 3 decimales')
    if (precio != null && (Number.isNaN(precio) || precio < 0)) return toast.error('El precio unitario no es válido')
    if (precio != null && (lineaTexto.precio.split(/[.,]/)[1]?.length ?? 0) > 6) return toast.error('El precio admite máximo 6 decimales')
    const data = { articuloId: linea.articuloId, cantidad, precioUnitario: precio }
    if (editingLineaId) updateLineaMutation.mutate(data)
    else addLineaMutation.mutate(data)
  }

  function handleEditarLinea(d: MovimientoDetalleItem) {
    setEditingLineaId(d.id)
    setLinea({ articuloId: d.articuloId, cantidad: Number(d.cantidad), precioUnitario: d.precioUnitario != null ? Number(d.precioUnitario) : null })
    setLineaTexto({
      cantidad: String(Number(d.cantidad)).replace('.', ','),
      precio: d.precioUnitario != null ? String(Number(d.precioUnitario)).replace('.', ',') : '',
    })
  }

  function handleCancelarEdicionLinea() {
    setEditingLineaId(null)
    setLinea(LINEA_EMPTY)
    setLineaTexto({ cantidad: '', precio: '' })
  }

  if (!isEdit) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Nuevo movimiento</CardTitle>
        </CardHeader>
        <CardContent className='space-y-4'>
          {ordenCompraMaterialIdParam && (
            <Badge variant='outline'>
              Se vinculará a la Orden de Compra de Materiales {ocMaterialPrefill?.data.numero ?? `#${ordenCompraMaterialIdParam}`}
              {ocMaterialPrefill?.data.entidadProveedor ? ` — ${ocMaterialPrefill.data.entidadProveedor.descripcion}` : ''}
            </Badge>
          )}
          <div className='space-y-1.5'>
            <Label>Tipo de movimiento <span className='text-destructive'>*</span></Label>
            <Select value={tipoMovimientoId ? String(tipoMovimientoId) : ''} onValueChange={(v) => setTipoMovimientoId(parseInt(v))}>
              <SelectTrigger><SelectValue placeholder='Seleccionar tipo...' /></SelectTrigger>
              <SelectContent>
                {(tiposMovimiento?.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>{t.descripcion} ({t.clase})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-muted-foreground text-xs'>No se puede cambiar después de crear el borrador.</p>
          </div>
          <div className='space-y-1.5'>
            <Label>Fecha de movimiento <span className='text-destructive'>*</span></Label>
            <Input type='date' value={fechaCrear} onChange={(e) => setFechaCrear(e.target.value)} />
          </div>
          <Button
            onClick={() => createMutation.mutate()}
            isLoading={createMutation.isPending}
            disabled={!tipoMovimientoId || !puedeEscribir || (ordenCompraMaterialIdParam != null && !ocMaterialPrefill)}
          >
            <Icons.check className='mr-1 h-4 w-4' /> Crear borrador
          </Button>
          {!puedeEscribir && (
            <p className='text-destructive text-xs'>No tienes permiso para crear movimientos de Materiales.</p>
          )}
        </CardContent>
      </Card>
    )
  }

  if (isLoading || !movimiento) {
    return <p className='text-sm text-muted-foreground'>Cargando…</p>
  }

  const soloLectura = !puedeEscribir || movimiento.estado === 'CONFIRMADO'
  const lineaMutationPending = addLineaMutation.isPending || updateLineaMutation.isPending

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant={movimiento.estado === 'CONFIRMADO' ? 'default' : 'secondary'}>
          {ESTADO_MOVIMIENTO_LABELS[movimiento.estado]}
        </Badge>
        {soloLectura && movimiento.estado === 'CONFIRMADO' && (
          <span className='text-muted-foreground text-xs'>Confirmado — ya aplicó su efecto en el saldo. Solo se pueden editar la fecha, la guía de referencia y la observación.</span>
        )}
        {movimiento.ordenCompraMaterialId && (
          <Button asChild type='button' variant='link' size='sm' className='h-auto p-0 text-xs'>
            <Link href={`/dashboard/operaciones/materiales/ordenes-compra/${movimiento.ordenCompraMaterialId}`}>
              Ver Orden de Compra de Materiales vinculada
            </Link>
          </Button>
        )}
        {movimiento.movimientoInversoDeId && (
          <Badge variant='outline'>
            Reverso del Movimiento #{movimiento.movimientoInversoDeId}
          </Badge>
        )}
        {movimiento.movimientoReverso && (
          <Button asChild type='button' variant='link' size='sm' className='h-auto p-0 text-xs'>
            <Link href={`/dashboard/operaciones/movimientos/${movimiento.movimientoReverso.id}`}>
              Recepción anulada — ver movimiento inverso #{movimiento.movimientoReverso.id}
            </Link>
          </Button>
        )}
        {puedeEscribir && movimiento.estado === 'CONFIRMADO' && movimiento.ordenCompraMaterialId && !movimiento.movimientoReverso && (
          <Button type='button' variant='destructive' size='sm' onClick={() => setAnularOpen(true)}>
            <Icons.trash className='mr-1 h-4 w-4' /> Anular recepción
          </Button>
        )}
      </div>

      <div className='space-y-6'>
        <Card>
          <CardHeader>
            <CardTitle>Movimiento — {movimiento.tipoMovimiento.descripcion} ({movimiento.tipoMovimiento.clase})</CardTitle>
          </CardHeader>
          <CardContent className='space-y-4'>
            <fieldset disabled={soloLectura} className='contents'>
            {esEntrada && (
              <div className='space-y-1.5'>
                <Label>
                  Orden de Compra de Materiales {tipoMovimiento?.requiereOC && <span className='text-destructive'>*</span>}
                </Label>
                <div className='flex flex-wrap items-center gap-2'>
                  <Select
                    value={fields.ordenCompraMaterialId ? String(fields.ordenCompraMaterialId) : ''}
                    onValueChange={handleSeleccionarOc}
                    disabled={vincularOcMutation.isPending}
                  >
                    <SelectTrigger className='w-80'><SelectValue placeholder='Seleccionar OC emitida...' /></SelectTrigger>
                    <SelectContent>
                      {!tipoMovimiento?.requiereOC && <SelectItem value='none'>Sin Orden de Compra</SelectItem>}
                      {opcionesOc.map((o) => (
                        <SelectItem key={o.id} value={String(o.id)}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {movimiento.ordenCompraMaterialId && movimiento.estado === 'BORRADOR' && (
                    <Button type='button' variant='secondary' size='sm' onClick={() => setRecepcionOcOpen(true)}>
                      <Icons.add className='mr-1 h-4 w-4' /> Agregar artículos de la OC
                    </Button>
                  )}
                </div>
                <p className='text-muted-foreground text-xs'>
                  {fields.entidadId ? 'Se listan las OC emitidas del proveedor seleccionado.' : 'Se listan todas las OC emitidas; al elegir una se toma su proveedor.'}
                  {tipoMovimiento?.requiereOC ? ' Este tipo de movimiento exige Orden de Compra.' : ''}
                </p>
              </div>
            )}
            {muestraEntidad && (
              <div className='space-y-1.5'>
                <Label>
                  {tipoMovimiento?.entidadRelacionada ? `Entidad (${tipoMovimiento.entidadRelacionada})` : 'Entidad (productor, planta…)'}{' '}
                  <span className='text-destructive'>*</span>
                </Label>
                <Select value={fields.entidadId ? String(fields.entidadId) : ''} onValueChange={(v) => setFields((f) => ({ ...f, entidadId: parseInt(v) }))}>
                  <SelectTrigger><SelectValue placeholder='Seleccionar entidad...' /></SelectTrigger>
                  <SelectContent>
                    {entidadesFiltradas.map((e) => (
                      <SelectItem key={e.id} value={String(e.id)}>{e.descripcion}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {tocaBodegaTerceros && (
                  <p className='text-muted-foreground text-xs'>
                    La bodega es de terceros: el material queda (o sale) a nombre de esta entidad.
                  </p>
                )}
              </div>
            )}

            </fieldset>

            {/* Editables también con el movimiento CONFIRMADO (2026-12-15). */}
            <fieldset disabled={!puedeEscribir} className='contents'>
            <div className='grid grid-cols-2 gap-3'>
              <div className='space-y-1.5'>
                <Label>Fecha de movimiento <span className='text-destructive'>*</span></Label>
                <Input type='date' value={fields.fechaMovimiento} onChange={(e) => setFields((f) => ({ ...f, fechaMovimiento: e.target.value }))} />
              </div>
              <div className='space-y-1.5'>
                <Label>Guía / Referencia</Label>
                <Input value={fields.guiaReferencia} onChange={(e) => setFields((f) => ({ ...f, guiaReferencia: e.target.value }))} />
              </div>
            </div>
            <div className='space-y-1.5'>
              <Label>Observación</Label>
              <Textarea
                value={fields.observacion}
                maxLength={1000}
                rows={2}
                onChange={(e) => setFields((f) => ({ ...f, observacion: e.target.value }))}
              />
            </div>
            {movimiento.estado === 'CONFIRMADO' && puedeEscribir && (
              <Button onClick={() => updateConfirmadoMutation.mutate()} isLoading={updateConfirmadoMutation.isPending} variant='outline'>
                Guardar cambios
              </Button>
            )}
            </fieldset>

            <fieldset disabled={soloLectura} className='contents'>

            <div className='grid grid-cols-2 gap-3'>
              {(tipoMovimiento?.clase === 'SALIDA' || tipoMovimiento?.clase === 'TRASLADO') && (
                <div className='space-y-1.5'>
                  <Label>Bodega origen <span className='text-destructive'>*</span></Label>
                  <Select value={fields.bodegaOrigenId ? String(fields.bodegaOrigenId) : ''} onValueChange={(v) => setFields((f) => ({ ...f, bodegaOrigenId: parseInt(v) }))}>
                    <SelectTrigger><SelectValue placeholder='Seleccionar bodega...' /></SelectTrigger>
                    <SelectContent>
                      {(bodegas?.data ?? []).map((b) => (
                        <SelectItem key={b.id} value={String(b.id)}>{b.descripcion}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {(tipoMovimiento?.clase === 'ENTRADA' || tipoMovimiento?.clase === 'TRASLADO') && (
                <div className='space-y-1.5'>
                  <Label>Bodega destino <span className='text-destructive'>*</span></Label>
                  <Select value={fields.bodegaDestinoId ? String(fields.bodegaDestinoId) : ''} onValueChange={(v) => setFields((f) => ({ ...f, bodegaDestinoId: parseInt(v) }))}>
                    <SelectTrigger><SelectValue placeholder='Seleccionar bodega...' /></SelectTrigger>
                    <SelectContent>
                      {(bodegas?.data ?? []).map((b) => (
                        <SelectItem key={b.id} value={String(b.id)}>{b.descripcion}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {tipoMovimiento?.emiteDTE && (
              <div className='space-y-3 rounded-md border p-3'>
                <p className='text-sm font-medium'>Datos de transporte (DTE)</p>
                <div className='space-y-1.5'>
                  <Label>Empresa de transporte <span className='text-destructive'>*</span></Label>
                  <Select value={fields.transporteEntidadId ? String(fields.transporteEntidadId) : ''} onValueChange={(v) => setFields((f) => ({ ...f, transporteEntidadId: parseInt(v) }))}>
                    <SelectTrigger><SelectValue placeholder='Seleccionar...' /></SelectTrigger>
                    <SelectContent>
                      {(transportistas?.data ?? []).map((t) => (
                        <SelectItem key={t.id} value={String(t.id)}>{t.descripcion}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className='grid grid-cols-2 gap-3'>
                  <div className='space-y-1.5'>
                    <Label>RUT chofer <span className='text-destructive'>*</span></Label>
                    <Input value={fields.choferRut} onChange={(e) => setFields((f) => ({ ...f, choferRut: e.target.value }))} />
                  </div>
                  <div className='space-y-1.5'>
                    <Label>Nombre chofer <span className='text-destructive'>*</span></Label>
                    <Input value={fields.choferNombre} onChange={(e) => setFields((f) => ({ ...f, choferNombre: e.target.value }))} />
                  </div>
                  <div className='space-y-1.5'>
                    <Label>Placa camión <span className='text-destructive'>*</span></Label>
                    <Input value={fields.placaCamion} onChange={(e) => setFields((f) => ({ ...f, placaCamion: e.target.value }))} />
                  </div>
                  <div className='space-y-1.5'>
                    <Label>Placa remolque</Label>
                    <Input value={fields.placaRemolque} onChange={(e) => setFields((f) => ({ ...f, placaRemolque: e.target.value }))} />
                  </div>
                  <div className='space-y-1.5'>
                    <Label>Fecha salida <span className='text-destructive'>*</span></Label>
                    <Input type='date' value={fields.horaSalida} onChange={(e) => setFields((f) => ({ ...f, horaSalida: e.target.value }))} />
                  </div>
                  <div className='space-y-1.5'>
                    <Label>Fecha estimada llegada</Label>
                    <Input type='date' value={fields.horaEstimadaLlegada} onChange={(e) => setFields((f) => ({ ...f, horaEstimadaLlegada: e.target.value }))} />
                  </div>
                </div>
              </div>
            )}

            {movimiento.estado !== 'CONFIRMADO' && (
              <Button onClick={() => updateMutation.mutate()} isLoading={updateMutation.isPending} variant='outline'>
                Guardar cabecera
              </Button>
            )}
            </fieldset>
          </CardContent>
        </Card>
      </div>

      {/* Detalle fuera del fieldset: la plantilla (LECTURA) debe poder
          descargarse aunque el movimiento esté confirmado o el usuario sea de
          solo lectura; los controles de edición se deshabilitan por separado. */}
      <Card>
        <CardHeader className='flex flex-row items-center justify-between gap-2 space-y-0'>
            <CardTitle>Detalle</CardTitle>
            <div className='flex flex-wrap gap-2'>
              <input ref={importInputRef} type='file' accept='.xlsx' className='hidden' onChange={handleImportFile} />
              <Button
                type='button' variant='outline' size='sm'
                onClick={() => plantillaDetalleMutation.mutate()}
                isLoading={plantillaDetalleMutation.isPending}
              >
                <Icons.download className='mr-1 h-4 w-4' /> Descargar plantilla
              </Button>
              <Button
                type='button' variant='secondary' size='sm'
                onClick={() => importInputRef.current?.click()}
                isLoading={importarDetalleMutation.isPending}
                disabled={soloLectura}
              >
                <Icons.upload className='mr-1 h-4 w-4' /> Importar desde Excel
              </Button>
            </div>
          </CardHeader>
          <CardContent className='space-y-4'>
            {importErrores.length > 0 && (
              <div className='border-destructive/40 bg-destructive/5 max-h-64 overflow-auto rounded-md border p-2 text-sm'>
                <p className='text-destructive mb-1 font-medium'>{importErrores.length} fila(s) con error en la importación:</p>
                <ul className='space-y-0.5'>
                  {importErrores.map((e, i) => (
                    <li key={i} className='text-muted-foreground'>
                      Fila {e.fila}{e.columna ? ` · ${e.columna}` : ''}: {e.mensaje}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {/* Controles de edición: deshabilitados en solo lectura / confirmado
                (display:contents para no alterar el layout). */}
            <fieldset disabled={soloLectura} className='contents'>
            {movimiento.detalle.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Artículo</TableHead>
                    <TableHead>Cantidad</TableHead>
                    {tipoMovimiento?.requierePrecio && <TableHead>Precio Unitario</TableHead>}
                    <TableHead className='w-24'>Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {movimiento.detalle.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell>{d.articulo.codigo} — {d.articulo.descripcion}</TableCell>
                      <TableCell>{d.cantidad}</TableCell>
                      {tipoMovimiento?.requierePrecio && <TableCell>{d.precioUnitario ?? '—'}</TableCell>}
                      <TableCell>
                        <div className='flex gap-1'>
                          <Button type='button' variant='ghost' size='icon' className='h-8 w-8' onClick={() => handleEditarLinea(d)}>
                            <Icons.edit className='h-4 w-4' />
                          </Button>
                          <Button type='button' variant='ghost' size='icon' className='h-8 w-8' onClick={() => setDeleteLineaId(d.id)}>
                            <Icons.trash className='h-4 w-4' />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            <Separator />

            <div className='flex flex-wrap items-end gap-2'>
              <div className='space-y-1.5'>
                <Label>Artículo</Label>
                <Select value={linea.articuloId ? String(linea.articuloId) : ''} onValueChange={(v) => setLinea((l) => ({ ...l, articuloId: parseInt(v) }))}>
                  <SelectTrigger className='w-64'><SelectValue placeholder='Seleccionar artículo...' /></SelectTrigger>
                  <SelectContent>
                    {(articulos?.data ?? []).map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>{a.codigo} — {a.descripcion}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-1.5'>
                <Label>Cantidad</Label>
                <Input
                  inputMode='decimal' className='w-28'
                  value={lineaTexto.cantidad} onChange={(e) => setLineaTexto((t) => ({ ...t, cantidad: e.target.value }))}
                />
              </div>
              {tipoMovimiento?.requierePrecio && (
                <div className='space-y-1.5'>
                  <Label>Precio Unitario</Label>
                  <Input
                    inputMode='decimal' className='w-32' placeholder='0,00'
                    value={lineaTexto.precio} onChange={(e) => setLineaTexto((t) => ({ ...t, precio: e.target.value }))}
                  />
                </div>
              )}
              <Button type='button' onClick={handleGuardarLinea} isLoading={lineaMutationPending} disabled={!linea.articuloId || !lineaTexto.cantidad.trim()}>
                <Icons.add className='mr-1 h-4 w-4' /> {editingLineaId ? 'Guardar línea' : 'Agregar línea'}
              </Button>
              {editingLineaId && (
                <Button type='button' variant='outline' onClick={handleCancelarEdicionLinea}>Cancelar</Button>
              )}
            </div>
            </fieldset>
          </CardContent>
        </Card>

      {!soloLectura && (
        <div className='flex justify-between'>
          <Button variant='destructive' onClick={() => setDeleteOpen(true)}>
            <Icons.trash className='mr-1 h-4 w-4' /> Eliminar borrador
          </Button>
          <Button onClick={() => setConfirmarOpen(true)} disabled={movimiento.detalle.length === 0}>
            <Icons.check className='mr-1 h-4 w-4' /> Confirmar movimiento
          </Button>
        </div>
      )}

      <AlertModal
        isOpen={confirmarOpen}
        onClose={() => setConfirmarOpen(false)}
        onConfirm={() => confirmarMutation.mutate()}
        loading={confirmarMutation.isPending}
        title='Confirmar movimiento'
        description='Al confirmar se aplica de inmediato el efecto en el saldo (cantidad y costo promedio) y el movimiento queda inmutable. Esta acción no se puede deshacer.'
      />
      <AlertModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        loading={deleteMutation.isPending}
      />
      <AlertModal
        isOpen={deleteLineaId != null}
        onClose={() => setDeleteLineaId(null)}
        onConfirm={() => removeLineaMutation.mutate(deleteLineaId!)}
        loading={removeLineaMutation.isPending}
      />
      {movimiento.ordenCompraMaterialId && (
        <RecepcionOcDialog
          open={recepcionOcOpen}
          onOpenChange={setRecepcionOcOpen}
          movimientoId={movimiento.id}
          ordenCompraMaterialId={movimiento.ordenCompraMaterialId}
          detalleActual={movimiento.detalle}
          requierePrecio={tipoMovimiento?.requierePrecio ?? false}
          onAgregadas={() => queryClient.invalidateQueries({ queryKey: movimientosKeys.detail(movimiento.id) })}
        />
      )}
      <AlertModal
        isOpen={anularOpen}
        onClose={() => setAnularOpen(false)}
        onConfirm={() => anularRecepcionMutation.mutate()}
        loading={anularRecepcionMutation.isPending}
        title='Anular recepción'
        description='Se generará un movimiento de Salida que revierte exactamente lo ingresado y la Orden de Compra de Materiales vinculada quedará EMITIDA, con esta cantidad nuevamente pendiente. Este movimiento original no se modifica. Falla si el material ya no tiene saldo suficiente (se consumió o trasladó después de recibido).'
      />
    </div>
  )
}
