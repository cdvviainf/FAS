import { ICONOS, type NombreIcono } from './iconos.js'

// Componentes base del formato corporativo (2026-11-06): compartidos por la OC
// v3 y el Cierre Comercial v2. Clases `oc3-*` definidas en ./estilos.ts.

export function Icono({ nombre }: { nombre: NombreIcono }) {
  return <span className='oc3-icono' dangerouslySetInnerHTML={{ __html: ICONOS[nombre] }} />
}

export function Seccion({ titulo, icono, children, className }: { titulo: string; icono?: NombreIcono; children: React.ReactNode; className?: string }) {
  return (
    <section className={`oc3-seccion ${className ?? ''}`}>
      <div className='oc3-seccion-titulo'>
        {icono && <Icono nombre={icono} />}
        {titulo}
      </div>
      <div className='oc3-seccion-cuerpo'>{children}</div>
    </section>
  )
}

export function Fila({ label, valor }: { label: string; valor: React.ReactNode }) {
  return (
    <div className='oc3-fila'>
      <div className='oc3-fila-label'>{label}</div>
      <div className='oc3-fila-valor'>{valor}</div>
    </div>
  )
}

export function Lineas({ lineas }: { lineas: string[] }) {
  if (lineas.length === 0) return <>—</>
  return <>{lineas.map((l, i) => <div key={i}>{l}</div>)}</>
}

// Estado del documento como etiqueta junto al título: reemplaza la marca de agua
// diagonal. BORRADOR = preview no emitido; COPIA = reimpresión (con su fecha).
// Documento emitido → sin etiqueta.
export type MarcaEstado = { tipo: 'BORRADOR' | 'COPIA'; fecha?: string }
export function EtiquetaEstado({ marca, textoBorrador, textoCopia }: { marca?: MarcaEstado; textoBorrador: string; textoCopia: string }) {
  if (!marca) return null
  const esBorrador = marca.tipo === 'BORRADOR'
  return (
    <span className={`oc3-estado ${esBorrador ? 'oc3-estado--borrador' : 'oc3-estado--copia'}`}>
      {esBorrador ? textoBorrador : textoCopia}
      {!esBorrador && marca.fecha ? <span className='oc3-estado-fecha'>{marca.fecha}</span> : null}
    </span>
  )
}

// Cabecera corporativa única (2026-11-08): banda con logo (izq.) e imagen de la
// especie (der.) del mismo alto, sin recortar; debajo el TIPO DE DOCUMENTO en
// grande con la etiqueta Borrador/Copia a la derecha, y bajo el título el N° y
// la fecha de emisión. Subtítulo opcional (ej. "Venta internacional", el
// responsable). Estilos: cabeceraCorporativaCss (estilos.ts).
export function CabeceraCorporativa(props: {
  logoDataUri?: string | null
  especieImagenDataUri?: string | null
  titulo: string
  etiquetaNumero: string
  numero: string
  etiquetaFecha: string
  fecha: string
  subtitulo?: string | null
  marca?: MarcaEstado
  textoBorrador: string
  textoCopia: string
}) {
  return (
    <header className='oc3-cab'>
      <div className='oc3-cab-banda'>
        <div className='oc3-cab-logo'>{props.logoDataUri && <img src={props.logoDataUri} alt='' />}</div>
        <div className='oc3-cab-especie'>{props.especieImagenDataUri && <img src={props.especieImagenDataUri} alt='' />}</div>
      </div>
      <div className='oc3-cab-titulo-fila'>
        <div className='oc3-cab-titulo'>{props.titulo}</div>
        <EtiquetaEstado marca={props.marca} textoBorrador={props.textoBorrador} textoCopia={props.textoCopia} />
      </div>
      <div className='oc3-cab-numero'>
        <strong>{props.etiquetaNumero} {props.numero}</strong> <span className='oc3-sep'>|</span> {props.etiquetaFecha}: {props.fecha}
      </div>
      {props.subtitulo ? <div className='oc3-cab-subtitulo'>{props.subtitulo}</div> : null}
    </header>
  )
}

export { ICONOS, type NombreIcono }

// Cabecera con TÍTULO EN LA BANDA (2026-11-30): reemplaza la imagen de la
// especie por el bloque del documento — logo de la empresa a la izquierda y, a
// la derecha, el TIPO DE DOCUMENTO, N° | fecha de emisión, subtítulo y etiqueta
// Borrador/Copia. Componente NUEVO: CabeceraCorporativa no se toca para que las
// versiones ya emitidas se reimpriman idénticas (Etapa 4 §8). Estilos:
// cabeceraTituloCss (estilos.ts).
export function CabeceraTitulo(props: {
  logoDataUri?: string | null
  titulo: string
  etiquetaNumero: string
  numero: string
  etiquetaFecha?: string | null // null/'' → solo la fecha, sin etiqueta
  fecha: string
  subtitulo?: string | null
  marca?: MarcaEstado
  textoBorrador: string
  textoCopia: string
  compacta?: boolean // hojas siguientes (ej. Términos de la OC): banda más baja
  // Línea de referencia bajo N° | fecha (2026-12-15, OC v5: "OV: 38"), 2 pt
  // menor que el número y sin negrita. Opcional: las plantillas que no la pasan
  // se renderizan igual que antes.
  referencia?: string | null
}) {
  return (
    <header className={`oc4-cab${props.compacta ? ' oc4-cab--compacta' : ''}`}>
      <div className='oc4-cab-logo'>{props.logoDataUri && <img src={props.logoDataUri} alt='' />}</div>
      <div className='oc4-cab-info'>
        <div className='oc4-cab-titulo'>{props.titulo}</div>
        <div className='oc4-cab-numero'>
          <strong>{props.etiquetaNumero} {props.numero}</strong> <span className='oc4-sep'>|</span>{' '}
          {props.etiquetaFecha ? `${props.etiquetaFecha}: ` : ''}{props.fecha}
        </div>
        {props.referencia ? <div className='oc4-cab-ref'>{props.referencia}</div> : null}
        {props.subtitulo ? <div className='oc4-cab-subtitulo'>{props.subtitulo}</div> : null}
        {props.marca ? (
          <div className='oc4-cab-estado'>
            <EtiquetaEstado marca={props.marca} textoBorrador={props.textoBorrador} textoCopia={props.textoCopia} />
          </div>
        ) : null}
      </div>
    </header>
  )
}
