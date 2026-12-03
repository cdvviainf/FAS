'use client'

import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Icons } from '@/components/icons'

interface CredencialesDialogProps {
  credenciales: { nombre: string; clientId: string; clientSecret: string } | null
  onClose: () => void
}

// URL base de la API para el tercero: la absoluta de NEXT_PUBLIC_API_URL si la
// hay (fuera de eso el navegador habla con fas-api por el proxy de fas-web).
function baseApi(): string {
  const url = process.env.NEXT_PUBLIC_API_URL ?? ''
  return /^https?:\/\//.test(url) ? url.replace(/\/api\/?$/, '') : ''
}

function CampoCopiable({ label, valor }: { label: string; valor: string }) {
  async function copiar() {
    try {
      await navigator.clipboard.writeText(valor)
      toast.success(`${label} copiado`)
    } catch {
      toast.error('No se pudo copiar; selecciona el texto y cópialo manualmente')
    }
  }
  return (
    <div className='space-y-1.5'>
      <Label>{label}</Label>
      <div className='flex gap-2'>
        <Input readOnly value={valor} className='font-mono text-xs' onFocus={(e) => e.target.select()} />
        <Button type='button' variant='outline' size='icon' onClick={copiar} aria-label={`Copiar ${label}`}>
          <Icons.copy className='h-4 w-4' />
        </Button>
      </div>
    </div>
  )
}

// Muestra usuario y contraseña del cliente API recién creado o con secreto
// regenerado. La contraseña no se guarda en FAS: es la única vez que se ve.
export function CredencialesDialog({ credenciales, onClose }: CredencialesDialogProps) {
  const base = baseApi()
  return (
    <Dialog open={!!credenciales} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className='sm:max-w-lg' onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Credenciales de {credenciales?.nombre}</DialogTitle>
          <DialogDescription>Entrégalas al tercero por un canal seguro.</DialogDescription>
        </DialogHeader>
        {credenciales && (
          <div className='space-y-4'>
            <Alert variant='destructive'>
              <Icons.warning className='h-4 w-4' />
              <AlertDescription>
                <p>
                  Copia la contraseña ahora: <strong>no se vuelve a mostrar</strong>. Si se pierde, usa &quot;Regenerar contraseña&quot;.
                </p>
              </AlertDescription>
            </Alert>
            <CampoCopiable label='Usuario (client_id)' valor={credenciales.clientId} />
            <CampoCopiable label='Contraseña (client_secret)' valor={credenciales.clientSecret} />
            <div className='rounded-md bg-muted p-3 text-xs text-muted-foreground'>
              <p>
                Token: <code>POST {base}/api/externo/auth/token</code> con <code>grant_type=client_credentials</code>,{' '}
                <code>client_id</code> y <code>client_secret</code>. Vigencia 1 hora.
              </p>
              <p className='mt-1'>
                Documentación: <code>{base}/docs</code>
              </p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>
            <Icons.check className='mr-1 h-4 w-4' /> Ya las guardé
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
