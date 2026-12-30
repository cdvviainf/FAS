# Plan — Temporada obligatoria en todas las cabeceras transaccionales (nov-2026)

> Regla del usuario (2026-11-16): **todo registro transaccional debe tener `empresaId` y `temporadaId`**.
> Supersede la decisión del 2026-11-06 (`plan-temporada-listados-nov2026.md`) de que Embarques
> heredaran la temporada vía `notaVenta.temporadaId` y Stock/Pallets vía `recepcion.temporadaId`
> sin columna propia.

## Diseño final implementado (2026-11-16, tras aclaración del usuario)

> "La empresa y temporada seleccionada en la parte superior rige para todas las transacciones que
> realizo. En ningún caso esto es un select del formulario." — "No existen hijos de otra temporada."
> — "Los registros con fecha noviembre 2026 en adelante son de la temporada 2026-2027, el resto 2025-2026."

- La temporada viaja en la cabecera `X-Temporada-Id` (como `X-Empresa-Id`); ningún form ni body la lleva.
- Raíces → temporada de la cabecera; hijos → la del padre; jobs sin usuario → padre o por fecha.
- No se cambia al editar. Listados nuevos filtran por la cabecera (`filtroTemporadaActiva`).
- Backfill: hijos ← padre; raíces ← corte 2026-11-01 ("2026-2027" / "2025-2026").
- Spec: `Docs/00-entorno-general.md` §6 E3 (supersesión 2026-11-16) + notas por módulo.

Lo que sigue abajo es el plan previo (las secciones sobre "por fecha" quedan reemplazadas por lo anterior).

## Decisiones (usuario, 2026-11-16)

1. **Alcance: solo cabeceras** (documentos raíz). Líneas, cuotas y adjuntos siguen colgando de su cabecera.
2. **Hereda al crear y queda fija:** un documento hijo copia la temporada de su padre al crearse.
   Los que no tienen padre usan la temporada vigente por su fecha (`temporadaParaMovimientoAutomatico`
   / `temporadaParaCrear`: rango de fechas → predeterminada → más reciente).
3. **Todos los listados filtran por la temporada activa** (como hoy Cierre/OC/Recepción).

## Estado actual

- `empresaId`: presente en todas las cabeceras transaccionales.
- `temporadaId NOT NULL` (9): `notas_venta`, `ordenes_compra`, `instructivos_embalaje`, `recepciones`,
  `reclamos`, `solicitudes_inspeccion`, `productor_contratos`, `movimientos_cuenta_corriente`, `solicitudes_pago`.

## Tablas a agregar `temporadaId Int NOT NULL` + FK compuesta `(empresaId, temporadaId) → temporadas(empresaId, id)` + índice

| Tabla | Al crear (servicio) | Backfill de existentes |
|---|---|---|
| `embarques` | Cierre (`notas_venta.temporadaId`) — `embarques.repository.ts:925/1007/1014/1025` | Cierre |
| `solicitudes_reserva` | Embarque — `embarques.repository.ts:1037/1087` | Embarque |
| `embarque_packing_lists` | Embarque — `embarques.repository.ts:674` | Embarque |
| `instructivos_hijos` | Embarque — `embarques.repository.ts:1313` | Embarque |
| `pallets` | Recepción — `recepciones.repository.ts:683` | Recepción |
| `proformas` (export) | Embarque — `proforma.repository.ts:288` | Embarque |
| `facturas_exportacion` | Embarque — `factura-exportacion.repository.ts:332` | Embarque |
| `facturas_nacional` | Embarque o Proforma Materiales; sin padre → por fecha — `factura-nacional.repository.ts:538/554/557` | idem (por `fechaDocumento`/`creadoEn`) |
| `notas_credito` | Factura (export o nacional) — `nota-credito.repository.ts:72/152` | Factura |
| `provisiones` | Reclamo — `reclamos.repository.ts:303/727` | Reclamo |
| `pagos` | Por fecha del pago — `pago.repository.ts:367` | `fecha` |
| `saldos_a_favor_cliente` | Pago que lo origina — `pago.repository.ts:415` | Pago / `creadoEn` |
| `movimientos` (materiales) | Por `fechaMovimiento` — `movimientos.repository.ts:126/635` | `fechaMovimiento` |
| `ordenes_compra_material` | Por `fecha` — `ordenes-compra.repository.ts:151` | `fecha` |
| `proformas_material` | Por fecha — `proformas-venta.repository.ts:188` | fecha documento / `creadoEn` |
| `proformas_productor` | Por fecha — `proformas.repository.ts:128` | fecha documento / `creadoEn` |
| `documentos_manuales` (Generador DTE) | Por `fechaDocumento` — `generador-dte.repository.ts:183` | `fechaDocumento` |

