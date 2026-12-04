# Proyecto — Ampliación del flujo de Finanzas

> **Estado:** PROYECTO / DEFINICIÓN (2026-12-04). Aún **no** es spec autoritativo: no se implementa hasta cerrar las preguntas abiertas de cada subproyecto y convertir cada uno en su spec (`Docs/<modulo>.md`).
> Origen: decisión de Christian, 2026-12-04.

## 0. Alcance

Tres subproyectos, en este orden de prioridad:

| # | Subproyecto | Objetivo | Spec destino (a crear) |
|---|---|---|---|
| F1 | **Captura de Facturas de Compra (LibreDTE)** | Traer automáticamente los DTE recibidos (facturas, NC, ND) desde LibreDTE/SII hacia FAS | `Docs/facturas-compra.md` (reconcilia `compras.md` §4.9) |
| F2 | **Rendición de Gastos Personales** | Que un usuario rinda gastos (con respaldo) y se apruebe/reembolse | `Docs/rendicion-gastos.md` |
| F3 | **Conciliación Bancaria** | Cuadrar cartola bancaria contra pagos de clientes, pagos a productores/proveedores y rendiciones | `Docs/conciliacion-bancaria.md` |

Dependencias: **F3 depende de F1 y F2** (concilia sus pagos). F1 y F2 son independientes entre sí.

---

## F1 — Captura de Facturas de Compra vía LibreDTE

### Situación actual (verificado 2026-12-04)
- `compras.md` §4.9 ya especifica `DocumentoCompra` / `DocumentoCompraOc` / `CuotaDocumentoCompra` como documentos **"capturados desde una base de datos / API externa"**, con impacto en la Cuenta Corriente del productor (CO5/CO6, `productores.md` R11/R12).
- **Esos modelos no existen en `schema.prisma`**: la fuente externa nunca se definió. Este subproyecto la define: **LibreDTE**.
- `SolicitudPago` hoy se arma contra líneas de OC, no contra documentos de compra.
- El adapter `fas-api/src/modules/finanzas/facturacion/libredte.adapter.ts` y la Integración LibreDTE (credenciales por empresa) ya existen para emisión → se reutilizan.

### Fuente (API LibreDTE — ver memoria `reference-libredte-api`)
- `/api/dte/dte_recibidos/*` — DTE recibidos (XML del proveedor, intercambio).
- `/api/dte/registro_compras/*` / `dte_compras` — Registro de Compras del SII (RCV): incluye documentos aunque el proveedor no haya enviado el XML.
- `/api/dte/dte_intercambios/*` — acuse de recibo / aceptación / reclamo (plazo legal 8 días).

### Propuesta funcional
1. **Sincronización** periódica (job BullMQ por empresa, + botón "Sincronizar ahora") que trae documentos nuevos e idempotentes por `(empresaId, rutEmisor, tipoDte, folio)`.
2. **Bandeja de Facturas de Compra**: listado con estado (`PENDIENTE_REVISION → ASOCIADA → CONTABILIZADA`, + `RECLAMADA`), PDF/XML, filtros por proveedor/fecha/tipo.
3. **Asociación** del documento a su origen: OC de fruta (productor), OC de Materiales, Recepción de Materiales, o gasto general (sin OC). Una factura puede cubrir N OC (CO1).
4. **Cuotas/vencimientos** derivados de la condición de pago (OC/contrato) o de `FchVenc` del DTE.
5. **Impacto**: factura de productor → HABER en Cuenta Corriente (CO6); NC → DEBE; habilita pagar contra la factura (Solicitud de Pago sobre `CuotaDocumentoCompra`).
6. **Acuse/Reclamo SII** desde FAS (aceptar / reclamar contenido / mercaderías) — opcional.

### Preguntas abiertas
- [ ] ¿Fuente primaria: `dte_recibidos` (XML completo, con detalle) o Registro de Compras SII (completo pero sin detalle)? ¿Ambas con cruce?
- [ ] ¿Solo productores y proveedores de materiales, o **todos** los proveedores (servicios, transporte, gastos generales)? (`productores.md` R10 hoy restringe a productores.)
- [ ] ¿Se hace el acuse de recibo / reclamo desde FAS o sigue en LibreDTE/SII?
- [ ] ¿Proveedor sin Entidad en FAS → se crea automáticamente (tipo PROVEEDOR) o queda en bandeja hasta crearla?
- [ ] ¿La Solicitud de Pago migra a pagarse contra factura (cuota) en vez de contra OC?
- [ ] ¿Se requiere imputar a centro de costo / cuenta contable? (no hay contabilidad en FAS hoy)

