import { CabeceraTitulo } from './corporativo/componentes.js'
import { cabeceraTituloCss } from './corporativo/estilos.js'

export interface EncabezadoTituloProps {
  logoDataUri?: string
  tituloDocumento: string // ej. "Instructivo de Embalaje"
  numero: string
  fecha: string // ya formateada (fmt.fecha) — este componente no formatea
  subtitulo?: string // ej. nombre del responsable / estado
  etiquetaNumero?: string
  etiquetaFecha?: string
  marca?: { tipo: 'BORRADOR' | 'COPIA'; texto: string; fecha?: string }
}

// Cabecera con el TÍTULO EN LA BANDA (2026-11-30) para las plantillas de
// cabecera simple: mismo contrato que EncabezadoCorporativo, pero sin imagen de
// especie — el bloque del documento ocupa su lugar. Trae su propio <style>.
// EncabezadoCorporativo queda intacto para las versiones anteriores (Etapa 4 §8).
export function EncabezadoTitulo({
  logoDataUri,
  tituloDocumento,
  numero,
  fecha,
  subtitulo,
  etiquetaNumero = 'N°',
  etiquetaFecha = 'Fecha de emisión',
  marca,
}: EncabezadoTituloProps) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: cabeceraTituloCss }} />
      <CabeceraTitulo
        logoDataUri={logoDataUri}
        titulo={tituloDocumento}
        etiquetaNumero={etiquetaNumero}
        numero={numero}
        etiquetaFecha={etiquetaFecha}
        fecha={fecha}
        subtitulo={subtitulo}
        marca={marca ? { tipo: marca.tipo, fecha: marca.fecha } : undefined}
        textoBorrador={marca?.texto ?? 'BORRADOR'}
        textoCopia={marca?.texto ?? 'COPIA'}
      />
    </>
  )
}
