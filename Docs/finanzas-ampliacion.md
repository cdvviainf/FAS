# Proyecto — Ampliación del flujo de Finanzas

> **Estado:** PROYECTO / DEFINICIÓN. Aún **no** es spec autoritativo: cada subproyecto se convierte en su spec (`Docs/<modulo>.md`) antes de implementarse.
> Origen: decisión de Christian, 2026-12-04. **Actualizado 2026-12-12** con el alcance de la nueva etapa (captura automática de documentos recibidos en el Monitor DTE, facturas de productor → OC → cuenta corriente, nómina de pago semanal, rendición con fondos) y las **respuestas del cliente** (§2). Mockup para el cliente: canvas "FAS · Facturas recibidas y rendiciones" (claude.ai/artifact/SUqkge79dGdos2qwVnhzJ7).

## 0. Alcance

| # | Subproyecto | Objetivo | Spec destino (a crear) |
|---|---|---|---|
| F1 | **Documentos recibidos (LibreDTE / SII)** | Traer automáticamente **todos** los DTE recibidos de **todos** los proveedores (facturas, NC, ND) y verlos con su estado en el **mismo Monitor DTE**; aplicar las NC de forma asistida | `Docs/facturas-compra.md` (reconcilia `compras.md` §4.9) |
| F1b | **Facturas de productor → OC → Cuenta Corriente → Solicitud de Pago** | Asociar la factura del productor a sus OC de fruta (sugerida o manual), registrarla en la CC y **solicitar el pago sobre facturas** en vez de sobre la OC | `Docs/facturas-compra.md` + ajuste de `productores.md` (Solicitud de Pago) |
| F1c | **Nómina de Pago semanal** | Pagar en lote los documentos pendientes: premarca vencidos y por vencer en la semana, cuenta bancaria de pago por documento, totales por cuenta, moneda (CLP/USD) y grupo de proveedor | `Docs/nomina-pago.md` (+ ajuste de `entidades.md`) |
| F2 | **Rendición de Gastos** | El trabajador (Usuario de FAS) rinde gastos con foto del respaldo, contra su **fondo por rendir** (fondo fijo que se repone con cada rendición aprobada) o como **fondo por recuperar** (reembolso) | `Docs/rendicion-gastos.md` |
| F3 | **Conciliación Bancaria** | Cuadrar cartola bancaria contra pagos | `Docs/conciliacion-bancaria.md` — **fuera de esta etapa** |

**Empresas (2026-12-13):** las 3 empresas actuales de FAS usan todo. **AGL** (que mantiene su propio sistema para su operación) se crea como **empresa nueva en FAS solo para pagos**: la planificación de pagos de todas las empresas existe únicamente en FAS. AGL usa F1 (documentos recibidos + NC asistidas), F1c (datos de pago, mantenedores, nómina, descuento automático) y F2 (rendiciones); **no** usa F1b (sin productores, OC de fruta, cuenta corriente de productor ni Solicitud de Pago): todas sus facturas pasan directo a la nómina. Paga facturas de servicios y eventualmente alguna compra. Requiere conectar AGL al proveedor DTE de FAS (Registro de Compras) y perfiles de usuario solo con Finanzas y Rendiciones. Pendiente: ¿AGL ya tiene cuenta en el proveedor DTE? *(Adicional cotizado aparte: cambio de SimpleDTE a otro proveedor, 10 UF.)*

Dependencias: F1b y F1c dependen de F1. F1c depende además de F1b (la Solicitud de Pago es previa a la nómina para los productores, §2 D6). F2 es independiente (su cruce con facturas usa F1). F3 depende de F1, F1b, F1c y F2.

---

## 1. Situación actual (verificado contra el código 2026-12-12)

