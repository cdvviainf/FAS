'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/icons'
import { useMenuAcceso } from '@/contexts/menu-acceso-context'
import { DocumentoPreviewDialog } from './documento-preview-dialog'

// Documentos que se pueden abrir desde un formulario relacionado (2026-12-14):
// la OC y su Instructivo desde la Recepción, la Inspección/Instructivo de
// respaldo desde la OC y el Cierre desde el Embarque. Mismo visor que los
// listados, solo consulta (sin Emitir). `itemMenu` es el del registro del
// documento (documentos.registry.ts): sin LECTURA el backend responde 403, así
// que el botón no se muestra.
const DOCUMENTOS = {
  'orden-compra': { itemMenu: ['COMPRAS_OC'], controlCopia: true, orientacion: 'portrait' },
  'instructivo-embalaje': { itemMenu: ['COMPRAS_INSTRUCTIVO'], controlCopia: false, orientacion: 'landscape' },
  'solicitud-inspeccion': { itemMenu: ['COMPRAS_SOLICITUDES', 'CAL_SOLICITUDES'], controlCopia: false, orientacion: 'portrait' },
  'cierre-comercial': { itemMenu: ['VENTAS_NV'], controlCopia: true, orientacion: 'portrait' },
} as const

export type TipoDocumentoPdf = keyof typeof DOCUMENTOS

interface Props {
  tipo: TipoDocumentoPdf
  id: number
  titulo: string
  // Texto del botón; sin él se muestra solo el ícono (con title = titulo).
  etiqueta?: string
}

export function BotonVerPdf({ tipo, id, titulo, etiqueta }: Props) {
  const [open, setOpen] = useState(false)
  const { accesos } = useMenuAcceso()
  const def = DOCUMENTOS[tipo]
  const puedeVer = def.itemMenu.some((i) => {
    const nivel = accesos.get(i)
    return nivel === 'LECTURA' || nivel === 'TOTAL'
  })
  if (!puedeVer) return null

  return (
    <>
      <Button
        type='button'
        variant='outline'
        size={etiqueta ? 'sm' : 'icon'}
        className={etiqueta ? 'h-8 shrink-0' : 'shrink-0'}
        title={`Ver PDF — ${titulo}`}
        onClick={() => setOpen(true)}
      >
        <Icons.fileTypePdf className='h-4 w-4' />
        {etiqueta && <span className='ml-1'>{etiqueta}</span>}
        <span className='sr-only'>Ver PDF {titulo}</span>
      </Button>
      {open && (
        <DocumentoPreviewDialog
          tipo={tipo}
          id={id}
          titulo={titulo}
          open={open}
          onOpenChange={setOpen}
          controlCopia={def.controlCopia}
          orientacion={def.orientacion}
        />
      )}
    </>
  )
}
