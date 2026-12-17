'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { aprendizajeService } from '../service'

// Panel de aprendizaje de la carga asistida (Docs/carga-asistida/fas-integracion.md
// §5.6): formatos y alias que DataNorm aprendió para la empresa activa, e
// indicadores de uso. FAS no guarda copia: todo se lee de DataNorm.

const ITEM = 'CONFIG_CARGA_ASISTIDA'

function Paginador({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null
  return (
    <div className='flex items-center justify-end gap-2 text-sm'>
      <Button variant='outline' size='sm' disabled={page <= 1} onClick={() => onChange(page - 1)}>Anterior</Button>
      <span>{page} / {totalPages}</span>
      <Button variant='outline' size='sm' disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Siguiente</Button>
    </div>
  )
}

function fecha(s: string | null) {
  return s ? new Date(s).toLocaleDateString('es-CL') : '—'
}

function Formatos() {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [page, setPage] = useState(1)
  const { data, isLoading, error } = useQuery({ queryKey: ['carga-asistida', 'formatos', page], queryFn: () => aprendizajeService.formatos(page) })
  const cambiar = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) => aprendizajeService.estadoFormato(id, activo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['carga-asistida', 'formatos'] }),
    onError: (e: Error) => toast.error(e.message || 'No se pudo cambiar el formato'),
  })
  if (isLoading) return <p className='text-sm text-muted-foreground'>Cargando…</p>
  if (error) return <p className='text-sm text-destructive'>{(error as Error).message}</p>
  return (
    <div className='space-y-2'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Formato</TableHead>
            <TableHead>Columnas</TableHead>
            <TableHead className='text-right'>Usos</TableHead>
            <TableHead>Último uso</TableHead>
            <TableHead>Activo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(data?.data ?? []).length === 0 && (
            <TableRow><TableCell colSpan={5} className='text-center text-sm text-muted-foreground'>Aún no hay formatos aprendidos.</TableCell></TableRow>
          )}
          {(data?.data ?? []).map((f) => (
            <TableRow key={f.id}>
              <TableCell>{f.descripcion}</TableCell>
              <TableCell className='text-xs text-muted-foreground'>{f.mapeo?.columnas.length ?? 0}</TableCell>
              <TableCell className='text-right'>{f.usos}</TableCell>
              <TableCell>{fecha(f.ultimoUsoEn)}</TableCell>
              <TableCell>
                <Switch
                  checked={f.activo}
                  disabled={!puedeEscribir || cambiar.isPending}
                  onCheckedChange={(v) => cambiar.mutate({ id: f.id, activo: v })}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Paginador page={page} totalPages={data?.meta.totalPages ?? 1} onChange={setPage} />
    </div>
  )
}

// DataNorm 0.11+: ACTIVO = 3 o más confirmaciones (se aplica solo); SUGERIDO =
// 1–2 (se propone sin llenar la celda); SUSPENDIDO = se eligió otro código para
// el mismo texto (deja de proponerse hasta volver a confirmarse).
const ESTADO_ALIAS: Record<string, string> = {
  ACTIVO: 'Se aplica solo',
  SUGERIDO: 'Se sugiere',
  SUSPENDIDO: 'Suspendido',
  DESACTIVADO: 'Desactivado',
}

function AliasTabla() {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [page, setPage] = useState(1)
  const { data, isLoading, error } = useQuery({ queryKey: ['carga-asistida', 'alias', page], queryFn: () => aprendizajeService.alias(page) })
  const cambiar = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) => aprendizajeService.estadoAlias(id, activo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['carga-asistida', 'alias'] }),
    onError: (e: Error) => toast.error(e.message || 'No se pudo cambiar el alias'),
  })
  if (isLoading) return <p className='text-sm text-muted-foreground'>Cargando…</p>
  if (error) return <p className='text-sm text-destructive'>{(error as Error).message}</p>
  return (
    <div className='space-y-2'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Campo</TableHead>
            <TableHead>Texto leído</TableHead>
            <TableHead>Código</TableHead>
            <TableHead className='text-right'>Confirmaciones</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Activo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(data?.data ?? []).length === 0 && (
            <TableRow><TableCell colSpan={6} className='text-center text-sm text-muted-foreground'>Aún no hay alias aprendidos.</TableCell></TableRow>
          )}
          {(data?.data ?? []).map((a) => (
            <TableRow key={a.id}>
              <TableCell>{a.campo}</TableCell>
              <TableCell>{a.texto}</TableCell>
              <TableCell>{a.codigo}</TableCell>
              <TableCell className='text-right'>{a.confirmaciones}</TableCell>
              <TableCell><Badge variant='outline'>{ESTADO_ALIAS[a.estado] ?? a.estado}</Badge></TableCell>
              <TableCell>
                <Switch
                  checked={a.estado !== 'DESACTIVADO'}
                  disabled={!puedeEscribir || cambiar.isPending}
                  onCheckedChange={(v) => cambiar.mutate({ id: a.id, activo: v })}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Paginador page={page} totalPages={data?.meta.totalPages ?? 1} onChange={setPage} />
    </div>
  )
}

function UsoTabla() {
  const { data, isLoading, error } = useQuery({ queryKey: ['carga-asistida', 'uso'], queryFn: () => aprendizajeService.uso() })
  if (isLoading) return <p className='text-sm text-muted-foreground'>Cargando…</p>
  if (error) return <p className='text-sm text-destructive'>{(error as Error).message}</p>
  const uso = data!.data
  const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(0)} %`)
  return (
    <div className='space-y-3'>
      <p className='text-sm'>
        Costo de IA del mes ({uso.mesActual.mes}): <strong>USD {uso.mesActual.costoUsd}</strong> de un tope de USD {uso.mesActual.topeUsd}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Semana</TableHead>
            <TableHead className='text-right'>Documentos</TableHead>
            <TableHead className='text-right'>Sin IA</TableHead>
            <TableHead className='text-right'>Celdas corregidas</TableHead>
            <TableHead className='text-right'>Costo USD</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {uso.semanas.map((s) => (
            <TableRow key={s.semana}>
              <TableCell>{s.semana}</TableCell>
              <TableCell className='text-right'>{s.extracciones}</TableCell>
              <TableCell className='text-right'>{pct(s.porcentajeSinIA)}</TableCell>
              <TableCell className='text-right'>{pct(s.porcentajeCeldasCorregidas)}</TableCell>
              <TableCell className='text-right'>{s.costoUsd}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function AprendizajeClient() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Aprendizaje de la carga asistida</CardTitle>
        <CardDescription>
          Lo que DataNorm aprendió de las cargas confirmadas en esta empresa: formatos de planilla que ya lee sin IA y
          textos que reconoce solos. Desactive uno si se aprendió mal.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue='formatos'>
          <TabsList>
            <TabsTrigger value='formatos'>Formatos</TabsTrigger>
            <TabsTrigger value='alias'>Alias</TabsTrigger>
            <TabsTrigger value='uso'>Uso</TabsTrigger>
          </TabsList>
          <TabsContent value='formatos'><Formatos /></TabsContent>
          <TabsContent value='alias'><AliasTabla /></TabsContent>
          <TabsContent value='uso'><UsoTabla /></TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}
