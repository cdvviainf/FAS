# Plan de traspaso DTE: LibreDTE → WebFactura

> 2026-12-21 · Estado: **PROPUESTA — STAND BY (2026-12-22)** (sin código)
> Fuente: https://www.webfactura.cl/api/docs/emision_dte/ y /api/docs/consulta_dte/ (únicas 2 guías públicas)
> Restricción del cliente: **no se puede dejar de facturar** → los dos proveedores conviven, las pruebas corren en paralelo y el corte es gradual y reversible.

---

## 1. Qué cambia (LibreDTE vs WebFactura)

| Tema | LibreDTE (hoy) | WebFactura | Impacto en FAS |
|---|---|---|---|
| Auth | Basic `X:hash` | OAuth2 client_credentials → `Bearer` (token 24 h según una página, 1 h + refresh según la otra) | Hay que cachear el token por empresa (Redis) |
| Ambiente | query `_contribuyente_certificacion` | Por host: `api-qa.webfactura.cl` / `api.webfactura.cl` | Parámetro `AMBIENTE` de la Integración elige el host |
| Empresa emisora | Por RUT en el path | Por credenciales (RUTEmisor ≠ credenciales → error 489) | Credenciales **por empresa** (Integración tenant, igual que hoy) |
| Emisión | **2 pasos**: temporal (sin folio) → generar (folio) | `POST /api/v3/pos/dte/sendDTEJson.json` asigna folio y genera el PDF **sin enviar al SII**. Mientras no esté firmado, el documento se puede **eliminar sin consumir el folio y sin NC** (confirmado por el usuario 2026-12-21; no aparece en la doc pública) | El borrador de FAS = documento emitido sin firmar en WebFactura, con su PDF definitivo |
| Idempotencia | Advisory lock + estado `EMITIENDO` | `IdPedido`: si se reenvía, devuelve el mismo documento | Usar `IdPedido = DocumentoDte.id` → reintentos seguros (resuelve el riesgo de filas "varadas" en EMITIENDO) |
| Payload | JSON espejo del XML SII, `Detalle`, números | JSON con raíz `DteSend.Dte[]`, `Detalles`, valores como **string**, **orden de campos obligatorio** (si no, 422) | Serializador propio, no se puede reusar el payload tal cual |
| Respuesta | HTTP real | **Siempre HTTP 200** (salvo 401); el resultado va en `code` del body; errores a veces en `mesage` (sic) | Parseo especial |
| PDF | Binario por tipo/folio/emisor | URL pública `PDFUrl` en la respuesta (y `UrlPdf` en la consulta) | Guardar la URL y descargar/cachear el binario |
| XML | `getXML=1` al generar | `getDocumentsFiltered?resource=XMLFIRMADO`, disponible **más tarde** (envío programado + 30 min) | Job diferido para traer el XML |
| Estado SII | Endpoint por tipo/folio + códigos SII (EPR, RCH…) | Solo `getDocumentsFiltered` → campo `EstadoSII` (único valor documentado: `ACEPTADO`). Filtros: TipoDTE, FchEmis, RUTEmisor, RUTRecep — **no filtra por folio** | Consultar por tipo+fecha+receptor y buscar el folio en la página; reescribir `sii-estado.ts` |
| CAF/folios | Cargados en LibreDTE | Cargados en la cuenta WebFactura (por API no está documentado) | Plan de folios por tipo (§5) |
| Fecha emisión | — | `FchEmis` máximo **10 días** de antigüedad | Validación previa nueva |
| Concurrencia | — | 400 "proceso en uso, intente en unos segundos" | Reintento con backoff |
| Anulación | NC/ND | NC/ND con `CodRef=1` (igual) | Se quita el `actualizar_estado` previo que exigía LibreDTE para referenciar |
| Webhooks, rate limits, track id, catálogo de EstadoSII | — | **No documentados** | Preguntas a WebFactura (§8) |

