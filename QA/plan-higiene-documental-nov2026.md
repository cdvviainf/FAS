# Plan — Higiene documental y deuda de calidad (nov-2026)

> Para ejecutar con Claude Code siguiendo el ciclo habitual (análisis + autorización → implementar → QA Codex → corregir → tests finales), **un commit por etapa**.
> Exclusiones de commit de siempre: `data.json`, `agrosan_proyecto.html`, `QA/*.sql`.
> **Regla de oro de este plan:** la fuente de verdad es el **código actual** (`fas-api`/`fas-web`, `prisma/schema.prisma`, `git log`). Cada afirmación que se escriba en un `.md` debe verificarse contra el código, no contra otro `.md`.

---

## Diagnóstico (por qué este plan)

1. `Docs/00-entorno-general.md` §8 (tablero) y §10 (checklist) están obsoletos: marcan Compras, Ventas y Finanzas como "⏳ Pendiente, sin spec", pero `compras.md`, `ventas.md` y `cobranza.md` existen y están construidos.
2. `CLAUDE.md`: §10 (fases) tiene todo sin marcar; la decisión #6 (proveedor DTE) sigue "⏳ Pendiente" aunque ya se emiten DTE con estado SII; §7 (reglas provisionales: `OC-{YYYY}-{NNNN}`, `LOTE-…`, `NV-…`, `StockMovimiento`) probablemente ya no coincide con lo implementado; §3 dice Puppeteer en Fase 3 (superseded por Playwright, decisión #12).
3. Las cabeceras de los specs no reflejan su estado real: `ventas.md` = "BORRADOR DE CONTEXTO", `compras.md` = "v0.1".
4. `Docs/temporada.md` (9-nov) dice que el único consumidor es Solicitud de Inspección; el commit `88851f1` llevó temporada a todas las cabeceras.
5. `compras.md`, `calidad.md`, `ventas.md` y `cobranza.md` acumulan bloques "Supersesión" con texto tachado (incluso supersesiones revertidas): para conocer el estado vigente hay que leer toda la historia.
6. Hay dos registros de QA: `Docs/Hallazgos/` (abandonado desde el 27-oct; 14 ítems "Corregido" sin validar y 3 "Pendiente") y `.qa-workflow/` + `QA/plan-*.md` (el vigente).
7. Facturación: los 4 últimos commits cambiaron cuatro veces cómo va Flete/Seguro en el DTE 110 (`527c7a0` → `515c3f8` → `67dd1d3` → `1216bdf`). Falta una decisión escrita y un test que la fije.
8. Hay muy pocos tests en `fas-api` (~19 archivos) para un ERP que emite DTE.
9. No está verificado si las migraciones están desplegadas en Coolify (el resumen de octubre dejaba 2 pendientes).
10. Hay archivos sin trackear que sí deberían versionarse: `RESUMEN_DESARROLLO_oct2026.txt` y `QA/plan-temporada-cabeceras-nov2026.md`.

---

## Etapa 1 — Tablero y contrato global al día (solo docs)

**Archivos:** `Docs/00-entorno-general.md`, `CLAUDE.md`.

1. Rehacer la tabla **§8 "Estado de specs"** de `00-entorno-general.md` con una fila por spec que exista en `Docs/` (incluidos `compras.md`, `ventas.md`, `cobranza.md`, `cobranza-gestion.md`, `cobranza-score-riesgo.md`, `empresas.md`, `integraciones.md`, `auditoria.md`, `temporada.md`, `webhook-fas.md`, `api-solicitudes.md`, `agrosan_etapa4_motor_documentos.md` y los anexos). Columnas: **Módulo · Sección · Spec · Estado del spec · Estado de implementación · Pendientes conocidos**.
   - Estados permitidos (usar solo estos): `📝 Borrador` · `✅ Spec cerrado` · `🟡 Implementado parcial` · `✅ Implementado` · `⏳ Sin spec`.
   - **Ampliación (2026-11-18, decisión de Christian):** se agrega `⏳ Sin implementar` para módulos con spec pero sin código (ej. Gestión de Cobranza, Score de riesgo).
   - "Pendientes conocidos" sale de los propios specs y del código (ej.: NC/ND parciales y por reclamo; colisión de N° de instructivo con 2 embarques de una misma NV; punto abierto del score de riesgo; Liquidaciones sin spec; Dashboard; Finanzas — costos).
