// Factura Comercial de Exportación v3 (2026-11-30): copia de proforma/v2 (la
// plantilla que usaba la Factura Comercial, variante FACTURA) con el TÍTULO EN LA
// BANDA (EncabezadoTitulo) en lugar de la imagen de la especie. La Factura
// Comercial v1/v2 sigue usando ProformaV1/ProformaV2 (congeladas, Etapa 4 §8).
// v2 (2026-11-08, QA/plan-cabecera-corporativa-nov2026.md): igual a v1 con la cabecera
// corporativa única (EncabezadoCorporativo). v1 queda congelada para reimpresiones.
import { Documento } from '../../../ui/Documento.js'
import { EncabezadoTitulo } from '../../../ui/EncabezadoTitulo.js'
import { GrupoCampos } from '../../../ui/GrupoCampos.js'
import { TablaLineas, type ColumnaTabla } from '../../../ui/TablaLineas.js'
import { BloqueTotales } from '../../../ui/BloqueTotales.js'
import { PieFirma } from '../../../ui/PieFirma.js'
import { fmt } from '../../../ui/formato.js'
import type { ProformaPdfPayload } from '../../../schemas/proforma.schema.js'

type Linea = ProformaPdfPayload['lineas'][number]
type Vencimiento = ProformaPdfPayload['vencimientosEstimados'][number]