---

## F2 — Rendición de Gastos Personales

### Propuesta funcional
- **Rendición** (cabecera): usuario rendidor, empresa, temporada, período, moneda, estado `BORRADOR → ENVIADA → APROBADA / RECHAZADA (→ BORRADOR) → PAGADA`.
- **Líneas de gasto**: fecha, tipo de gasto (mantenedor: combustible, alimentación, peaje, alojamiento, pasajes…), documento (boleta / factura / sin documento), RUT y nombre del emisor, N° documento, monto, centro de costo / temporada / especie (opcional), **foto o PDF del respaldo** (Bytes en BD, mismo patrón que adjuntos — decisión #13).
- **Fondos por rendir** (anticipos): entrega de dinero al usuario y la rendición lo descuenta → saldo a favor/en contra del rendidor.
- **Aprobación** por perfil (`ItemMenu` propio + acción `FIN_RENDICION_APROBAR`), con observación al rechazar.
- **Reembolso**: al pagar se registra medio de pago y fecha → alimenta la Conciliación (F3).
- **Cruce con F1**: si la línea es factura a nombre de la empresa, se vincula al `DocumentoCompra` capturado para no duplicar el crédito fiscal.
- Reporte por rendidor / tipo de gasto / período, exportable a Excel.

### Preguntas abiertas
- [ ] ¿Existen fondos por rendir (anticipos) o solo reembolso posterior?
- [ ] ¿Flujo de aprobación de 1 nivel o 2 (jefatura + finanzas)? ¿Topes por tipo de gasto o por usuario?
- [ ] ¿Los rendidores son solo usuarios de FAS, o también personas sin acceso (choferes, inspectores en terreno)?
- [ ] ¿Se necesita app móvil / foto desde el celular o basta la web responsive?
- [ ] ¿Gastos en moneda extranjera (viajes) con tipo de cambio?
- [ ] ¿OCR de boletas? (IA = servicio externo, decisión #3 → fuera de Etapa 1)

---

## F3 — Conciliación Bancaria

### Situación actual
- No existe modelo de **Cuenta Bancaria** de la empresa (solo texto `banco/tipoCuenta/numeroCuenta` en un modelo legacy).
- Existen movimientos que salen/entran del banco: `Pago` (cobranza de clientes), `SolicitudPago` (pagos a productores), futuros pagos de F1 y reembolsos de F2.

### Propuesta funcional
1. **Mantenedor Cuenta Bancaria** por empresa (banco, tipo, número, moneda, cuenta contable opcional).
2. **Importación de cartola** (Excel/CSV por banco con plantilla configurable; a futuro API bancaria / Fintoc).
3. **Motor de conciliación**: matching automático por monto + fecha (± tolerancia de días) + referencia/RUT; luego manual (1:1, 1:N, N:1).
4. **Partidas no conciliadas**: crear desde la cartola el movimiento faltante (comisión bancaria, interés, abono de cliente no registrado → genera `Pago` de cobranza).
5. **Cierre de conciliación** por cuenta y mes, con reporte (saldo según banco vs. saldo según FAS, partidas en tránsito) — PDF por Motor de Documentos.

### Preguntas abiertas
- [ ] ¿Qué bancos y cuentas (CLP / USD)? Pedir cartolas de ejemplo de cada banco.
- [ ] ¿Importación de archivo, o integración directa (Fintoc u otro agregador)?
- [ ] ¿Debe generar asientos contables / exportar a un ERP contable externo? ¿Cuál usa Agrosan?
- [ ] ¿Pagos a proveedores se emiten desde FAS (nómina de pago al banco) o solo se registran?

---

## Plan de trabajo sugerido

1. Reunión con Finanzas Agrosan para cerrar las preguntas abiertas (pedir: ejemplos de facturas recibidas, planilla actual de rendiciones, cartolas).
2. **F1** → escribir `Docs/facturas-compra.md` reconciliando `compras.md` §4.9 y `productores.md` R10–R12; implementar; QA Codex.
3. **F2** → `Docs/rendicion-gastos.md`; implementar; QA.
4. **F3** → `Docs/conciliacion-bancaria.md`; implementar sobre los pagos de cobranza, F1 y F2; QA.
5. Actualizar `CLAUDE.md` §5 (mapa de modelos) y §10 (Fase 6) al cerrar cada spec.