2. Actualizar el checklist **§10**: marcar lo resuelto y, en cada ítem, dejar una referencia (commit o spec) que lo respalde.
3. `CLAUDE.md`:
   - §10 Fases: marcar `[x]` lo implementado, verificando contra el código; donde un ítem cambió de forma (ej. "Puppeteer" → Playwright), corregir el texto.
   - §11 decisión #6: registrar el proveedor DTE realmente en uso (leer `DTE_PROVIDER` y el adaptador en `fas-api/src/modules/finanzas/facturacion/`). Si el código no permite determinarlo, **preguntarme**, no inventar.
   - §7 Reglas de negocio: contrastar cada regla con el código. Si quedó superseded, reemplazarla por un puntero al spec que corresponda (`ver compras.md §x`), sin duplicar contenido.
   - Subir la versión del encabezado (0.3 → 0.4) y la fecha.

**Aceptación:** ninguna fila del tablero contradice el código; el diff solo toca esos 2 archivos.

---

## Etapa 2 — Cabeceras de specs y `temporada.md`

1. En **todos** los specs de `Docs/`, dejar un bloque de cabecera uniforme:
   ```
   > | Estado del spec | … |  Estado de implementación | … |  Última verificación contra código | YYYY-MM-DD (commit corto) |
   ```
   En particular, corregir `ventas.md` ("BORRADOR DE CONTEXTO") y `compras.md` ("v0.1").
2. Reescribir `Docs/temporada.md` a partir del código actual: qué cabeceras llevan `temporadaId`, si es obligatorio, cómo manda el selector superior, cómo filtran los listados, la regla de correlativos por temporada (ej. `SI-{codTemporada}-{NNNN}`) y el reset al cambiar de empresa. Base: commits `88851f1`, `6900698`, `9beed7a`, `66fc001`.
3. Resolver el ítem E3 de `00-entorno-general.md` ("confirmar qué módulos son season-scoped") con lo que muestra el código.

**Aceptación:** `grep -rn "BORRADOR DE CONTEXTO\|v0.1" Docs/*.md` no devuelve cabeceras desactualizadas.

---

## Etapa 3 — Consolidar los specs con muchas supersesiones

**Alcance:** `compras.md`, `calidad.md`, `ventas.md`, `cobranza.md` (en ese orden; **un commit por archivo**).

Para cada archivo:
1. Reescribir el cuerpo para que describa **solo el estado vigente** (modelo, reglas, contratos API, permisos), verificado contra `schema.prisma`, los `*.routes.ts` y los `*.schema.ts`.
2. Mover todas las supersesiones (incluidas las revertidas) a una sección final **"Historial de decisiones"**: una línea por decisión con fecha, qué cambió, quién decidió y commit. Eliminar el texto tachado del cuerpo.
3. No perder ninguna regla vigente. Antes de borrar un bloque, comprobar que su contenido vigente quedó en el cuerpo.
4. Respetar el formato canónico de 10 secciones del proyecto.

**Aceptación:**
- El cuerpo no contiene `~~` ni "Supersesión".
- Codex revisa, para cada archivo, que toda regla vigente del original siga presente (lista de chequeo en la ronda QA).

---

## Etapa 4 — Unificar el registro de QA