Tipos soportados: 33, 34, 39, 41, 52, 56, 61, 110, 111, 112 → cubre todo lo que FAS emite hoy (110, 33/34, 52, 61, 112) y lo que falta del Generador DTE (56).

---

## 2. Cómo está acoplado hoy

- `finanzas/facturacion/libredte.adapter.ts` se importa **directo** desde: `dte-emitidos.service`, `factura-exportacion.service`, `factura-nacional.service`, `nota-credito.service`, `monitor-dte.service`, `embarques.service`, `movimientos.service`, `dte-seguimiento-sii.queue`.
- `env.DTE_PROVIDER !== 'libredte'` repetido en ~10 lugares; es **global** (no permite probar un proveedor sin cambiar el otro).
- `DocumentoDte.libredteCodigoTemporal` es la llave del borrador y del PDF borrador (facturas, guía de Embarque: `pdfDisponible = !!libredteCodigoTemporal`). Además se copia a `trackIdSii` en facturas/NC.
- Los 4 mappers (`mappers/*.mapper.ts`) devuelven `LibredteDtePayload`.
- `sii-estado.ts` interpreta textos/códigos propios de la respuesta de LibreDTE.
- El PDF "SII" (timbrado) que se muestra en FAS es **el de LibreDTE**.
- `DocumentoDte` **no guarda qué proveedor lo emitió** → después del corte no sabríamos a quién pedirle el PDF/estado de un documento antiguo.

---

## 3. Arquitectura objetivo

### 3.1 Interfaz de proveedor
`finanzas/facturacion/proveedores/`:

```ts
interface ProveedorDte {
  codigo: 'libredte' | 'webfactura' | 'mock'
  prepararBorrador(doc: DteSii): Promise<{ referencia: string | null }>   // LibreDTE: temporal; WebFactura: solo validación local
  emitir(doc: DteSii, idempotencia: string): Promise<{ folio: number; pdfUrl?: string; xml?: string; raw: unknown }>
  obtenerPdf(ref: DteRef): Promise<Buffer>
  obtenerXml(ref: DteRef): Promise<string | null>                        // WebFactura: puede ser null aún
  consultarEstadoSii(ref: DteRef): Promise<VeredictoSii>                 // normalizado a ACEPTADO/RECHAZADO/PENDIENTE
}
```

- `libredte.adapter.ts` queda **envuelto** (sin cambiar su comportamiento) en `libredte.proveedor.ts`.
- `webfactura.adapter.ts` (HTTP + token) + `webfactura.proveedor.ts`.
- `mock.proveedor.ts` reemplaza los `if (env.DTE_PROVIDER !== 'libredte')` dispersos.
- **Ningún service vuelve a importar un adapter concreto**: todos piden `resolverProveedor(...)`.

### 3.2 Payload neutro + serializadores
- Los mappers pasan a devolver `DteSii` (estructura SII neutra, montos `Decimal`/string, sin nombres de proveedor). Hoy `LibredteDtePayload` ya es casi eso: el cambio es de tipo, no de lógica.
- `serializarLibreDte(DteSii)` = lo actual (identidad).
- `serializarWebFactura(DteSii)` construye el JSON **en el orden exacto** de la doc, con valores string, `Detalle → Detalles`, envoltorio `DteSend.Dte[]`, `IdPedido`, `Folio: "0"`, receptor extranjero `55555555-5` + `Extranjero.Nacionalidad`, `Transporte.Aduana`, `OtraMoneda` en 110/111/112.
- Tests snapshot por tipo (33, 34, 52 traslado y 52 exportación IndTraslado 8, 61, 110 con flete/seguro, 112) contra los ejemplos de la doc.

### 3.3 Qué proveedor se usa: por empresa y tipo de DTE
- Nueva tabla tenant `ProveedorDteEmpresa (empresaId, tipoDte, proveedor, desde, ...)` o un parámetro por tipo en la Integración. Default = `libredte`.
- `env.DTE_PROVIDER` queda como **interruptor general** (`mock` en dev/test; en prod habilita los proveedores reales).
- Permite cortar **tipo por tipo** (ej. primero 52, al final 110) y volver atrás en un clic.