// Rótulos bilingües (D — "normalmente en inglés", cobranza.md §1): el resto
// del Motor de Documentos es en español (documento interno), pero la
// Proforma se le envía al cliente en el idioma elegido al emitir.
// FAS-PROF-EXP-006 (QA ronda 1): TODO el texto visible al cliente vive acá
// (incluidas las claves crudas de FechaReferenciaPago que manda el resolver)
// — nada se traduce a mano en el resolver ni queda hardcodeado en español.
export const ETIQUETAS_PROFORMA = {
  EN: {
    titulo: 'PROFORMA INVOICE',
    borrador: 'DRAFT',
    numero: 'No.',
    emision: 'Issue Date',
    copia: 'COPY',
    tituloFactura: 'COMMERCIAL EXPORT INVOICE',
    folio: 'Folio',
    codigoInterno: 'Internal code',
    exportador: 'Exporter',
    cliente: 'Client',
    razonSocial: 'Company Name',
    rut: 'Tax ID',
    direccion: 'Address',
    telefono: 'Phone',
    contacto: 'Contact',
    email: 'Email',
    numeroInstructivo: 'Shipment No.',
    condicionPago: 'Payment Terms',
    transporte: 'Transport',
    nave: 'Vessel',
    via: 'Mode',
    blAwb: 'B/L - AWB',
    tipoBl: 'BL Type',
    booking: 'Booking',
    contenedor: 'Container',
    sello: 'Seal',
    // v3 (2026-11-13)
    dus: 'DUS',
    pais: 'Country',
    taxId: 'Tax ID',
    contado: 'Cash',
    credito: 'Credit',
    totalCajas: 'Total boxes',
    totalPallets: 'Total pallets',
    puertoEmbarque: 'Loading Port',
    puertoDestino: 'Destination Port',
    etd: 'ETD',
    eta: 'ETA',
    fleteTransporte: 'Freight',
    modalidadVenta: 'Sale Form',
    incoterm: 'Sales Terms',
    notify: 'Notify',
    consignatario: 'Consignee',
    pesoNeto: 'Net Weight',
    pesoBruto: 'Gross Weight',
    montoEnPalabras: 'Amount in words',
    detalle: 'Detail',
    cantidad: 'Boxes',
    precioUnitario: 'Unit Price',
    monto: 'Amount',
    subtotalFob: 'FOB Value (goods)',
    flete: 'Freight',
    seguro: 'Insurance',
    total: 'Total',
    vencimientos: 'Estimated Payment Schedule',
    cuota: 'Installment',
    referencia: 'Reference',
    plazo: 'Days',
    fechaEstimada: 'Estimated Date',
    pendiente: 'Pending',
    observaciones: 'Remarks',
    pie: 'Frutera Agrosan · Electronically generated document',
    fechaReferencia: {
      FACTURA: 'Invoice Date',
      ZARPE: 'Departure Date',
      ENVIO_DOCUMENTOS: 'Document Dispatch',
      ARRIBO: 'Arrival Date',
      PROFORMA: 'Proforma Date',
    },
  },
  ES: {
    titulo: 'FACTURA PROFORMA',
    borrador: 'BORRADOR',
    numero: 'N°',
    emision: 'Fecha de emisión',
    copia: 'COPIA',
    tituloFactura: 'FACTURA COMERCIAL DE EXPORTACIÓN',
    folio: 'Folio',
    codigoInterno: 'Código interno',
    exportador: 'Exportador',
    cliente: 'Cliente',
    razonSocial: 'Razón social',
    rut: 'RUT',
    direccion: 'Dirección',
    telefono: 'Teléfono',
    contacto: 'Contacto',
    email: 'Email',
    numeroInstructivo: 'N° Instructivo',
    condicionPago: 'Condición de Pago',
    transporte: 'Transporte',
    nave: 'Nave',
    via: 'Vía',
    blAwb: 'B/L - AWB',
    tipoBl: 'Tipo BL',
    booking: 'Booking',
    contenedor: 'Contenedor',
    sello: 'Sello',
    // v3 (2026-11-13)
    dus: 'DUS',
    pais: 'País',
    taxId: 'Tax ID',
    contado: 'Contado',
    credito: 'Crédito',
    totalCajas: 'Total cajas',
    totalPallets: 'Total pallets',
    puertoEmbarque: 'Puerto de Embarque',
    puertoDestino: 'Puerto de Destino',
    etd: 'ETD',
    eta: 'ETA',
    fleteTransporte: 'Flete',
    modalidadVenta: 'Modalidad de Venta',
    incoterm: 'Incoterm',
    notify: 'Notify',
    consignatario: 'Consignatario',
    pesoNeto: 'Peso Neto',
    pesoBruto: 'Peso Bruto',
    montoEnPalabras: 'Monto en palabras',
    detalle: 'Detalle',
    cantidad: 'Cajas',
    precioUnitario: 'Precio Unitario',
    monto: 'Monto',
    subtotalFob: 'Valor FOB (mercadería)',
    flete: 'Flete',
    seguro: 'Seguro',
    total: 'Total',
    vencimientos: 'Tabla de Vencimientos Estimada',
    cuota: 'Cuota',
    referencia: 'Referencia',
    plazo: 'Días',
    fechaEstimada: 'Fecha Estimada',
    pendiente: 'Pendiente',
    observaciones: 'Observaciones',
    pie: 'Frutera Agrosan · Documento generado electrónicamente',
    fechaReferencia: {
      FACTURA: 'Fecha de Factura',
      ZARPE: 'Fecha de Zarpe',
      ENVIO_DOCUMENTOS: 'Envío de Documentos',
      ARRIBO: 'Fecha de Arribo',
      PROFORMA: 'Fecha de Proforma',
    },
  },
} as const
const L = ETIQUETAS_PROFORMA