1. En `Docs/Hallazgos/`:
   - Revisar los 14 ítems "Corregido" (10 en `solicitud-inspeccion.md`, 4 en `orden-de-compra.md`) y los 3 "Pendiente" (`mantenedores-generales.md`) contra el código actual.
   - Pasar cada uno a `Validado`, `Pendiente` o `Descartado`, con evidencia (archivo:línea o commit).
   - **No corregir código en esta etapa.** Si algún hallazgo sigue vivo, listarlo para una etapa aparte.
2. Agregar al `README.md` de Hallazgos que la carpeta queda **cerrada/histórica** desde esta fecha y que el QA vigente vive en `QA/plan-*.md` + `.qa-workflow/<plan>/`.
3. Crear `QA/README.md` con la convención vigente: nombre de los planes, qué contiene cada `qa-ronda-N.md` / `tests-ronda-N.md`, y qué entra al repo y qué no.
4. Revisar `.gitignore`: decidir explícitamente si `.qa-workflow/` se versiona. **Preguntarme** antes de cambiarlo.
5. Commitear `RESUMEN_DESARROLLO_oct2026.txt` (moverlo a `Docs/resumenes/`) y `QA/plan-temporada-cabeceras-nov2026.md`.

---

## Etapa 5 — Facturación: fijar la regla de Flete/Seguro en el DTE 110

1. Leer los commits `527c7a0`, `515c3f8`, `67dd1d3` y `1216bdf`, y el código vigente.
2. Documentar en `cobranza.md`, sección DTE 110, una **regla única** que incluya:
   - cómo se emite Flete/Seguro (ítem, recargo/descuento global o glosa) según la cláusula de venta (FOB/CFR/CIF…) y el on/off;
   - cómo afecta al total y a las cuotas;
   - qué se ve en la pantalla de Factura;
   - la base normativa o la confirmación del cliente que la respalda.
3. Si la regla final no tiene respaldo explícito (documento SII o confirmación del cliente), **marcarlo como decisión abierta y preguntarme**. No asumir.
4. Agregar tests unitarios en `factura-exportacion.mapper.test.ts` que fijen el comportamiento: al menos una prueba por cláusula × on/off, más el caso de cuotas sobre el total.

**Aceptación:** los tests nuevos pasan, y si alguien vuelve a cambiar el mapper sin actualizar el spec, un test falla.

---

## Etapa 6 — Red mínima de tests en lo tributario y lo transaccional

**Objetivo:** cubrir primero lo que más duele si se rompe. No se busca % de cobertura.

1. **DTE:** mappers 33/34/110/61/112 (forma de pago, exento por línea, tipo de cambio en la glosa, DUS, nombre de 80 caracteres o menos, bloqueos por datos faltantes).
2. **Cobranza:** pagos y saldo a favor, paso automático a `PAGADA`, proceso diario `VENCIDA`, NC de anulación.
3. **Correlativos por temporada:** que no haya duplicados bajo concurrencia (dos creaciones simultáneas).
4. **Stock / despacho:** no se puede despachar más de lo disponible.
5. **Solicitud de Pago a Productores:** que no se pague dos veces lo mismo.

Primero listar qué existe ya en `fas-api/tests` y proponer los casos; **esperar mi autorización** antes de escribir tests (regla del ciclo).

---

## Etapa 7 — Verificación de despliegue (solo informe, sin cambios)

1. Generar un informe que compare `fas-api/prisma/migrations/` con lo aplicado en el ambiente de Coolify. Si no hay acceso, entregarme el comando exacto (`prisma migrate status`) para correrlo yo.
2. Listar las migraciones pendientes y avisar si alguna es destructiva (drops, cambios de tipo, backfills).
3. Dejar el resultado en `QA/estado-migraciones-<fecha>.md`.

---

## Fuera de alcance de este plan

- Lint de `fas-web` (41 errores preexistentes): va en un plan aparte.
- Specs nuevos (Liquidaciones, Dashboard, Finanzas — costos).
- Cualquier cambio funcional que no sea el test/documentación de la Etapa 5.