### 3.4 `DocumentoDte` deja de ser LibreDTE-céntrico
Migración:
- `proveedor String` (backfill `'libredte'` en todo lo existente; `'mock'` donde el `codigo` empiece por `MOCK-`).
- Renombrar `libredteCodigoTemporal` → `referenciaProveedor` (mantener la columna física con `@map` para no romper vistas `QA/vista_*.sql`).
- `pdfUrl String?`, `pdf Bytes?` (caché del PDF timbrado — mismo criterio que la decisión #13), `xmlDisponibleEn DateTime?`.
- **Regla:** toda operación sobre un documento ya emitido (PDF, XML, estado SII) se enruta por `DocumentoDte.proveedor`, **nunca** por la configuración vigente. Así las facturas LibreDTE siguen funcionando después del corte.

### 3.5 El flujo de 2 pasos en FAS se conserva (y mejora)
Los usuarios no cambian de flujo (`BORRADOR → Emitir borrador → Firmar → ENVIADA_SII`). Como WebFactura emite sin enviar al SII y permite eliminar mientras no esté firmado, sus pasos calzan casi 1:1 con los de LibreDTE:

| Paso FAS | LibreDTE | WebFactura |
|---|---|---|
| Emitir borrador | `emitir` (temporal, sin folio) + PDF temporal | `sendDTEJson` → folio + `PDFUrl`, **sin firmar ni enviar al SII**. Estado `TEMPORAL_CREADO`; el PDF del borrador **ya es el definitivo** (con folio) |
| Reabrir / rechazar / corregir el borrador | se descarta el temporal | **eliminar** el documento en WebFactura (libera el folio, sin NC) y volver a `BORRADOR`; la corrección se emite como documento nuevo |
| Firmar | `generar` (asigna folio) | **firmar/enviar** el documento ya emitido (endpoint por confirmar, ver §8) → `GENERADO` / `ENVIADA_SII` |
| Estado SII | `actualizar_estado` | job: `getDocumentsFiltered` (TipoDTE + FchEmis + RUTRecep), buscar el folio, mapear `EstadoSII` |
| XML | en la respuesta | job diferido `resource=XMLFIRMADO` hasta que esté disponible |

Detalles de diseño que salen de esto:
- **`IdPedido` es un entero (máx. 2147483647) y devuelve el documento existente si se repite.** Tras eliminar un borrador, la nueva emisión **necesita otro `IdPedido`**. Por eso cada emisión tiene su propia fila de intento (`DocumentoDteIntento`, id autoincremental = `IdPedido`) con folio, `pdfUrl`, `estado` (EMITIDO/ELIMINADO/FIRMADO) y quién/cuándo. El historial queda completo y nada se borra físicamente (soft delete).
- **El folio de un borrador eliminado se reutiliza** en el siguiente documento. Al eliminar, FAS invalida el `pdfUrl`/PDF en caché de ese intento y lo marca ELIMINADO, para que nadie descargue después un PDF con un folio que pasó a ser de otro documento. El PDF de un borrador se muestra siempre con su estado.
- **Riesgo clave: el envío programado.** La documentación habla de un "envío programado" al SII. Si WebFactura firma solo los documentos pendientes pasado cierto plazo, un borrador olvidado en FAS quedaría como documento tributario válido sin que nadie lo firmara. Hay que confirmar si la firma es **solo manual por API** o automática, y en qué plazo. Si es automática: (a) desactivarla para la cuenta, o (b) un job de conciliación que detecte borradores firmados en WebFactura y los pase a `ENVIADA_SII` en FAS, con alerta.
- La "Validación previa DTE" se mantiene **antes** de emitir el borrador, porque desde ese momento el documento ya tiene folio.
- Hay que validar el **PDF de WebFactura contra el formato exigido** por el cliente (DTE 110 en español, CAJA, DUS, etc. — ver memorias del PDF exigido). WebFactura solo personaliza "a solicitud" y con los campos `Adicionales A1–A7`. Como el borrador ya muestra el PDF real, esto se revisa naturalmente en la Fase B.

---

## 4. Modelo paralelo de pruebas (sin tocar la facturación real)

### Fase A — Integración técnica en QA (dev)
- Integración `WEBFACTURA` por empresa en Configuración → Integraciones: `CLIENT_ID`, `CLIENT_SECRET`, `AMBIENTE=qa|produccion` (host). Credenciales cifradas como las demás.
- Probar el adapter contra `api-qa.webfactura.cl` con datos de prueba: token, emisión de cada tipo, error 422/400/489, `IdPedido` repetido, PDF, XML diferido, consulta de estado.
- Grabar las respuestas reales como fixtures para la suite de tests (contrato).

### Fase B — "Sombra" en producción → WebFactura QA
Objetivo: probar el mapeo con **documentos reales**, sin efecto tributario.

- Tabla nueva `DocumentoDteEnsayo` (tenant, soft delete): `documentoDteId`, `proveedor`, `ambiente`, `payloadEnviado`, `respuesta`, `ok`, `folioEnsayo`, `pdf`, `diferencias Json`, `creadoEn/Por`.
- Al firmar un DTE real con LibreDTE, un job BullMQ (best-effort, **nunca** bloquea ni revierte la emisión real) toma el `DteSii`, lo serializa para WebFactura y lo emite en **api-qa**. También un botón "Ensayar en WebFactura" en el Monitor DTE para reprocesar cualquier documento (incluye históricos vía `payloadEnviado`).
- Reporte de ensayos en el Monitor DTE: % aceptados por tipo, errores agrupados, PDF de WebFactura lado a lado con el de LibreDTE, diferencia de totales.
- Guardas: el job **solo** usa host QA (validado en código, no solo por config); `IdPedido` con prefijo de ensayo; activable por empresa.
- Criterio de salida: 2 semanas (o N documentos por tipo, ej. ≥20) con 100 % aceptados en QA y PDF aprobado por el cliente.

> ✅ Confirmado por el usuario (2026-12-21): el ambiente de test de WebFactura funciona y no envía nada al SII. Queda por confirmar solo si acepta datos reales de clientes.
>
> En la sombra se ejercita **el ciclo completo**: emitir → eliminar → volver a emitir (verificar que el folio se reutiliza) → firmar. Así se prueba en QA el camino de "reabrir borrador" antes de usarlo en producción.

### Fase C — Piloto en producción, tipo por tipo
- Con `ProveedorDteEmpresa` se pasa **un solo tipo** de **una empresa** a WebFactura producción. Orden sugerido (de menor a mayor riesgo):
  1. **52 Guía de Despacho** (Agrosan: Movimientos de Materiales y Embarque, incluye IndTraslado 8)
  2. **33/34 Factura Nacional**
  3. **61 NC nacional**
  4. **110 Factura de Exportación**
  5. **112 NC exportación** (+ 56/111 si se habilitan)
- Cada tipo queda en observación ≥1 semana (veredicto SII aceptado, cobranza y Monitor DTE OK) antes del siguiente.
- AGDry: igual pero después (hoy no emite guía por sistema: `emiteGuiaDespachoSistema=false`).

---

## 5. Folios / CAF (el punto crítico del corte)

Un mismo rango de folios **no puede** estar en ambos proveedores a la vez (si los dos lo usan, se duplica un folio y el SII rechaza).

Propuesta por cada tipo de DTE que se corta:
1. Pedir un **CAF nuevo** al SII para ese tipo y cargarlo **solo en WebFactura** (el rango nuevo sigue después del último autorizado).
2. LibreDTE **conserva** su CAF vigente mientras dure la observación → permite **rollback** inmediato (se vuelve el tipo a `libredte` y sigue con sus folios).
3. Terminada la observación: **anular en el SII** los folios sobrantes del CAF de LibreDTE y retirar el CAF de LibreDTE.

Alternativa (si WebFactura lo recomienda): mover el CAF vigente y emitir con `Folio` propio — no la recomiendo porque exige coordinar el último folio usado y quita el rollback.

Además, antes del primer piloto: certificado digital (firma) del representante cargado en WebFactura, empresa habilitada y documentos autorizados. **Confirmar si WebFactura necesita algún trámite ante el SII.**

---

## 6. Cambios por componente

| Componente | Cambio |
|---|---|
| `config/env.ts` | `DTE_PROVIDER` = `mock` / `real`; agregar `webfactura` al enum durante la transición |
| `finanzas/facturacion/` | `proveedores/` (interfaz, resolver, libredte, webfactura, mock), `webfactura.adapter.ts`, `webfactura.types.ts`, `serializadores/`, cache del token en Redis por empresa+ambiente |
| `mappers/*.mapper.ts` | Devolver `DteSii` (sin cambio de lógica) |
| `dte-emitidos.service/.repository` | Delegar en el proveedor; guardar `proveedor`, `pdfUrl`, `referenciaProveedor`; `IdPedido` |
| `factura-exportacion`, `factura-nacional`, `nota-credito` services | Quitar imports de LibreDTE; `trackIdSii` deja de copiar el código temporal; NC: el `actualizarEstadoEmitido` previo pasa a ser un hook exclusivo del proveedor LibreDTE |
| `embarques.service/.repository` | `pdfDisponible` y PDF de guía por `DocumentoDte.proveedor` |
| `movimientos.service` | Ídem (guía de Movimientos) |
| `monitor-dte.service` | Estado/PDF/XML por proveedor; botón y listado de ensayos |
| `sii-estado.ts` | `interpretarEstadoSii` por proveedor; mapa de `EstadoSII` de WebFactura (pedir el catálogo) |
| `dte-seguimiento-sii.queue.ts` | Activo para cualquier proveedor real; + job de XML diferido; + job de ensayo sombra |
| Validación previa DTE | + `FchEmis` ≤ 10 días; + largos de WebFactura (DscItem ≤1000, CdgVendedor ≤60, etc.) |
| Generador DTE (fase 2) | Construirlo directo sobre la interfaz nueva (incluye 56) |
| Migraciones | `documentos_dte` (proveedor, referencia, pdfUrl, pdf, xmlDisponibleEn), `documentos_dte_ensayo`, `proveedor_dte_empresa`; ítem de menú para la pantalla de ensayos/proveedores |
| Docs | Nuevo `Docs/facturacion-proveedores-dte.md`; actualizar `Docs/cobranza.md` y CLAUDE.md §7 y decisión #6 **solo al terminar el corte** |
| Tests | Fixtures de WebFactura, snapshot del serializador por tipo, tests de enrutamiento por `proveedor` (documento LibreDTE antiguo sigue sirviendo PDF tras el corte) |

---

## 7. Fin de LibreDTE

Antes de cancelar la cuenta LibreDTE:
- Respaldo masivo: por cada `DocumentoDte` con `proveedor='libredte'` y `GENERADO`, descargar PDF timbrado y XML y guardarlos en BD (`pdf`/`xml`). Script en `QA/`, ejecución en prod **solo con orden expresa**.
- Tras el respaldo, el proveedor `libredte` sirve los PDF/XML desde BD (modo solo lectura); las consultas de estado SII de documentos antiguos ya cerrados no se necesitan.
- Recién ahí: retirar el adapter y actualizar CLAUDE.md (decisión #6) y las memorias.

---

## 8. Preguntas para WebFactura (bloquean fases B/C)

1. Duración real del token (24 h vs 1 h) y si hay `refresh_token`. ¿Las credenciales son distintas para QA y producción?
2. Catálogo completo de `EstadoSII` (aceptado con reparos, rechazado, pendiente…) y si se expone el track id / glosa del SII.
3. ¿Existe filtro por **Folio** en `getDocumentsFiltered` o un endpoint de documento puntual?
4. Webhooks/callbacks de cambio de estado SII.
5. Carga de CAF: ¿por API o solo por la web? Consulta de folios disponibles y alerta de folios bajos. Proceso recomendado para migrar desde otro proveedor.
6. ~~¿El ambiente QA envía algo al SII?~~ No envía (confirmado). ¿Se puede usar con datos reales de clientes?
6a. **Endpoints de eliminar y de firmar/enviar** (revisar la doc/Postman primero; si no están, el usuario lo pregunta) un documento emitido sin firmar (no están en la doc pública): path, parámetros (¿tipo+folio, id interno o IdPedido?), respuestas.
6b. ✅ Confirmado (2026-12-22): **WebFactura firma automáticamente pasado un tiempo.** Falta: ¿cuál es el plazo? ¿Se puede configurar o desactivar por cuenta?
6c. Tras eliminar: ¿el folio vuelve siempre al próximo emitido (mismo tipo)? ¿Se puede reutilizar el mismo `IdPedido` o queda tomado?
6d. ¿El `PDFUrl` de un documento eliminado deja de funcionar?
7. Personalización del PDF (formato exigido para DTE 110: idioma, unidades, DUS, etc.) y si el PDF se puede pedir en binario autenticado en vez de URL pública.
8. ¿WebFactura envía el DTE por correo al receptor automáticamente? ¿Se puede desactivar?
9. Rate limits; comportamiento de "proceso en uso" (¿bloqueo por empresa?).
10. Unidad de `TpoCambio` / decimales permitidos en exportación y redondeo esperado en `MntExeOtrMnda`.
11. ¿Se requiere algún trámite ante el SII para usar WebFactura como software de facturación?
12. Colección Postman (solo bajo solicitud).

---

## 9. Riesgos

| Riesgo | Mitigación |
|---|---|
| Folio duplicado entre proveedores | CAF separado por proveedor (§5) |
| PDF de WebFactura no cumple el formato exigido por el cliente | Validarlo en Fase B, antes de cualquier piloto |
| Estado SII mal interpretado (catálogo no documentado) | Fail-safe actual: solo cambia ante señal clara; preguntar el catálogo |
| Orden de campos / strings → 422 | Serializador con tests snapshot + ensayos sombra |
| Documentos históricos sin proveedor | Columna `proveedor` + enrutamiento por documento |
| Sombra afecta la emisión real | Job aislado, best-effort, host QA forzado en código |
| `FchEmis` > 10 días rechazada | Validación previa |
| Borrador olvidado firmado solo por el envío programado (**confirmado que existe**) | Job de conciliación **obligatorio** que pase a `ENVIADA_SII` los borradores firmados en WebFactura, con alerta; mostrar en el borrador cuánto falta para la firma automática; pedir que se desactive o se alargue el plazo si se puede |
| PDF de un borrador eliminado circula con un folio que luego se reutiliza | Intento marcado ELIMINADO, PDF invalidado, el PDF siempre muestra el estado |

---

## 10. Orden de trabajo y tamaño estimado

| # | Entregable | Tamaño |
|---|---|---|
| 0 | Respuestas de WebFactura (§8) + credenciales QA | — (externo) |
| 1 | Refactor sin cambio funcional: interfaz `ProveedorDte`, `DteSii`, proveedor LibreDTE + mock, columna `proveedor`. **QA completo: producción debe quedar idéntica** | M |
| 2 | Adapter + serializador WebFactura + tests contra QA (Fase A) | M |
| 3 | Ensayos sombra + pantalla en Monitor DTE (Fase B) | M |
| 4 | `ProveedorDteEmpresa` + flujo 1 paso + jobs XML/estado (prep Fase C) | M |
| 5 | Pilotos por tipo (Fase C) + plan de CAF | Calendario del cliente |
| 6 | Respaldo y retiro de LibreDTE | S |

El paso 1 se puede desplegar a producción solo (no cambia nada visible) y deja todo listo para probar WebFactura sin riesgo.