export function FacturaComercialV3({ d, marcaAgua, marcaAguaFecha }: { d: ProformaPdfPayload; marcaAgua?: 'BORRADOR' | 'COPIA'; marcaAguaFecha?: string }) {
  const t = L[d.idioma]
  // Título según variante: la misma plantilla sirve para la Proforma y para la
  // Factura de Exportación (DTE 110).
  const titulo = d.variante === 'FACTURA' ? t.tituloFactura : t.titulo
  const facturaConFolio = d.variante === 'FACTURA' && d.folio != null
  // Solo cuando la cláusula de venta exige Flete y/o Seguro se muestra el
  // desglose FOB; en FOB puro el documento queda idéntico a antes.
  const tieneDesgloseClausula = d.montoFlete != null || d.montoSeguro != null

  const columnasLineas: ColumnaTabla<Linea>[] = [
    { titulo: t.detalle, render: (l) => l.descripcion },
    { titulo: t.cantidad, render: (l) => fmt.entero(l.cantidadCajas), numerica: true },
    { titulo: t.precioUnitario, render: (l) => fmt.moneda(l.precioUnitario, d.moneda), numerica: true },
    { titulo: t.monto, render: (l) => fmt.moneda(l.montoLinea, d.moneda), numerica: true },
  ]

  const columnasVencimientos: ColumnaTabla<Vencimiento>[] = [
    { titulo: t.cuota, render: (v) => `#${v.numeroCuota}${v.descripcion ? ` — ${v.descripcion}` : ''}` },
    { titulo: t.referencia, render: (v) => t.fechaReferencia[v.fechaReferencia] },
    { titulo: t.plazo, render: (v) => fmt.entero(v.plazoDias), numerica: true },
    { titulo: t.fechaEstimada, render: (v) => (v.fechaEstimada ? fmt.fecha(v.fechaEstimada) : t.pendiente) },
    { titulo: t.monto, render: (v) => fmt.moneda(v.monto, d.moneda), numerica: true },
  ]

  // Bloque "Transporte": datos de exportación del Embarque (solo datos, no
  // altera montos ni el DTE). Cada campo cae a '—' si no se cargó; los pesos se
  // muestran acá, cerca del resto de la logística. El grupo entero se omite si
  // el documento no tiene Embarque resoluble (d.transporte == null).
  const tr = d.transporte
  const guion = (v: string | null | undefined) => v ?? '—'
  // Dos columnas: la logística del contenedor hasta "Sello" en la primera,
  // puertos/fechas/comerciales/pesos en la segunda.
  const transporteCol1 = tr
    ? [
        { label: t.via, valor: guion(tr.via) },
        { label: t.nave, valor: guion(tr.nave) },
        { label: t.blAwb, valor: guion(tr.blAwb) },
        { label: t.tipoBl, valor: guion(tr.tipoBl) },
        { label: t.booking, valor: guion(tr.booking) },
        { label: t.contenedor, valor: guion(tr.contenedor) },
        { label: t.sello, valor: guion(tr.sello) },
      ]
    : []
  const transporteCol2 = tr
    ? [
        { label: t.puertoEmbarque, valor: guion(tr.puertoEmbarque) },
        { label: t.puertoDestino, valor: guion(tr.puertoDestino) },
        { label: t.etd, valor: tr.etd ? fmt.fecha(tr.etd) : '—' },
        { label: t.eta, valor: tr.eta ? fmt.fecha(tr.eta) : '—' },
        { label: t.incoterm, valor: guion(tr.incoterm) },
        { label: t.modalidadVenta, valor: guion(tr.modalidadVenta) },
        { label: t.fleteTransporte, valor: guion(tr.flete) },
        ...(d.pesoNeto != null ? [{ label: t.pesoNeto, valor: fmt.kilos(d.pesoNeto) }] : []),
        ...(d.pesoBruto != null ? [{ label: t.pesoBruto, valor: fmt.kilos(d.pesoBruto) }] : []),
      ]
    : []

  return (
    <Documento
      titulo={`${titulo} ${d.codigo}`}
      paginaOpts={{ formato: 'A4', orientacion: 'portrait', margen: '14mm 12mm 16mm' }}
      piePagina={t.pie}
    >
      <EncabezadoTitulo
        logoDataUri={d.empresa.logoDataUri ?? undefined}
        etiquetaNumero={t.numero}
        etiquetaFecha={t.emision}
        // Título = solo el tipo de documento (CAB-CORP-002). En la Factura
        // Comercial timbrada el N° es el folio SII y el código interno va de
        // subtítulo; sin folio (o en la Proforma) el N° es el código interno.
        tituloDocumento={titulo}
        numero={facturaConFolio ? String(d.folio) : d.codigo}
        subtitulo={facturaConFolio ? `${t.codigoInterno} ${d.codigo}` : undefined}
        fecha={fmt.fecha(d.fechaEmision)}
        // BORRADOR/COPIA como etiqueta bajo el folio (2026-11-07), no marca de
        // agua. Solo la Proforma tiene control de copia; la Factura Comercial
        // (variante FACTURA) nunca recibe marca.
        marca={marcaAgua ? { tipo: marcaAgua, texto: marcaAgua === 'BORRADOR' ? t.borrador : t.copia, fecha: marcaAguaFecha } : undefined}
      />

      <div className='doc-fila-grupos'>
        <GrupoCampos
          titulo={t.exportador}
          campos={[
            { label: t.razonSocial, valor: d.empresa.razonSocial },
            { label: t.rut, valor: fmt.rut(d.empresa.rut) },
            { label: t.direccion, valor: d.empresa.direccion ?? '—' },
            ...(d.empresa.telefono ? [{ label: t.telefono, valor: d.empresa.telefono }] : []),
          ]}
        />
        <GrupoCampos
          titulo={t.cliente}
          campos={[
            { label: t.razonSocial, valor: d.cliente.razonSocial },
            { label: t.rut, valor: fmt.rut(d.cliente.rut) },
            { label: t.direccion, valor: d.cliente.direccion ?? '—' },
            { label: t.numeroInstructivo, valor: d.numeroInstructivo },
            { label: t.condicionPago, valor: d.condicionPago ?? '—' },
          ]}
        />
      </div>

      {(d.notify || d.consignatario) && (
        <div className='doc-fila-grupos'>
          {d.consignatario && (
            <GrupoCampos
              titulo={t.consignatario}
              campos={[
                { label: t.razonSocial, valor: d.consignatario.razonSocial },
                { label: t.rut, valor: fmt.rut(d.consignatario.rut) },
                { label: t.direccion, valor: d.consignatario.direccion ?? '—' },
              ]}
            />
          )}
          {d.notify && (
            <GrupoCampos
              titulo={t.notify}
              campos={[
                { label: t.razonSocial, valor: d.notify.razonSocial },
                { label: t.rut, valor: fmt.rut(d.notify.rut) },
                { label: t.direccion, valor: d.notify.direccion ?? '—' },
              ]}
            />
          )}
        </div>
      )}

      {tr && <GrupoCampos titulo={t.transporte} campos={transporteCol1} camposCol2={transporteCol2} />}

      <TablaLineas
        titulo={t.detalle}
        filas={d.lineas}
        columnas={columnasLineas}
        totales={['', '', tieneDesgloseClausula ? t.subtotalFob : t.total, fmt.moneda(tieneDesgloseClausula ? d.subtotalFob : d.montoTotal, d.moneda)]}
      />

      <BloqueTotales
        lineas={
          tieneDesgloseClausula
            ? [
                { etiqueta: t.subtotalFob, valor: fmt.moneda(d.subtotalFob, d.moneda) },
                ...(d.montoFlete != null ? [{ etiqueta: t.flete, valor: fmt.moneda(d.montoFlete, d.moneda) }] : []),
                ...(d.montoSeguro != null ? [{ etiqueta: t.seguro, valor: fmt.moneda(d.montoSeguro, d.moneda) }] : []),
              ]
            : []
        }
        neto={{ etiqueta: t.total, valor: fmt.moneda(d.montoTotal, d.moneda) }}
      />

      {d.montoEnPalabras && (
        <div style={{ marginTop: 6, fontSize: 9 }}>
          <span style={{ fontWeight: 700 }}>{t.montoEnPalabras}: </span>
          <span>{d.montoEnPalabras}</span>
        </div>
      )}

      {d.vencimientosEstimados.length > 0 && (
        <TablaLineas titulo={t.vencimientos} filas={d.vencimientosEstimados} columnas={columnasVencimientos} />
      )}

      {d.observaciones && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 9, fontWeight: 700, marginBottom: 3 }}>{t.observaciones}</div>
          <div style={{ fontSize: 9, whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>{d.observaciones}</div>
        </div>
      )}

      <PieFirma firmantes={['Frutera Agrosan', t.cliente]} />
    </Documento>
  )
}
