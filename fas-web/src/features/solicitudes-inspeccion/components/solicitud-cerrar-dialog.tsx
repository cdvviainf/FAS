'use client'

import { useState, useRef, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { MultiCombobox } from '@/components/shared/multi-combobox'
import { Icons } from '@/components/icons'
import { createMantenedorService } from '@/features/mantenedor-simple/service'
import { solicitudesService } from '../service'
import { solicitudesKeys } from '../queries'
import { RESULTADO_CIERRE_LABELS } from '../types'
import type {
  SolicitudInspeccion,
  SolicitudLinea,
  ResultadoCierre,
  EstadoLineaInspeccion,
  SolicitudDefectoInput,
  TipoMedidaDefecto,
  SolicitudMadurezInput,
  TipoDatoMadurez,
  GrupoCaracteristica,
  ModoValorCaracteristica,
} from '../types'
import { articuloDescripcionComercial } from '@/lib/articulo'
import { formatValorMedicion, medicionAInput } from '../medicion'
import { Combobox } from '@/components/ui/combobox'

const gruposDefectoService = createMantenedorService('grupos-defecto')
const defectosService = createMantenedorService('defectos')
// Indicadores del cierre (2026-12-03): Madurez y Otros Indicadores viven en
// rutas separadas (cada una con su permiso); se leen ambas y se unen. Si el
// perfil no tiene acceso a una, se usa la otra igual.
const caracteristicasMadurezService = createMantenedorService('caracteristicas-madurez')
const otrosIndicadoresService = createMantenedorService('otros-indicadores')

interface CaracteristicaMadurezOption {
  id: number
  codigo: string
  descripcion: string
  tipoDato: TipoDatoMadurez
  grupo?: GrupoCaracteristica
  modoValor?: ModoValorCaracteristica
  cantidadValores?: number | null
  unidad?: { id: number; codigo: string; descripcion: string } | null
  especies?: { especieId: number }[]
}

// Valores negativos admitidos (Temperatura); porcentaje 0..100; entero sin decimales.
function validarNumeroCaracteristica(v: number, c: CaracteristicaMadurezOption): string | null {
  if (!Number.isFinite(v)) return 'Ingresa un valor válido'
  if (c.tipoDato === 'ENTERO' && !Number.isInteger(v)) return 'El valor debe ser un número entero'
  if (c.tipoDato === 'PORCENTAJE' && (v < 0 || v > 100)) return 'El porcentaje debe estar entre 0 y 100'
  return null
}

function parseNumero(t: string): number {
  return t.trim() === '' ? NaN : Number(t.trim().replace(',', '.'))
}

// ─── Mediciones de un grupo (Madurez u Otras) de una línea ───────────────────
// Captura según la forma configurada en el mantenedor (2026-11-30): valor único,
// rango Desde–Hasta o N valores (N = cantidadValores; se guardan los cargados).
interface MedicionesEditorProps {
  titulo: string
  grupo: GrupoCaracteristica
  especieId: number | null
  valor: SolicitudMadurezInput[]
  onChange: (next: SolicitudMadurezInput[]) => void
  catalogo: CaracteristicaMadurezOption[]
}

function MedicionesEditor({ titulo, grupo, especieId, valor, onChange, catalogo }: MedicionesEditorProps) {
  const [caracSel, setCaracSel] = useState('')
  const [valores, setValores] = useState<string[]>([''])

  const grupoDe = (id: number) => catalogo.find((c) => c.id === id)?.grupo ?? 'MADUREZ'
  const delGrupo = valor.map((c, i) => ({ c, i })).filter(({ c }) => grupoDe(c.caracteristicaId) === grupo)
  const disponibles = catalogo.filter((c) => {
    if ((c.grupo ?? 'MADUREZ') !== grupo) return false
    if (valor.some((x) => x.caracteristicaId === c.id)) return false
    if (especieId == null) return true
    const especies = c.especies ?? []
    return especies.length === 0 || especies.some((e) => e.especieId === especieId)
  })
  // Sin características configuradas en el grupo ni datos guardados: no se muestra.
  if (disponibles.length === 0 && delGrupo.length === 0) return null

  const elegida = caracSel ? catalogo.find((c) => c.id === Number(caracSel)) : undefined
  const modo: ModoValorCaracteristica = elegida?.tipoDato === 'TEXTO' ? 'UNICO' : elegida?.modoValor ?? 'UNICO'
  const casillas = modo === 'RANGO' ? 2 : modo === 'MULTIPLE' ? Math.max(1, elegida?.cantidadValores ?? 1) : 1

  function elegir(v: string) {
    setCaracSel(v)
    const c = catalogo.find((x) => x.id === Number(v))
    const m = c?.tipoDato === 'TEXTO' ? 'UNICO' : c?.modoValor ?? 'UNICO'
    setValores(Array(m === 'RANGO' ? 2 : m === 'MULTIPLE' ? Math.max(1, c?.cantidadValores ?? 1) : 1).fill(''))
  }

  function agregar() {
    if (!elegida) { toast.error('Selecciona una característica'); return }
    const id = elegida.id
    if (elegida.tipoDato === 'TEXTO') {
      const texto = valores[0]?.trim() ?? ''
      if (!texto) { toast.error('Ingresa un valor'); return }
      onChange([...valor, { caracteristicaId: id, valorTexto: texto }])
    } else if (modo === 'RANGO') {
      const desde = parseNumero(valores[0] ?? '')
      const hasta = parseNumero(valores[1] ?? '')
      const err = validarNumeroCaracteristica(desde, elegida) ?? validarNumeroCaracteristica(hasta, elegida)
      if (err) { toast.error(`${err} (Desde y Hasta)`); return }
      if (desde > hasta) { toast.error('El valor Desde no puede ser mayor que el Hasta'); return }
      onChange([...valor, { caracteristicaId: id, valorNumerico: desde, valorNumericoHasta: hasta }])
    } else if (modo === 'MULTIPLE') {
      const cargados = valores.filter((t) => t.trim() !== '').map(parseNumero)
      if (cargados.length === 0) { toast.error('Ingresa al menos un valor'); return }
      const err = cargados.map((v) => validarNumeroCaracteristica(v, elegida)).find(Boolean)
      if (err) { toast.error(err); return }
      onChange([...valor, { caracteristicaId: id, valores: cargados }])
    } else {
      const v = parseNumero(valores[0] ?? '')
      const err = validarNumeroCaracteristica(v, elegida)
      if (err) { toast.error(err); return }
      onChange([...valor, { caracteristicaId: id, valorNumerico: v }])
    }
    setCaracSel('')
    setValores([''])
  }

  const placeholder = elegida?.tipoDato === 'TEXTO' ? 'Texto...' : elegida?.tipoDato === 'ENTERO' ? '3' : '12,5'
  const hayValor = valores.some((t) => t.trim() !== '')

  return (
    <div className='space-y-2'>
      <Label className='text-xs'>{titulo}</Label>
      {delGrupo.length > 0 && (
        <div className='flex flex-wrap gap-1.5'>
          {delGrupo.map(({ c, i }) => {
            const def = catalogo.find((x) => x.id === c.caracteristicaId)
            return (
              <Badge key={i} variant='secondary' className='gap-1 pr-1'>
                {def?.descripcion ?? c.caracteristicaId}: {formatValorMedicion(c, def)}
                <button type='button' onClick={() => onChange(valor.filter((_, j) => j !== i))} className='ml-0.5 rounded-sm hover:bg-muted-foreground/20'>
                  <Icons.close className='h-3 w-3' />
                </button>
              </Badge>
            )
          })}
        </div>
      )}
      {disponibles.length > 0 && (
        <div className='space-y-2'>
          <div className='grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end'>
            <Select value={caracSel} onValueChange={elegir}>
              <SelectTrigger><SelectValue placeholder='Característica...' /></SelectTrigger>
              <SelectContent>{disponibles.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.descripcion}</SelectItem>)}</SelectContent>
            </Select>
            <Button type='button' variant='secondary' size='sm' onClick={agregar} disabled={!caracSel || !hayValor}>
              <Icons.add className='mr-1 h-4 w-4' /> Agregar
            </Button>
          </div>
          {elegida && (
            <div className='flex flex-wrap items-center gap-2'>
              {Array.from({ length: casillas }, (_, k) => (
                <div key={k} className='flex items-center gap-1'>
                  {modo === 'RANGO' && <span className='text-muted-foreground text-xs'>{k === 0 ? 'Desde' : 'Hasta'}</span>}
                  <Input
                    className={elegida.tipoDato === 'TEXTO' ? 'w-64' : 'w-20'}
                    value={valores[k] ?? ''}
                    onChange={(e) => setValores((prev) => { const n = [...prev]; n[k] = e.target.value; return n })}
                    placeholder={modo === 'MULTIPLE' ? String(k + 1) : placeholder}
                  />
                </div>
              ))}
              {elegida.tipoDato !== 'TEXTO' && (
                <span className='text-muted-foreground text-xs'>
                  {elegida.tipoDato === 'PORCENTAJE' ? '%' : elegida.unidad?.codigo ?? ''}
                  {modo === 'MULTIPLE' ? ' · se guardan los valores cargados y su promedio' : ''}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

interface DefectoOption {
  id: number
  descripcion: string
  grupoDefecto?: { id: number } | null
  tipoMedida: TipoMedidaDefecto
  especies?: { especieId: number }[]
}

interface GrupoOption {
  id: number
  descripcion: string
}

const MAX_BYTES = 10 * 1024 * 1024
const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.heic'

// Estado de cierre de una línea (en edición local).
interface LineaCierreState {
  veredicto: EstadoLineaInspeccion | ''
  defectos: SolicitudDefectoInput[]
  caracteristicas: SolicitudMadurezInput[]
}

function formatoBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

// ISO → valor para <input datetime-local> en hora local.
function toLocalInput(iso: string): string {
  const d = new Date(iso)
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16)
}

// ─── Editor de cierre de UNA línea (veredicto + defectos + madurez) ──────────
interface LineaCierreEditorProps {
  // linea undefined = cierre LEGACY de cabecera (solicitud sin líneas): sin filtro
  // por especie y veredicto a nivel solicitud.
  linea?: SolicitudLinea
  valor: LineaCierreState
  onChange: (next: LineaCierreState) => void
  grupos: GrupoOption[]
  defectosCatalogo: DefectoOption[]
  caracteristicasCatalogo: CaracteristicaMadurezOption[]
}

function LineaCierreEditor({ linea, valor, onChange, grupos, defectosCatalogo, caracteristicasCatalogo }: LineaCierreEditorProps) {
  const [grupoSel, setGrupoSel] = useState('')
  const [defectoSel, setDefectoSel] = useState('')
  const [valorSel, setValorSel] = useState('')

  const especieId = linea ? linea.especie.id : null

  const defectosDelGrupo = grupoSel
    ? defectosCatalogo.filter((d) => {
        if (d.grupoDefecto?.id !== Number(grupoSel)) return false
        if (especieId == null) return true
        const especies = d.especies ?? []
        return especies.length === 0 || especies.some((e) => e.especieId === especieId)
      })
    : []
  const defectoElegido = defectoSel ? defectosCatalogo.find((d) => d.id === Number(defectoSel)) : undefined

  function agregarDefecto() {
    if (!grupoSel || !defectoSel || !defectoElegido) { toast.error('Selecciona grupo y defecto'); return }
    const v = Number(valorSel.replace(',', '.'))
    if (!Number.isFinite(v) || v < 0) { toast.error('Ingresa un valor válido'); return }
    if (defectoElegido.tipoMedida === 'PORCENTAJE') {
      if (v > 100) { toast.error('El porcentaje no puede superar 100'); return }
    } else if (!Number.isInteger(v)) { toast.error('El valor por unidades debe ser un número entero'); return }
    if (valor.defectos.some((d) => d.grupoDefectoId === Number(grupoSel) && d.defectoId === Number(defectoSel))) {
      toast.error('Ese defecto ya está agregado en esta línea'); return
    }
    onChange({ ...valor, defectos: [...valor.defectos, { grupoDefectoId: Number(grupoSel), defectoId: Number(defectoSel), valor: v }] })
    setDefectoSel('')
    setValorSel('')
  }

  function etiquetaDefecto(d: SolicitudDefectoInput): string {
    const def = defectosCatalogo.find((x) => x.id === d.defectoId)
    const grupo = grupos.find((g) => g.id === d.grupoDefectoId)
    const sufijo = def?.tipoMedida === 'PORCENTAJE' ? '%' : ' u.'
    return `${grupo?.descripcion ?? d.grupoDefectoId} · ${def?.descripcion ?? d.defectoId}: ${String(d.valor).replace('.', ',')}${sufijo}`
  }

  return (
    <div className='space-y-3 rounded-md border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='text-sm font-medium'>
          {linea
            ? <>{linea.especie.descripcion} · {linea.variedad.descripcion}<span className='text-muted-foreground'> · {articuloDescripcionComercial(linea.articulo)}</span></>
            : 'Resultado general (solicitud sin líneas)'}
        </div>
        {linea && <div className='w-56 space-y-1'>
          <Label className='text-xs'>Veredicto <span className='text-destructive'>*</span></Label>
          <Select value={valor.veredicto} onValueChange={(v) => onChange({ ...valor, veredicto: v as EstadoLineaInspeccion })}>
            <SelectTrigger><SelectValue placeholder='Selecciona...' /></SelectTrigger>
            <SelectContent>
              {(Object.keys(RESULTADO_CIERRE_LABELS) as ResultadoCierre[]).map((r) => (
                <SelectItem key={r} value={r}>{RESULTADO_CIERRE_LABELS[r]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>}
      </div>

      {/* Defectos de la línea */}
      <div className='space-y-2'>
        <Label className='text-xs'>Defectos</Label>
        {valor.defectos.length > 0 && (
          <div className='flex flex-wrap gap-1.5'>
            {valor.defectos.map((d, i) => (
              <Badge key={i} variant='secondary' className='gap-1 pr-1'>
                {etiquetaDefecto(d)}
                <button type='button' onClick={() => onChange({ ...valor, defectos: valor.defectos.filter((_, j) => j !== i) })} className='ml-0.5 rounded-sm hover:bg-muted-foreground/20'>
                  <Icons.close className='h-3 w-3' />
                </button>
              </Badge>
            ))}
          </div>
        )}
        <div className='grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end'>
          <Select value={grupoSel} onValueChange={(v) => { setGrupoSel(v); setDefectoSel(''); setValorSel('') }}>
            <SelectTrigger><SelectValue placeholder='Grupo...' /></SelectTrigger>
            <SelectContent>{grupos.map((g) => <SelectItem key={g.id} value={String(g.id)}>{g.descripcion}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={defectoSel} onValueChange={setDefectoSel} disabled={!grupoSel}>
            <SelectTrigger><SelectValue placeholder='Defecto...' /></SelectTrigger>
            <SelectContent>{defectosDelGrupo.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.descripcion}</SelectItem>)}</SelectContent>
          </Select>
          <Input
            className='w-24'
            value={valorSel}
            onChange={(e) => setValorSel(e.target.value)}
            placeholder={defectoElegido?.tipoMedida === 'PORCENTAJE' ? '12,5 %' : '3 u.'}
            disabled={!defectoSel}
          />
          <Button type='button' variant='secondary' size='sm' onClick={agregarDefecto} disabled={!defectoSel || !valorSel}>
            <Icons.add className='mr-1 h-4 w-4' /> Agregar
          </Button>
        </div>
      </div>

      {/* Mediciones de la línea: Madurez y Otras (Temperatura…), 2026-11-30. */}
      <MedicionesEditor
        titulo='Indicadores de madurez'
        grupo='MADUREZ'
        especieId={especieId}
        valor={valor.caracteristicas}
        onChange={(caracteristicas) => onChange({ ...valor, caracteristicas })}
        catalogo={caracteristicasCatalogo}
      />
      <MedicionesEditor
        titulo='Otras mediciones'
        grupo='OTRAS'
        especieId={especieId}
        valor={valor.caracteristicas}
        onChange={(caracteristicas) => onChange({ ...valor, caracteristicas })}
        catalogo={caracteristicasCatalogo}
      />
    </div>
  )
}

interface SolicitudCerrarDialogProps {
  solicitud: SolicitudInspeccion
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Valor especial de "Quién asiste" para el Servicio Tercero (2026-11-10).
const SERVICIO_TERCERO = '__SERVICIO_TERCERO__'

// "Editar inspección" (2026-11-10): registra la visita (fecha, quién asiste,
// comentarios, veredictos, defectos, indicadores de madurez y adjuntos) y la
// GUARDA sin cerrar. "Cerrar inspección" (acción del listado) luego solo cambia
// el estado. No se cierra al pinchar fuera ni con Esc, para no perder datos.
export function SolicitudCerrarDialog({ solicitud, open, onOpenChange }: SolicitudCerrarDialogProps) {
  const queryClient = useQueryClient()
  const [comentarios, setComentarios] = useState('')
  const [fechaHora, setFechaHora] = useState('')
  const [acudeIds, setAcudeIds] = useState<string[]>([])
  const [servicioTercero, setServicioTercero] = useState('')
  // Notificados que agrega Calidad (2026-11-30): se suman a los existentes.
  const [notificadosNuevos, setNotificadosNuevos] = useState<string[]>([])
  // Planta y dirección de la visita (2026-11-30): Calidad puede cambiarlas.
  const [plantaId, setPlantaId] = useState<number | null>(null)
  const [direccionId, setDireccionId] = useState<number | null>(null)
  // Estado de cierre por línea, indexado por id de línea.
  const [lineasCierre, setLineasCierre] = useState<Record<number, LineaCierreState>>({})
  // Estado de cierre de CABECERA (legacy, solicitud sin líneas).
  const [legacyCierre, setLegacyCierre] = useState<LineaCierreState>({ veredicto: '', defectos: [], caracteristicas: [] })
  const sinLineas = solicitud.lineas.length === 0
  const [pendientes, setPendientes] = useState<File[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  // "Cancelada" (2026-12-14): la inspección no se realiza. Oculta el resto del
  // formulario y solo exige el comentario; al confirmar queda cerrada.
  const [cancelada, setCancelada] = useState(false)

  // Notificados: lista fija (no editable aquí; el backend la conserva).
  const notificados = solicitud.asignados.filter((a) => a.funcion === 'NOTIFICAR')

  // Prefill al abrir con lo ya guardado en la solicitud.
  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hidratación al abrir
    setFechaHora(solicitud.fechaHora ? toLocalInput(solicitud.fechaHora) : '')
    setComentarios(solicitud.comentariosCierre ?? '')
    setServicioTercero(solicitud.servicioTercero ?? '')
    setNotificadosNuevos([])
    setPlantaId(solicitud.plantaId ?? null)
    setDireccionId(solicitud.direccionId)
    const acude = solicitud.asignados.filter((a) => a.funcion === 'ACUDIR').map((a) => a.usuarioId)
    setAcudeIds(solicitud.servicioTercero ? [...acude, SERVICIO_TERCERO] : acude)
    setPendientes([])
    setCancelada(false)
    const porLinea: Record<number, LineaCierreState> = {}
    for (const l of solicitud.lineas) {
      porLinea[l.id] = {
        veredicto: l.estadoCierre ?? '',
        defectos: solicitud.defectos
          .filter((d) => d.solicitudLineaId === l.id)
          .map((d) => ({ grupoDefectoId: d.grupoDefecto.id, defectoId: d.defecto.id, valor: Number(d.valor) })),
        caracteristicas: (solicitud.madurez ?? [])
          .filter((m) => m.solicitudLineaId === l.id)
          .map(medicionAInput),
      }
    }
    setLineasCierre(porLinea)
    // Legacy (sin líneas): defectos/madurez a nivel solicitud (línea null).
    setLegacyCierre({
      veredicto: '',
      defectos: solicitud.defectos
        .filter((d) => d.solicitudLineaId == null)
        .map((d) => ({ grupoDefectoId: d.grupoDefecto.id, defectoId: d.defecto.id, valor: Number(d.valor) })),
      caracteristicas: (solicitud.madurez ?? [])
        .filter((m) => m.solicitudLineaId == null)
        .map(medicionAInput),
    })
  }, [open, solicitud])

  const { data: usuariosNotificables } = useQuery({
    queryKey: ['solicitud-usuarios-notificables'],
    queryFn: () => solicitudesService.usuariosNotificables(),
    staleTime: 60_000,
    enabled: open,
  })
  const asignadosIds = new Set(solicitud.asignados.map((a) => a.usuarioId))
  const opcionesNotificar = (usuariosNotificables?.data ?? [])
    .filter((u) => !asignadosIds.has(u.id))
    .map((u) => ({ value: u.id, label: u.nombre }))

  const { data: inspectores } = useQuery({ queryKey: ['inspectores-calidad'], queryFn: () => solicitudesService.inspectores(), staleTime: 0, enabled: open })
  const { data: gruposData } = useQuery({ queryKey: ['grupos-defecto-options'], queryFn: () => gruposDefectoService.list({ soloActivos: true, limit: 500 }), staleTime: 5 * 60_000, enabled: open })
  const { data: defectosData } = useQuery({ queryKey: ['defectos-options'], queryFn: () => defectosService.list({ soloActivos: true, limit: 500 }), staleTime: 5 * 60_000, enabled: open })
  const { data: caracteristicasData } = useQuery({ queryKey: ['caracteristicas-cierre-options'], queryFn: async () => {
    const res = await Promise.allSettled([
      caracteristicasMadurezService.list({ soloActivos: true, limit: 500 }),
      otrosIndicadoresService.list({ soloActivos: true, limit: 500 }),
    ])
    return { data: res.flatMap((r) => (r.status === 'fulfilled' ? r.value.data : [])) }
  }, staleTime: 5 * 60_000, enabled: open })

  const { data: plantasData } = useQuery({
    queryKey: ['solicitud-plantas-direcciones'],
    queryFn: () => solicitudesService.plantas(),
    staleTime: 60_000,
    enabled: open,
  })
  const plantas = plantasData?.data ?? []
  const plantaDetalle = plantas.find((p) => p.id === plantaId)
  const direccionesPlanta = plantaDetalle?.direcciones ?? []
  const direccionSel = direccionesPlanta.find((d) => d.id === direccionId)
  const plantaCambiada = plantaId !== (solicitud.plantaId ?? null) || direccionId !== solicitud.direccionId

  // Si la planta elegida tiene una sola dirección, se preselecciona.
  useEffect(() => {
    const dirs = plantaDetalle?.direcciones ?? []
    if (plantaId && direccionId == null && plantaDetalle?.id === plantaId && dirs.length === 1) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDireccionId(dirs[0].id)
    }
  }, [plantaId, direccionId, plantaDetalle])

  const grupos = (gruposData?.data ?? []) as unknown as GrupoOption[]
  const defectosCatalogo = (defectosData?.data ?? []) as unknown as DefectoOption[]
  const caracteristicasCatalogo = (caracteristicasData?.data ?? []) as unknown as CaracteristicaMadurezOption[]

  // Opciones de "Quién asiste": usuarios Inspector Calidad + los asistentes ya
  // asignados (se conservan aunque no tengan el permiso) + Servicio Tercero.
  // Un notificado que sea Inspector Calidad también puede marcarse (2026-11-13).
  const opcionesAsiste = (() => {
    const mapa = new Map<string, string>()
    for (const a of solicitud.asignados) if (a.funcion === 'ACUDIR') mapa.set(a.usuarioId, a.usuario.nombre)
    for (const u of inspectores?.data ?? []) if (!mapa.has(u.id)) mapa.set(u.id, u.nombre)
    const usuarios = [...mapa.entries()].map(([value, label]) => ({ value, label }))
    return [...usuarios, { value: SERVICIO_TERCERO, label: 'Servicio Tercero' }]
  })()
  const conServicioTercero = acudeIds.includes(SERVICIO_TERCERO)

  const guardarMutation = useMutation({
    mutationFn: async () => {
      for (const archivo of pendientes) {
        await solicitudesService.subirAdjunto(solicitud.id, archivo, 'CIERRE')
      }
      const base = {
        comentarios: comentarios.trim() || null,
        fechaHora: fechaHora ? new Date(fechaHora).toISOString() : null,
        acudeIds: acudeIds.filter((id) => id !== SERVICIO_TERCERO),
        servicioTercero: conServicioTercero ? servicioTercero.trim() : null,
        ...(notificadosNuevos.length > 0 ? { notificadosNuevos } : {}),
        // Solo se envían si cambiaron (el backend avisa a los asignados).
        ...(plantaCambiada && plantaId && direccionId ? { plantaId, direccionId } : {}),
      }
      if (sinLineas) {
        return solicitudesService.guardarCierre(solicitud.id, {
          ...base,
          defectos: legacyCierre.defectos,
          caracteristicas: legacyCierre.caracteristicas,
        })
      }
      const lineas = solicitud.lineas.map((l) => {
        const estado = lineasCierre[l.id] ?? { veredicto: '', defectos: [], caracteristicas: [] }
        return {
          solicitudLineaId: l.id,
          veredicto: (estado.veredicto || null) as EstadoLineaInspeccion | null,
          defectos: estado.defectos,
          caracteristicas: estado.caracteristicas,
        }
      })
      return solicitudesService.guardarCierre(solicitud.id, { ...base, lineas })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: solicitudesKeys.all })
      toast.success('Inspección guardada. Para cerrarla usa "Cerrar inspección" en el listado.')
      setPendientes([])
      onOpenChange(false)
    },
    onError: (e: Error) => {
      // Los adjuntos ya subidos no se reintentan.
      queryClient.invalidateQueries({ queryKey: solicitudesKeys.all })
      toast.error(e.message || 'Error al guardar la inspección')
    },
  })

  const cancelarMutation = useMutation({
    mutationFn: () => solicitudesService.cancelar(solicitud.id, comentarios.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: solicitudesKeys.all })
      toast.success('Inspección cancelada: la solicitud quedó cerrada.')
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al cancelar la inspección'),
  })

  function handleCancelarInspeccion() {
    if (!comentarios.trim()) {
      toast.error('Indica en el comentario el motivo de la cancelación')
      return
    }
    cancelarMutation.mutate()
  }

  function agregarArchivos(files: FileList | null) {
    if (!files) return
    const validos: File[] = []
    for (const f of Array.from(files)) {
      if (f.size > MAX_BYTES) { toast.error(`"${f.name}" supera los 10 MB`); continue }
      validos.push(f)
    }
    setPendientes((prev) => [...prev, ...validos])
    if (inputRef.current) inputRef.current.value = ''
  }

  function handleGuardar() {
    if (plantaCambiada && (!plantaId || !direccionId)) {
      toast.error('Selecciona la planta y una dirección de la planta')
      return
    }
    if (conServicioTercero && !servicioTercero.trim()) {
      toast.error('Indica el nombre del Servicio Tercero')
      return
    }
    guardarMutation.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className='max-h-[92vh] sm:max-w-[900px] overflow-auto'
        // No se cierra al pinchar fuera ni con Esc: se perderían los datos.
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Editar inspección {solicitud.codigo}</DialogTitle>
          <DialogDescription>
            Registra la fecha y el lugar de la visita, quién asistió, y el veredicto con los defectos y mediciones
            de cada línea. Al guardar la solicitud sigue abierta; ciérrala luego con &quot;Cerrar inspección&quot;
            en el listado.
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-4 py-2'>
          {/* Opción "Cancelada" (2026-12-14). */}
          <label className='flex items-start gap-2 rounded-md border p-3'>
            <Checkbox checked={cancelada} onCheckedChange={(v) => setCancelada(v === true)} className='mt-0.5' />
            <span className='space-y-0.5'>
              <span className='block text-sm font-medium'>Cancelada</span>
              <span className='block text-xs text-muted-foreground'>
                La inspección no se realiza. La solicitud queda cerrada como Cancelada y ya no se puede seleccionar
                en el sistema. Solo se exige el comentario con el motivo.
              </span>
            </span>
          </label>

          {cancelada ? (
            <div className='space-y-1.5'>
              <Label>Comentario (motivo) <span className='text-destructive'>*</span></Label>
              <Textarea rows={4} value={comentarios} onChange={(e) => setComentarios(e.target.value)} placeholder='Motivo de la cancelación...' />
            </div>
          ) : (
          <>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label>Fecha y hora de visita <span className='text-destructive'>*</span></Label>
              <Input type='datetime-local' value={fechaHora} onChange={(e) => setFechaHora(e.target.value)} />
            </div>
            <div className='space-y-1.5'>
              <Label>Quién asiste <span className='text-destructive'>*</span></Label>
              <MultiCombobox
                options={opcionesAsiste}
                selected={acudeIds}
                onChange={setAcudeIds}
                placeholder='Selecciona inspectores o Servicio Tercero...'
              />
              {conServicioTercero && (
                <Input
                  value={servicioTercero}
                  maxLength={200}
                  onChange={(e) => setServicioTercero(e.target.value)}
                  placeholder='Nombre del Servicio Tercero *'
                />
              )}
            </div>
          </div>

          {/* Lugar de la visita (2026-11-30): planta + dirección de la planta.
              El productor se conserva (2026-12-03): se muestra, no se edita. */}
          <div className='grid gap-4 sm:grid-cols-3'>
            <div className='space-y-1.5'>
              <Label>Productor</Label>
              <Input value={solicitud.entidadProductor.razonSocial} readOnly disabled />
            </div>
            <div className='space-y-1.5'>
              <Label>Planta</Label>
              <Combobox
                value={plantaId ? String(plantaId) : ''}
                onChange={(v) => {
                  const id = v ? Number(v) : null
                  if (id === plantaId) return
                  setPlantaId(id)
                  setDireccionId(null)
                }}
                placeholder='Seleccionar planta...'
                searchPlaceholder='Buscar planta...'
                options={plantas.map((p) => ({ value: String(p.id), label: p.descripcion }))}
              />
            </div>
            <div className='space-y-1.5'>
              <Label>Dirección de la visita</Label>
              <Select value={direccionSel ? String(direccionId) : ''} onValueChange={(v) => setDireccionId(Number(v))} disabled={!plantaId}>
                <SelectTrigger className='w-full'>
                  <SelectValue
                    placeholder={
                      !plantaId
                        ? `${solicitud.direccion.direccion} (selecciona una planta para cambiarla)`
                        : direccionId === solicitud.direccionId && !direccionSel
                          ? solicitud.direccion.direccion
                          : direccionesPlanta.length === 0 && plantaDetalle ? 'La planta no tiene direcciones' : 'Seleccionar dirección...'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {direccionesPlanta.map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.descripcion} — {d.direccion}{d.comuna ? ` — ${d.comuna.descripcion}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {plantaCambiada && (
                <p className='text-xs text-amber-600'>Al guardar se avisará el cambio de lugar a los asignados.</p>
              )}
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label>Notificados</Label>
            {notificados.length > 0 ? (
              <div className='flex flex-wrap gap-1.5'>
                {notificados.map((a) => (
                  <Badge key={a.usuarioId} variant='outline'>{a.usuario.nombre}</Badge>
                ))}
              </div>
            ) : (
              <p className='text-muted-foreground text-sm'>Sin notificados.</p>
            )}
            <MultiCombobox
              options={opcionesNotificar}
              selected={notificadosNuevos}
              onChange={setNotificadosNuevos}
              placeholder='Agregar notificados...'
            />
            {notificadosNuevos.length > 0 && (
              <p className='text-xs text-amber-600'>Al guardar, los nuevos notificados recibirán el correo de la solicitud con el PDF.</p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label>Comentarios <span className='text-destructive'>*</span></Label>
            <Textarea rows={3} value={comentarios} onChange={(e) => setComentarios(e.target.value)} placeholder='Hallazgos, observaciones...' />
          </div>

          {/* Veredicto + defectos + madurez POR LÍNEA (o de cabecera si legacy). */}
          <div className='space-y-2'>
            <Label>{sinLineas ? 'Resultado de la inspección' : 'Resultado por línea'} <span className='text-destructive'>*</span></Label>
            <div className='space-y-3'>
              {sinLineas ? (
                <LineaCierreEditor
                  valor={legacyCierre}
                  onChange={setLegacyCierre}
                  grupos={grupos}
                  defectosCatalogo={defectosCatalogo}
                  caracteristicasCatalogo={caracteristicasCatalogo}
                />
              ) : (
                solicitud.lineas.map((l) => (
                  <LineaCierreEditor
                    key={l.id}
                    linea={l}
                    valor={lineasCierre[l.id] ?? { veredicto: '', defectos: [], caracteristicas: [] }}
                    onChange={(next) => setLineasCierre((prev) => ({ ...prev, [l.id]: next }))}
                    grupos={grupos}
                    defectosCatalogo={defectosCatalogo}
                    caracteristicasCatalogo={caracteristicasCatalogo}
                  />
                ))
              )}
            </div>
          </div>

          <div className='space-y-2'>
            <Label>Archivos adjuntos</Label>
            <input ref={inputRef} type='file' multiple accept={ACCEPT} className='hidden' onChange={(e) => agregarArchivos(e.target.files)} />
            <Button type='button' variant='outline' size='sm' onClick={() => inputRef.current?.click()}>
              <Icons.upload className='mr-1 h-4 w-4' /> Agregar archivos
            </Button>
            <p className='text-xs text-muted-foreground'>PDF, Word, Excel o imágenes. Máx. 10 MB por archivo.</p>
            {pendientes.length > 0 && (
              <div className='space-y-1 rounded-md border p-2'>
                {pendientes.map((f, idx) => (
                  <div key={idx} className='flex items-center gap-2 text-sm'>
                    <Icons.paperclip className='h-4 w-4 shrink-0 text-muted-foreground' />
                    <span className='flex-1 truncate'>{f.name}</span>
                    <span className='text-xs text-muted-foreground'>{formatoBytes(f.size)}</span>
                    <Button type='button' variant='ghost' size='icon' className='h-7 w-7' onClick={() => setPendientes((prev) => prev.filter((_, i) => i !== idx))}>
                      <Icons.close className='h-4 w-4' />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          </>
          )}
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)} disabled={guardarMutation.isPending || cancelarMutation.isPending}>Cerrar</Button>
          {cancelada ? (
            <Button variant='destructive' onClick={handleCancelarInspeccion} isLoading={cancelarMutation.isPending}>
              <Icons.check className='mr-1 h-4 w-4' /> Confirmar cancelación
            </Button>
          ) : (
            <Button onClick={handleGuardar} isLoading={guardarMutation.isPending}>
              <Icons.check className='mr-1 h-4 w-4' /> Guardar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