- **Documentos de compra:** `compras.md` §4.9 especifica `DocumentoCompra` / `DocumentoCompraOc` / `CuotaDocumentoCompra` como "capturados desde una API externa", pero **no existen en `schema.prisma`**. FAS no recibe documentos.
- **Solicitud de Pago (implementada):** `SolicitudPagoLinea` = cuota de la condición de pago de una **OC** sobre lo despachado de esa OC en un **Embarque** (`solicitudes-pago.calculo.ts`, `calcularDespachado`). El N° de factura del productor se digita a mano al confirmar (`SolicitudPagoLinea.numeroFactura`, "mientras no exista la captura de documentos de compra"). Esto se apartó del spec original (`productores.md` R10–R12: pagar sobre `CuotaDocumentoCompra`).
- **Cuenta Corriente del productor:** solo el pago genera movimiento automático (`DEBE`, `confirmarPago`). La factura del productor **no** genera el `HABER` que exige R11, por lo que el saldo no refleja la deuda.
- **Monitor DTE** (`finanzas/monitor-dte`): lista `DocumentoDte` GENERADO de los orígenes emitidos (`ETIQUETA_ORIGEN`), con `estadoSii` persistido y consulta al SII. Solo emitidos.
- **LibreDTE:** integración por empresa ya existente para emitir (`libredte.adapter.ts`). La misma cuenta expone `dte_recibidos`, `registro_compras` / `dte_compras` y `dte_intercambios` (ver memoria `reference-libredte-api`).
- **Rendiciones:** no existe nada. Los adjuntos se guardan como `Bytes` en Postgres (decisión #13).
- **Entidad** no tiene hoy datos de pago: ni grupo de proveedor, ni condición de pago, ni moneda de pago, ni datos bancarios. La condición de pago vive en la OC, el Contrato de Productor y las Proformas (`CondicionPago` con cuotas por porcentaje y días). Tampoco existe un mantenedor de **cuentas bancarias de la empresa**.

---

## F1 — Documentos recibidos en el Monitor DTE

### Fuente: LibreDTE (ya integrado)
1. **Registro de Compras del SII** (`registro_compras` / `dte_compras`): trae **todos** los documentos recibidos, aunque el proveedor no haya enviado el XML → garantiza que no se pierda ninguno, y da el estado RCV (registrado / pendiente / reclamado / no incluir).
2. **DTE recibidos** (`dte_recibidos`): XML del intercambio → detalle de líneas, PDF, `FchVenc` / `MntPagos` (vencimientos), **referencias** (`Referencia`: OC del comprador `TpoDocRef 801`; en NC/ND, el documento que corrige con `TpoDocRef`, `FolioRef`, `CodRef`).
3. Se cruzan por `(rutEmisor, tipoDte, folio)`; un documento solo en el RCV queda marcado "sin XML".

**Alcance (D2):** se capturan los documentos de **todos los proveedores**, no solo productores. **Punto de partida (D5):** **sin carga histórica**. La captura es **por temporada**: se traen solo los documentos desde el **inicio de la temporada vigente** (temporada 2026-2027 → desde el **1 de noviembre de 2026**). No hay facturas cargadas a mano en la cuenta corriente que puedan duplicarse. La fecha de inicio de la captura sale de la temporada (fecha de inicio) y la primera sincronización trae todo lo recibido desde esa fecha.

**Requisito a verificar con Agrosan:** el correo de intercambio DTE de cada empresa debe estar configurado en LibreDTE; si no, solo habrá RCV (sin detalle, PDF ni referencias).

### Funcionamiento
- **Sincronización** por job BullMQ por empresa (frecuencia configurable) + botón **"Sincronizar ahora"**. Idempotente por `(empresaId, rutEmisor, tipoDte, folio)`.
- **Proveedor:** se asocia a la `Entidad` por RUT. Sin Entidad → "Proveedor no registrado" con acción para crearla (tipo PROVEEDOR / PRODUCTOR).
- **Monitor DTE con selector "Emitidos | Recibidos"** (misma pantalla, mismo permiso base + acción nueva para recibidos). Columnas de recibidos: fecha, tipo (33/34/46/56/61), folio, proveedor, monto, **estado RCV**, **acuse** (aceptado / reclamado / sin acuse) con alerta del **plazo legal de 8 días**, **estado FAS** (Por revisar → Asociado → En pago → Pagado), PDF y XML, "Consultar estado SII".
- **Cuotas y fecha de pago (D7, ver F1c *Fecha de vencimiento y fecha de pago*):** se calculan desde la **fecha del documento** con la **condición de pago del maestro** (ficha del proveedor) y la **norma de pago de la empresa**; el usuario puede modificarlas. `FchVenc` / `MntPagos` del XML se muestran solo como referencia.
- **Acuse / reclamo ante el SII desde FAS (D4):** **opcional, por ahora fuera del alcance inicial**; FAS solo muestra el estado y el plazo.

### Aplicación asistida de Notas de Crédito (pedido de Christian, 2026-12-12)
1. Al capturar una NC (61) con XML, FAS **lee su referencia** (`TpoDocRef` 33/34/46, `FolioRef`, `CodRef`, `RazonRef`) y **busca la factura referida** del mismo proveedor.
2. Propone la aplicación: rebaja el saldo de las cuotas pendientes de esa factura, **de la más antigua a la más nueva** (editable). El usuario confirma.
3. **El pago sigue a la NC:** la rebaja se refleja en la cuenta corriente (DEBE, si es productor), en la Solicitud de Pago y en la nómina (se paga la factura menos la NC). Si la cuota ya estaba en una Solicitud de Pago o nómina no pagada, se recalcula y se avisa.
4. Si la factura referida **ya está pagada**, la NC queda como **saldo a favor** de la empresa con ese proveedor y se descuenta en el próximo pago (la nómina la propone).
5. Casos que pasan a **aplicación manual**: NC sin XML o sin referencia, referencia a una factura que no existe en FAS (aún no capturada: queda pendiente y se reintenta en cada sincronización), o `CodRef 2` (solo corrige texto, sin monto: se registra sin rebaja).
6. Mismo criterio, inverso, para Notas de Débito (56): suman al saldo de la factura referida.

### Modelo (borrador, a cerrar en el spec)
- `DocumentoCompra` (reconcilia §4.9): empresa, temporada (por fecha de emisión), `tipoDte`, folio, RUT/razón social emisor, `entidadId?`, fechas emisión y recepción, moneda, neto/exento/IVA/total, `estadoRcv`, `estadoAcuse`, `estado` FAS, `tieneXml`, `xml`, `ocReferenciada?` (folio leído del XML), origen (`RCV` / `XML`), idempotencia.
- `DocumentoCompraReferencia` (NC/ND → factura, leída del XML o manual) y `AplicacionNotaCredito` (NC × cuota × monto aplicado; saldo a favor si no se aplica a una cuota).
- `DocumentoCompraLinea` (si hay XML) y `CuotaDocumentoCompra` (según D7).
- Todo con soft delete (CLAUDE.md §12.8).

---

## F1b — Factura de productor → OC de fruta → Cuenta Corriente → Solicitud de Pago

1. **Detección:** documento recibido cuyo RUT emisor es una Entidad con `PRODUCTOR` → bandeja **"Facturas de productor por asociar"**.
2. **Asociación sugerida (N OC por factura, CO1):** FAS usa la OC referenciada en el XML y las OC del productor en la temporada con despacho valorizado sin facturar. El usuario reparte el monto (`DocumentoCompraOc.montoImputado`).
3. **Control (D3):** la factura se cuadra **contra lo despachado valorizado**; una diferencia **solo avisa**, no impide asociar.
4. **Asociación manual (pedido de Christian, 2026-12-12):** cuando la factura viene **sin OC** o con una **OC de otro productor**, FAS no sugiere nada y la marca para asociación manual. El usuario busca la OC (filtros: productor, temporada, especie, N° de OC), reparte el monto y confirma. Si elige una OC de un productor distinto al emisor, debe confirmarlo explícitamente con una observación (queda auditado).
5. **Cuenta Corriente (R11):** al asociar → `HABER` (factura); NC aplicada → `DEBE`; pago confirmado en la nómina → `DEBE`. El saldo pasa a ser real.
6. **Solicitud de Pago sobre facturas (previa a la nómina, D6):** Compras solicita el pago de **cuotas de documentos de compra** con saldo (neto de NC, R12). La Solicitud **no paga**: al aprobarse, sus cuotas quedan disponibles para la **nómina de pago**, que es donde se paga y se registra el `DEBE`. Desaparece la digitación de `numeroFactura`.
7. **Transición:** las Solicitudes de Pago actuales (contra OC × Embarque) quedan como historial (consulta y anulación). Las nuevas se crean sobre facturas.

---

## F1c — Nómina de Pago semanal (pedido de Christian, 2026-12-12)

### Datos de pago en la Entidad
Se agregan a la ficha de la Entidad (pestaña **Pagos**), para proveedores y productores:
- **Grupo de proveedor** (mantenedor nuevo por empresa: *Fruta*, *Materiales*, *Administración*). Cada proveedor pertenece a **un** grupo; es la agrupación de los totales de la nómina.
- **Usuario responsable del proveedor** (2026-12-13): un Usuario de FAS (FK `String`, boundary de Usuario). Recibe los avisos del proveedor (documento por asociar, nota de crédito por aplicar, descuento automático sin cuenta).
- **Cuenta contable** (2026-12-13): FK al mantenedor nuevo **Cuentas Contables** (por empresa: código, nombre, activa/bloqueada). Se elige en la ficha y se puede **crear inline con el botón "+"** (patrón QuickCreate: Dialog, verifica permiso de escritura del mantenedor, invalida la lista y deja la cuenta nueva seleccionada).
- **Forma de pago** (2026-12-13): **Nómina** (transferencia, por defecto) o **Descuento automático** (cargo automático en cuenta, ver más abajo).
- **Condición de pago** (`CondicionPago` tipo COMPRA): define los vencimientos de **todos** los documentos del proveedor (ver *Fecha de vencimiento y fecha de pago*).
- **Moneda de pago** (CLP / USD) y **cuenta de pago sugerida** (una cuenta bancaria de la empresa en esa moneda). Para *Descuento automático*: **cuenta de cargo** (la cuenta de la empresa donde el banco descuenta).
- **Datos bancarios del proveedor** (banco, tipo y número de cuenta, RUT titular, correo de aviso de pago) → para el archivo al banco.

### Condición de pago desglosada: neto e IVA (2026-12-13)
Un proveedor puede pagarse en cuotas por **componente** del documento, con moneda y vencimiento propios. Ejemplo: **neto a 60 días en USD** e **IVA en pesos** según la regla del IVA.
- Se extiende `CondicionPagoCuota` (hoy: `fechaReferencia`, `plazoDias`, `porcentaje`, `monedaId`) con:
  - **componente**: `TOTAL` (como hoy) / `NETO` / `IVA` / `EXENTO`; el porcentaje se aplica sobre ese componente (las cuotas de un mismo componente suman 100 %).
  - **moneda de pago** de la cuota (CLP / USD).
  - **regla de vencimiento**: `PLAZO_DIAS` (como hoy: días desde la fecha de referencia) o `REGLA_IVA` (usa la regla configurable del IVA).
- **Monto en USD del neto:** el de la factura en su sección *Otra Moneda* del XML (`MntNetoOtrMnda`, `TpoCambio`); si no viene, neto ÷ tipo de cambio de la fecha de la factura (fuentes TC existentes, Integraciones TC_*). *(a confirmar, P-E)*
- **Regla de pago del IVA (configurable por empresa):** una regla única para todos los IVA, por ejemplo **"último día hábil del mes siguiente a la fecha de la factura"**. Opciones: último día hábil del mes siguiente; día N del mes siguiente (si es inhábil, el hábil anterior/siguiente); N días desde la factura; igual que el neto. Ejemplo: factura 10-12-2026 → IVA vence el **29-01-2027** (31-01 es domingo) → fecha de pago sugerida **28-01-2027** (jueves anterior, P-G).
- **Días hábiles:** requiere un **calendario de feriados** (mantenedor nuevo, global, con feriados de Chile; no existe hoy en FAS).

### Fecha de vencimiento y fecha de pago (decisión de Christian, 2026-12-13 — reemplaza "manda la factura")
1. **Fecha base:** la **fecha del documento** (emisión de la factura).
2. **Vencimiento por condición:** se aplica la **condición de pago del maestro** (ficha del proveedor) a cada cuota y componente: plazo en días, o la regla del IVA para las cuotas de IVA.
3. **Ajuste por la norma de la empresa (configurable):** **días de pago** de la semana (ej. *se paga los jueves*). Si el vencimiento no cae en día de pago, pasa al **siguiente día de pago**. Si el día de pago es feriado, se usa el día hábil anterior *(propuesta)*. El resultado es la **fecha de pago sugerida**.
4. **Modificación manual:** el usuario puede cambiar la fecha de pago de cualquier cuota (en el documento o al armar la nómina). Queda registrada la fecha sugerida, la nueva, quién la cambió y cuándo.

Ejemplo (del usuario): factura del **13-12-2026**, condición **30 días** → vence el **12-01-2027** (martes) → norma *jueves* → fecha de pago sugerida **14-01-2027**. Al armar la nómina del 14-01-2027, el usuario la mueve al **21-01-2027**: sale de esa nómina y queda en la del 21-01.

- La OC (o el contrato) ya **no** definen los vencimientos del documento; la factura (`FchVenc`) tampoco: solo se muestra como referencia.
- **IVA (P-G):** la regla del IVA ya fija un plazo (ej. último día hábil del mes siguiente). *Propuesta:* ajustarla al **día de pago anterior** para no pasar ese plazo (29-01-2027 viernes → jueves 28-01-2027).

### Descuento automático (2026-12-13)
Proveedores cuyo pago lo **descuenta el banco automáticamente** (cargo automático en cuenta).
1. Sus cuotas **no entran a la nómina**.
2. Al vencer cada cuota, FAS **registra el pago automáticamente** como *Descuento automático*, con la **cuenta de cargo** de la ficha.
3. Si la ficha no tiene cuenta de cargo, el pago queda registrado **pendiente solo de la forma de pago**: el usuario indica desde qué cuenta bancaria se descontó (se avisa al usuario responsable del proveedor).
4. Se listan en una sección propia (*Pagos por descuento automático*, visible junto a la nómina de la semana) para proyectar la caja por cuenta, sin sumarse al total de la nómina.
5. Si el proveedor es productor, el pago registra el `DEBE` en su cuenta corriente, igual que la nómina.

### Mantenedor Cuentas Bancarias de la empresa (D8)
Banco, tipo, número, moneda, descripción, activa/bloqueada y **formato del archivo de pago masivo** asociado a la cuenta (plantilla por banco: columnas, separador, tipo de archivo). Se adelanta desde F3 porque la nómina lo necesita.

### Funcionamiento
1. **Una nómina por semana** por empresa, identificada por su **día de pago** según la norma de la empresa (ej. *nómina del jueves 17-12-2026*), en estado `BORRADOR → APROBADA → PAGADA` (+ `ANULADA`).
2. **Qué entra (D6, D10):** las cuotas pendientes de los documentos recibidos, **salvo las de proveedores con Descuento automático**. Una factura con condición desglosada aporta una línea por cuota (neto USD e IVA CLP por separado, cada una con su vencimiento). Las de **productores** solo si tienen **Solicitud de Pago aprobada**; las de los **demás proveedores** (Materiales, Administración) **pasan directo** a la nómina por vencimiento, sin solicitud.
3. Al crearla **premarca** las cuotas con **fecha de pago** vencida o igual al día de pago de la nómina. El usuario puede **marcar** otras por vencer, **desmarcar** cualquiera o **cambiar la fecha de pago** de una cuota: si la mueve a otra semana, sale de esta nómina y entra en la que corresponda. Se puede pagar parcial una cuota (monto a pagar ≤ saldo, ya neto de NC).
4. **Total a pagar visible en todo momento** mientras se marca.
5. **Cuenta bancaria de pago:** por defecto la cuenta sugerida de la Entidad; se puede cambiar **por documento**; debe ser de la misma moneda que el documento.
6. **Totalizadores:** por **cuenta bancaria**, por **moneda** (CLP y USD por separado, nunca sumados) y por **grupo de proveedor** (Fruta / Materiales / Administración) dentro de cada moneda.
7. **Aprobar** congela la nómina; **Generar archivo para el banco** (un archivo por cuenta, con el formato de esa cuenta en el mantenedor) y/o exportar a Excel; **Confirmar pago** registra fecha y referencia por cuenta → cada cuota queda pagada y, si el proveedor es productor, se registra el `DEBE` en su Cuenta Corriente.
8. Una cuota solo puede estar en una nómina vigente a la vez.

---

## F2 — Rendición de Gastos

Decisiones (D9): **un solo nivel de aprobación**, rinden **solo usuarios de FAS**, **solo pesos** por ahora, **un fondo por trabajador**.

### Fondos (por Usuario/trabajador)
- **Fondo por rendir = fondo fijo (decisión de Christian, 2026-12-12):** Finanzas asigna al trabajador **un** fondo de monto fijo (monto, fecha de entrega, medio de pago, autorizador). Cada **rendición aprobada genera una reposición** por el monto rendido aprobado, que Finanzas paga al trabajador: el fondo **vuelve a quedar íntegro** cada vez que rinde, sin esperar a que se agote.
  - Saldos del fondo: *en poder del trabajador* = fondo asignado − rendido aún no repuesto; *por reponer* = rendido aprobado − reposiciones pagadas.
  - Ejemplo: fondo $ 300.000, rinde $ 125.000 y se aprueba → se le reponen $ 125.000 → vuelve a tener $ 300.000.
  - Un gasto rechazado no se repone (el trabajador lo corrige o lo asume según política).
  - **Cierre del fondo:** el trabajador devuelve el fondo asignado menos lo rendido aprobado aún no repuesto (se compensa); el fondo puede aumentarse o disminuirse con un ajuste registrado.
- **Fondo por recuperar:** el trabajador paga con su dinero y rinde; al aprobarse queda un **reembolso pendiente** a su favor hasta que Finanzas lo paga.

### Rendición
- Cabecera: rendidor, empresa, temporada, fondo (por rendir / por recuperar), estado `BORRADOR → ENVIADA → APROBADA / RECHAZADA (→ BORRADOR) → REPUESTA` (fondo por rendir: reposición pagada) o `→ REEMBOLSADA` (fondo por recuperar). Moneda CLP.
- **Agregar gasto (flujo definido por Christian, 2026-12-12):** **Monto**, **Concepto** (mantenedor nuevo *Conceptos de gasto*: combustible, alimentación, peaje, alojamiento, pasajes, movilización, otros), **Glosa**, **Imagen** del respaldo (foto con la cámara del celular o archivo JPG/PNG/PDF; `Bytes` en BD) → **Agregar**. Los cuatro son obligatorios; la fecha de registro es automática. Se agregan N gastos y luego se envía la rendición a aprobación. Datos tributarios del respaldo (tipo de documento, RUT emisor, folio) quedan opcionales.
- **Cruce con F1:** una línea con **factura a nombre de la empresa** se vincula al `DocumentoCompra` recibido → no se duplica el gasto y se preserva el crédito fiscal.
- **Permisos:** "Mis rendiciones" (cada usuario ve las suyas), acción "Aprobar rendiciones", "Fondos y reembolsos" (Finanzas).
- Reporte por rendidor / concepto / período, exportable a Excel.

---

## F3 — Conciliación Bancaria (fuera de esta etapa)

### Situación actual
- No existe modelo de **Cuenta Bancaria** de la empresa (se crea en F1c).
- Existen movimientos que salen/entran del banco: `Pago` (cobranza), pagos de la nómina (F1c), entregas de fondos, reposiciones y reembolsos de F2.

### Propuesta funcional
1. Mantenedor **Cuenta Bancaria** por empresa (se construye antes, en F1c).
2. **Importación de cartola** (Excel/CSV por banco; a futuro Fintoc u otro).
3. **Motor de conciliación** automático (monto + fecha ± tolerancia + referencia/RUT) y manual (1:1, 1:N, N:1).
4. Partidas no conciliadas → crear el movimiento faltante.
5. Cierre mensual por cuenta con reporte PDF.

### Preguntas abiertas
- [ ] Cartolas de ejemplo por banco.
- [ ] ¿Archivo o integración directa?
- [ ] ¿Asientos contables / ERP contable externo?

---

## 2. Decisiones del cliente (2026-12-12)

| # | Pregunta | Decisión |
|---|---|---|
| D1 | ¿Agrosan emite factura de compra (DTE 46) a productores que no facturan? | **Pendiente**: se pregunta en la presentación |
| D2 | ¿Todos los proveedores o solo productores? | **Todos** |
| D3 | ¿La factura del productor se cuadra contra lo despachado o contra el precio de la OC? ¿Avisa o bloquea? | **Contra lo despachado**; la diferencia **solo avisa** |
| D4 | ¿Acuse y reclamo ante el SII desde FAS? | **Opcional, por ahora** (fuera del alcance inicial) |
| D5 | ¿Desde cuándo se capturan? ¿Hay facturas cargadas a mano en la CC? | **Sin carga histórica**; la captura es **por temporada**: desde el inicio de la temporada vigente (**1 de noviembre de 2026**) en adelante. No hay facturas a mano en la CC |
| D6 | ¿La nómina reemplaza a la Solicitud de Pago? | **No**: la Solicitud es **previa** a la nómina |
| D7 | ¿Cómo se define la fecha de vencimiento? | *(2026-12-13, reemplaza "la de la factura")* **Fecha del documento + condición de pago del maestro + norma de pago de la empresa** (ej. jueves) = fecha sugerida; **el usuario puede modificarla** |
| D8 | Bancos, cuentas y formato del archivo de pago masivo | **Mantenedor** de cuentas bancarias, con el **formato de archivo asociado** a cada cuenta |
| D9 | Rendiciones | **1 nivel** de aprobación, **solo usuarios FAS**, **solo pesos** por ahora, **un fondo** por trabajador |
| D10 | ¿La Solicitud de Pago previa aplica a todos los proveedores? | **Solo productores**; los demás pasan directo a la nómina |
| D11 | Condiciones de pago especiales (2026-12-13) | Cuotas por componente (**neto en USD / IVA en pesos**); **regla del IVA configurable** (ej. último día hábil del mes siguiente a la factura); forma de pago **Descuento automático** (fuera de la nómina, solo se indica la cuenta de cargo) |
| D12 | Datos del proveedor (2026-12-13) | **Usuario responsable** (usuario de FAS) y **cuenta contable** (mantenedor nuevo, creable inline con "+") |

### Pendientes
- [ ] **P-A (D1):** factura de compra DTE 46 a productores que no facturan.
- [ ] **P-C:** ¿quién aprueba la nómina? ¿Se permiten nóminas extraordinarias fuera de la semanal?
- [ ] **P-D:** además de la cuenta contable del proveedor (D12), ¿se requiere centro de costo o imputación contable por documento? (no hay contabilidad en FAS hoy)
- [ ] **P-E:** monto en USD del neto: ¿se toma de la factura (sección Otra Moneda) o del tipo de cambio de la fecha de la factura? ¿O del tipo de cambio del día de pago?
- [ ] **P-G:** el IVA, ¿se ajusta al día de pago **anterior** para no pasar el plazo de su regla? *(propuesta: sí)*. Y si el día de pago es feriado, ¿día hábil anterior? *(propuesta: sí)*

---

## 3. Etapas de entrega

| Etapa | Contenido | Depende de |
|---|---|---|
| 1 | Captura de documentos recibidos de todos los proveedores + vista "Recibidos" del Monitor DTE + aplicación asistida de NC | Integración LibreDTE (existe) + correo de intercambio configurado |
| 2 | Asociación factura de productor ↔ OC (sugerida y manual) + HABER/DEBE en Cuenta Corriente | Etapa 1 |
| 3 | Solicitud de Pago sobre facturas + datos de pago en la Entidad (responsable, cuenta contable, forma de pago) + mantenedores Cuentas Bancarias (con formato de archivo), Cuentas Contables y Feriados + condición desglosada, regla del IVA y norma de días de pago + fecha de pago editable + Nómina de Pago semanal + Descuento automático | Etapa 2 |
| 4 | Rendición de gastos (fondo fijo / por recuperar, fotos, aprobación, reposición) | Independiente (cruce con Etapa 1) |

Cada etapa: spec en `Docs/` → implementación → QA Codex. Actualizar `CLAUDE.md` §5 y §10 al cerrar cada spec.

## 4. Riesgos

- Sin el correo de intercambio en LibreDTE solo hay RCV (sin detalle, PDF ni referencias): no habría OC referenciada ni aplicación asistida de NC. Verificar antes de comprometer la Etapa 1.
- Como el acuse/reclamo queda fuera por ahora, debe quedar claro que el reclamo dentro de los 8 días se hace en LibreDTE o en el SII.
- Cambiar el pago a productores es un cambio de proceso: Solicitudes antiguas quedan consultables.
- Los formatos de archivo de pago masivo varían por banco: se necesita un ejemplo real de cada banco antes de construir la plantilla.