Orden del backfill en la migración: primero las tablas sin padre (por fecha) y los padres directos;
luego los hijos (Embarque → reserva/packing/instructivos hijos/proformas/facturas export →
NC; Recepción → pallets; Reclamo → provisiones; Pago → saldos). La migración **falla** si una empresa
con datos no tiene temporadas (mismo criterio que `20261109230000`).

## Fuera del alcance (propuesta)

- Técnicas, ya ligadas a su documento de origen: `documentos_dte`, `documentos_emitidos`,
  `audit_logs`, `correos_enviados`, `templates_carga`.
- Acumulados no estacionales: `saldos_articulo` (saldo de bodega).
- Puentes/cuotas con `empresaId` (`factura_*_cuotas`, `pago_aplicacion_*`, `saldo_a_favor_aplicacion`,
  `oc_solicitudes_inspeccion`, `recepcion_instructivos_embalaje`, `embarque_stacking_rangos`): son detalle.

## Listados (API `?temporadaId=` + web con temporada activa, `enabled: !temporadaCargando`)

- **Cambian de fuente** (hoy filtran por el padre → pasan a la columna propia): Embarques, Gestión de
  Pallets, Reporte Stock Fruta, Monitor DTE (si filtra por origen).
- **Nuevos filtros:** Proformas export, Facturación Exportación (landing), Factura Nacional, Notas de
  Crédito, Pagos/Cobranza, Saldos a favor, Provisiones, Movimientos de materiales, OC Materiales,
  Proformas Materiales, Proformas Productor, Generador DTE.
- Vistas BI: `th_embarques` puede pasar a `e."temporadaId"` (hoy usa la del Cierre, equivalente).

## Temporada inmutable (decisión usuario 2026-11-16: "la temporada no es cambiable")

Hoy se puede cambiar al editar: selector visible en edición en los forms de **OC fruta**
(`orden-compra-form.tsx:766`), **Recepción** (`recepcion-form.tsx:556`) e **Instructivo de Embalaje**
(`instructivo-form.tsx:619`); y los update de API de **Cierre, Reclamo, OC, Recepción e Instructivo**
aceptan `temporadaId` (`validarTemporadaEnEdicion` solo valida que exista).

- Web: en edición la temporada se muestra **solo lectura** (selector solo al crear).
- API: un update con `temporadaId` distinto al persistido se **rechaza** (`ValidationError`
  accionable); igual o ausente → sin cambio. Aplica a todas las cabeceras con temporada.
- Con esto la herencia fija nunca se desalinea (un padre no puede cambiar de temporada).

## Riesgos / decisiones

- **Cobranza filtra igual** que el resto (decisión usuario): al cambiar el selector no se ve la cartera
  de otra temporada.
- **Materiales cruza temporadas:** el Kardex/PMP es continuo; el filtro aplica solo al listado de
  Movimientos, no al cálculo de saldos ni al Kardex.
- **Coolify:** nueva migración con backfill.

## Spec

Actualizar `Docs/00-entorno-general.md` (regla transversal) y los specs afectados (`ventas.md`,
`cobranza.md`, `materiales.md`, `productores.md`, `reclamos.md`) con la supersesión.
