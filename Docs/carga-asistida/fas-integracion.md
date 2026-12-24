# FAS — Integración con los servicios de Extracción y Asistente — Spec técnico

> | Campo | Valor |
> |---|---|
> | **Sección** | Compras › Recepción · Operaciones › Stock · Configuración |
> | **Estado del spec** | 📝 Borrador para implementación — Etapas 1 y 2 aprobadas (2026-11-29). Etapa 1 reescrita al modelo DataNorm 1.R/1.I (2026-12-08) |
> | **Estado de implementación** | 🟡 Etapa 1 web implementada (2026-12-08, en QA). Etapa 2: **2.3 Proveedor OAuth implementado** (2026-12-16); **2.4a asistente-auth + manifiesto + `stock.corregir_pallet` y 2.4b `recepcion.cargar` implementados** (2026-12-16). Asistente conectado a **producción** directamente (decisión 2026-12-16) |
> | **Arquitectura** | `viain-ia/Docs/00-arquitectura.md` (repositorio hermano `../viain-ia`). Los servicios se especifican en `viain-ia/Docs/servicio-extraccion.md` (DataNorm: §5.4 fuente de maestros, §5.5 revisión incrustable, §5.6 asistente de instalación) y `viain-ia/Docs/servicio-asistente.md`. **Este documento cubre solo lo que cambia en FAS.** |
> | **Paquete** | `@agtechlive/data-norm` **^0.7.0** (npm público; 0.7.0 agrega la fuente de celda `DETERMINADO` y el `tipo` de los mensajes de validación): `ClienteDataNorm` en `fas-api`; `@agtechlive/data-norm/navegador` (`abrirRevision`) en `fas-web` |
> | **Backend** | `fas-api` · nuevo módulo `src/modules/carga-asistida/` + `src/modules/oauth/` + plugin `asistente-auth` · catálogo de la API externa (`externo.catalogo.ts`) |
> | **Frontend** | `fas-web` · `src/app/dashboard/compras/recepciones/…` y `src/app/dashboard/configuracion/carga-asistida/` (la grilla de revisión **no** vive en FAS: es la pantalla incrustable de DataNorm; la PWA tampoco: es del Servicio Asistente) |
> | **Verificado contra código** | 2026-12-08 (commit `f248f39`) |

---

## 1. Propósito

Conectar FAS a los dos servicios reutilizables:

- **Etapa 1 — Servicio de Extracción (DataNorm):** la cabecera de la Recepción se crea en FAS como hoy (modo, OC o Instructivos, planta y dirección). Para cargar las líneas, el usuario elige **Carga manual** (el flujo actual, sin cambios) o **Carga asistida**: FAS abre una **sesión de revisión** de DataNorm en una **ventana que se abre sobre la Recepción** (iframe en un diálogo casi a pantalla completa). Ahí el usuario sube **cualquier archivo**, corrige y confirma. Antes de confirmar, DataNorm le pide a FAS que **valide** las líneas (FAS las resuelve contra sus maestros y las pasa por el motor de Recepción en seco). Al confirmar, DataNorm registra el aprendizaje y avisa a FAS, que lee lo confirmado y **carga las líneas en la Recepción con el motor actual**. FAS no construye grilla ni envía feedback.
- **Etapa 2 — Servicio Asistente:** FAS publica dos **acciones** (`recepcion.cargar` y `stock.corregir_pallet`) según el contrato del Asistente, y actúa como **proveedor de identidad** para que los usuarios entren a la PWA con su cuenta de FAS.

**Principio rector:** las reglas de negocio siguen siendo las de FAS. La carga asistida **invoca** el motor de Recepción (`recepciones.motor.ts → procesarCargaExcel`) y la edición de stock (`stock.service.editarLote`); no las duplica ni las salta.

## 2. Actores y permisos

| Actor | Qué hace | Permiso (perfil + ítem + nivel) |
|---|---|---|
| Operador de recepción (web o vía Asistente) | Sube archivos, completa y confirma la Recepción | `COMPRAS_RECEPCION` · `TOTAL` |
| Operador de stock (vía Asistente) | Corrige pallets | `OPER_STOCK_EDICION` · `TOTAL` |
| Usuario de solo lectura | Ve sesiones de carga | `COMPRAS_RECEPCION` · `LECTURA` |
| Administrador | Panel de aprendizaje (formatos y alias del Servicio de Extracción para su empresa) | **Nuevo** ítem `CONFIG_CARGA_ASISTIDA` (`LECTURA` ver / `TOTAL` desactivar) |
| Servicio Asistente | Llama a las acciones **con el token del usuario** | El mismo permiso que la acción exige al usuario (no tiene permisos propios) |
| DataNorm (webhooks de validación y de resultado) | Pide validar lo revisado y avisa la confirmación | Firma `X-Firma` con el secreto de webhook de la Aplicación "fas", guardado en la integración `EXTRACCION` de la empresa dueña de la sesión (§9.1); no actúa como usuario |
| DataNorm (fuente de maestros) | Solo asistente de instalación / pruebas (en producción FAS envía todas las listas en cada sesión, §5.2) | `ClienteApi` "datanorm" con `MAESTROS_GET` y los maestros del perfil, incluidos `productores` y `packings` (`Docs/api-externa.md`) |

- El manifiesto que FAS entrega al Asistente **se filtra por los permisos del usuario del token**: un usuario sin `OPER_STOCK_EDICION TOTAL` no ve `stock.corregir_pallet`.
- Una sesión de carga pertenece a su creador; solo él la responde y confirma (**`[DECISIÓN D7]`**).

## 3. Glosario

| Término | Definición |
|---|---|
| **Sesión de carga** | Estado de negocio de una carga asistida **en FAS** (`SesionCarga`): sesión de revisión de DataNorm asociada (web), resultado del motor y Recepción creada. Es la `referencia` de la sesión de revisión y, para el Asistente, la `refSistema` (su `codigo`). |
| **Sesión de revisión** | Sesión de DataNorm (`POST /v1/sesiones-revision`) con su pantalla incrustable: el usuario sube el archivo, corrige y confirma ahí. Vale **7 días** sin confirmar; el token de cada apertura vale 2 h y se extiende con el uso (DataNorm 0.8.0). |
| **Perfil de revisión** | Configuración en DataNorm del documento a revisar (`fas-recepcion`): tipo de documento, dominios de fas-web, webhooks de FAS y tema (§9.6). |
| **Fuente de maestros** | La API externa de FAS (`/api/externo`), de donde DataNorm lee los valores válidos de los campos que no vienen en la sesión. |
| **Propuesta** | Solo Asistente (Etapa 2): cabecera + filas con `valor` (código o texto), `valorId` (resuelto por FAS), confianza y fuente por celda. |
| **Template de sistema** | Template de lectura **en memoria** (no es un `TemplateCarga` persistido): columnas = claves de campo, cabecera en la fila 1 y datos desde la 2 (`excel-sistema.ts`). FAS le entrega al motor un Excel generado con él; la Recepción conserva su `templateCargaId`. |
| **Espacio** | Clave con la que FAS separa sus datos en los servicios: `fas-empresa-{empresaId}`. |

## 4. Modelo de datos (FAS)

### 4.1 Modelos nuevos

```prisma
enum OrigenSesionCarga  { WEB ASISTENTE }
enum TipoSesionCarga    { RECEPCION CORRECCION_STOCK }
enum EstadoSesionCarga  {
  EN_REVISION      // web: sesión de revisión de DataNorm abierta (el usuario sube, corrige y confirma allá)
  PROCESANDO FALTAN_DATOS PROPUESTA   // solo Asistente (Etapa 2)
  CONFIRMANDO      // cargando las líneas en la Recepción
  CARGADA ERROR DESCARTADA
}

model SesionCarga {                 // tenant (prisma-tenancy MODELOS_TENANT)
  id, empresaId, temporadaId,       // temporada = la de la Recepción
  codigo String                     // SC-{AAAA}-{NNNN}, correlativo por empresa y año (advisory lock) — `referencia` de la sesión de revisión
  origen OrigenSesionCarga @default(WEB), tipo TipoSesionCarga @default(RECEPCION), estado EstadoSesionCarga,
  recepcionId Int?                  // web: la Recepción (cabecera ya creada) cuyas líneas se cargan; FK compuesta (empresaId, recepcionId)
  sesionRevisionId String?          // UUID público de la sesión de revisión
  revisionVenceEn DateTime?         // `venceEn` de la revisión (7 días, GET /v1/sesiones-revision/:id), no el del token; lo sincroniza el respaldo
  extraccionId Int?                 // la que informa la sesión de revisión confirmada
  datosConfirmados Json?            // GET /v1/sesiones-revision/:id al confirmar (cabecera, filas)
  advertenciasAceptadas Json?       // las que el usuario aceptó en DataNorm
  ultimaValidacion Json?            // { errores, advertencias, en } (cantidades) de la última validación — diagnóstico
  resultado Json?                   // detalle del último intento de carga con error
  usuarioId String                  // creador (D7)
  creadoEn … creadoPor … actualizadoEn … actualizadoPor … eliminadoEn … eliminadoPor …
  @@unique([empresaId, id])
  // únicos parciales WHERE "eliminadoEn" IS NULL: (empresaId, codigo); (sesionRevisionId);
  // (recepcionId) WHERE estado IN (EN_REVISION, CONFIRMANDO) — a lo sumo una sesión activa por Recepción
  @@map("sesiones_carga")
}
```

- **Etapa 2 (Asistente):** `claveIdempotencia`, `propuesta`, `faltantes`, `palletId`, `feedbackEnviadoEn` y `SesionCargaArchivo` (archivo original, tabla hija `Bytes`) se agregan con la migración de la Etapa 2; la Etapa 1 web no los usa.
- **El token de la pantalla nunca se guarda** (DataNorm lo entrega una sola vez y viaja solo en la respuesta al navegador del creador).
- **El aprendizaje (formatos y alias) no se guarda en FAS:** vive en DataNorm, por espacio. FAS lo consulta y administra a través de su API (§5.6).
- **La grilla, el borrador y el archivo original no se guardan en FAS** (origen WEB): viven en la sesión de revisión de DataNorm (borrador versionado; archivos con la retención de la Aplicación, 400 días). FAS guarda solo lo confirmado (`datosConfirmados`) y el Excel generado como adjunto de la Recepción (§5.4).
- **Modo, OC o Instructivos, planta y dirección no se guardan en `SesionCarga`:** son de la Recepción (D13).

### 4.2 Cambios a modelos existentes (aditivos)

| Modelo | Cambio | Motivo |
|---|---|---|
| `Recepcion` | Relación inversa `sesionesCarga` (sin columna nueva) | Trazabilidad: la sesión `CARGADA` de una Recepción es la que cargó sus líneas; el Excel generado queda como adjunto `Carga_asistida_{codigo}.xlsx`. |
| `Entidad` (productor ↔ planta) | **`[DECISIÓN D14]`** + tabla física N:M `ProductorPlanta { id, empresaId, productorId, plantaId, auditoría, eliminadoEn }` (tenant, soft delete; único parcial `(empresaId, productorId, plantaId) WHERE "eliminadoEn" IS NULL`), **editable** en la ficha del Productor ("Plantas habituales": agregar y quitar). Migración: backfill con los pares productor–planta de las Recepciones existentes (productor de la OC o de los Instructivos). | Acortar y sugerir la planta en la cabecera de la Recepción (§5.2, paso 4). Aplica también a la carga manual: va además en `Docs/compras.md` y `Docs/productores.md`. |
| `EntidadDireccion` (regla, `Docs/entidades.md` R4) | **`[DECISIÓN D11]`** Toda entidad con direcciones vigentes tiene **exactamente una** `esPorDefecto` (hoy: a lo sumo una). La primera dirección queda por defecto; no se puede desmarcar la predeterminada sin marcar otra; al anular la predeterminada, pasa a la más antigua vigente. Migración: backfill de la más antigua en las entidades con direcciones y sin predeterminada; índice único parcial `(entidadId) WHERE "esPorDefecto" AND "eliminadoEn" IS NULL`. | La pantalla de DataNorm no tiene dónde elegir la dirección de la planta: FAS la deriva sin ambigüedad. |
| `Recepcion` | **`[DECISIÓN D1]`** + `fechaRecepcion DateTime @db.Date` (default hoy; backfill = `creadoEn`) | Hoy la Recepción no tiene fecha propia y el caso de uso la pide ("con fecha de hoy"). |
| `ItemMenu` (seed) | + `CONFIG_CARGA_ASISTIDA` | Panel de aprendizaje. |
| Integraciones (datos) | + registros `EXTRACCION` y `ASISTENTE` con sus parámetros (§9.1) | Configuración de los servicios por empresa, con valores sensibles cifrados (`Docs/integraciones.md` R3). |
| API externa — catálogo de maestros (`externo.catalogo.ts`, `Docs/api-externa.md` §4.1) | + `productores` y `packings` (§9.7) | DataNorm los lee como fuente de maestros para `productor` y `PACKING`. |
| OAuth (Etapa 2) | Tablas del proveedor OAuth (§9.3): clientes, códigos de autorización, refresh tokens | Login del Asistente con cuentas de FAS. |

### 4.3 Propuesta (solo Asistente, Etapa 2)

En la web no hay propuesta en FAS: la revisión es de DataNorm y FAS recibe lo confirmado con la forma de `datosRevisadosSchema` de `@agtechlive/data-norm` (`{ cabecera: Record<campo, valor>, filas: { origen, valores }[] }`).

```ts
type CeldaFas = {
  valor: string | number | boolean | null   // código/texto que viaja al Excel del Template de sistema
  valorId?: number | null                    // id resuelto por FAS (nunca por un servicio)
  textoOriginal?: string                     // lo que leyó el Servicio de Extracción (necesario para el feedback)
  confianza: 'ALTA' | 'MEDIA' | 'BAJA'
  fuente: 'ARCHIVO' | 'TEXTO' | 'ALIAS' | 'IA' | 'DEFECTO' | 'OC' | 'USUARIO'
  nota?: string
}
type PropuestaFas = {
  cabecera: { origen, productor, ordenCompra, planta, direccionPlanta, fechaRecepcion, instructivos? } // cada uno CeldaFas
  filas: Record<CampoRecepcion, CeldaFas>[]  // CampoRecepcion importado de templates-carga.types.ts (no se redefine)
  version: number                            // concurrencia optimista
}
```

## 5. Flujos

### 5.1 Resolución y validación en seco (común a web y Asistente)

Lógica única (`resolver.ts` + `validar-en-seco.ts`) que usan el **webhook de validación** (§5.2, paso 5.3), la **carga de las líneas** (§5.4) y el **pipeline del Asistente** (§5.1.b).

1. **Resolución a IDs** (determinista, en FAS — R3):
   - **Referencia y cabecera** (**`[DECISIÓN D13]`**): web → todo sale de la **Recepción** ya creada (OC o Instructivos, planta, dirección y fecha); DataNorm solo entrega filas. De la OC o los Instructivos salen los **productores esperados** (`productoresEsperadosRecepcion`).
   - Cada valor `CODIGO` que llega de DataNorm se busca con las funciones `find*ByTexto` de `recepciones.repository.ts` (aceptan código o descripción; packing también por CSP). Sin match → **error en esa celda**.
   - **Predio de la fila (`PRODUCTOR`)** (**`[DECISIÓN D12]`**): el archivo identifica siempre el **predio** (CSG), nunca la entidad. FAS lo resuelve con `findProductorYPredioByTexto(csg, productoresEsperados)` a **entidad productora + predio**: la línea guarda ambos (la entidad es a quien se paga).
     - El CSG es de un solo productor esperado → ese.
     - El CSG está en predios de varios productores, pero **solo uno es esperado** → ese (los demás no participan).
     - El CSG está en predios de **dos o más productores esperados** (solo posible en PROCESO con Instructivos de distintos productores) → error en la celda: "CSG compartido entre A y B". Es el comportamiento actual del motor.
     - Si el texto solo calza con una entidad y no con un predio (`predio = null`) → error en la celda: "el archivo debe identificar el predio (CSG)".
   - **Cabecera (Asistente):**
     - `ordenCompra` informada → debe ser una OC de la empresa y temporada, del `productor`, en estado que admita Recepción y compatible con especie y variedad de las filas.
     - `ordenCompra` vacía → OC candidatas del productor con ese mismo criterio: 1 → se usa; 0 o varias → `ELEGIR_OPCION`.
   - **Cabecera (Asistente)** — en la web ya está en la Recepción:
     - `planta` → su dirección `esPorDefecto`, que siempre existe (**`[DECISIÓN D11]`**, `Docs/entidades.md` R4). Si aun así falta (dato inconsistente), error en `planta` ("la planta no tiene dirección por defecto"); nunca se elige una dirección al azar.
     - `fechaRecepcion` vacía → hoy (zona `America/Santiago`).
2. **Validación en seco:** se genera el Excel con el Template de sistema y se llama a `validarCargaExcel(...)` (§9.2). Antes, toda fila sin N° de Pallet se informa como error de esa fila (el motor corta la lectura en la primera fila sin pallet). Sus errores de Etapa 1–3 se traducen a `{ fila?, campo?, mensaje }` con la fila (índice en `filas`) y la clave del campo cuando el motor las informa; si no, mensaje general. Las advertencias de cantidad se devuelven como **advertencias**.
3. **Salida:** `{ errores, advertencias, cabeceraResuelta, filasResueltas }`. La web solo usa `errores`/`advertencias` (webhook) o la resolución completa (creación); el Asistente los convierte en faltantes (§5.1.b).

#### 5.1.b Extracción directa (solo Asistente, Etapa 2)

> **Implementado (2.4b, 2026-12-16) con un cambio respecto de los pasos 1–2:** no hay webhook de extracción ni job de respaldo. `proponer` guarda el archivo (`SesionCargaArchivo`) y responde `202 PROCESANDO`; un primer intento en segundo plano y luego cada `GET …/estado` (que el Asistente consulta cada 2 s, y su worker retoma, servicio-asistente.md §9.3) crean la extracción si falta (`claveIdempotencia` = código de la sesión) y la consultan; al completar se aplica §5.1. Tope de 10 min desde la creación. La extracción usa el tipo de documento inline `fas-recepcion-asistente` (campos de fila del perfil + cabecera `productor`, `ordenCompra`, `planta`, `fechaRecepcion`) con listas de maestros completos + productores, plantas y OC recepcionables de la temporada. Lo que dijo el usuario (parámetros) manda sobre lo leído.

El Asistente no usa la pantalla de DataNorm: FAS llama directamente a la extracción y conduce la conversación con faltantes.

1. FAS crea la `SesionCarga` (`PROCESANDO`), guarda el archivo y llama a `POST /v1/extracciones` con `espacio = fas-empresa-{empresaId}`, el tipo de documento del perfil (§9.6, inline), `valoresValidos` solo para los campos sin `maestro` o acotados por la OC (el resto los lee DataNorm de la fuente de maestros), `contexto = { ambito, texto, usuarioRef }` y `claveIdempotencia = <codigo de la sesión>`.
2. El resultado llega por webhook firmado (`POST /api/carga-asistida/webhooks/extraccion`), con consulta de respaldo desde un job BullMQ (`GET /v1/extracciones/:id` cada 5 s hasta 2 min).
3. Se aplica §5.1 sobre el resultado. Campos que la OC fija con un solo valor → `fuente = OC`.
4. Los errores y advertencias se convierten en faltantes, en este orden: OC → planta/dirección → columnas faltantes completas (`COMPLETAR_COLUMNA`) → celdas con confianza `MEDIA`/`BAJA` en campos críticos (`CONFIRMAR_VALOR`) → advertencias (`ACEPTAR_ADVERTENCIAS`). Con faltantes → `FALTAN_DATOS`; sin faltantes → `PROPUESTA`.

#### 5.1.c Lo leído y no reconocido (2026-12-09)

Como las listas van acotadas a la referencia (§5.2), un valor que existe en el maestro pero no en la OC o los Instructivos le llega a DataNorm igual que uno inexistente: la celda queda vacía con lo leído en `textoOriginal`, y el webhook de validación solo recibe el valor vacío. Para que el usuario sepa **por qué**, el webhook de validación (no la carga, §5.4) hace antes de §5.1.2:

1. **Lecturas:** con `obtenerSesionRevision` toma el `extraccionId` y con `obtenerExtraccion` las celdas `CODIGO` sin valor y con `textoOriginal` (`lecturasDeResultado`). Se guardan en memoria por sesión de revisión (3 h; la extracción no cambia durante la revisión). Es una ayuda: si DataNorm no responde en 4 s, la validación sigue sin ella (el webhook tiene 10 s).
2. **Clasificación** (`clasificar-no-reconocidos.ts`), por cada celda que **sigue vacía** en la fila revisada (`filas[i].origen` → fila de la extracción; las filas agregadas por el usuario no se clasifican). Lo leído se busca en los **maestros completos** con las mismas `find*ByTexto` del motor (variedad, categoría y calibre dentro de la especie de la fila):

| Resultado | Mensaje (prefijo estable) |
|---|---|
| Existe en el maestro pero la referencia no lo permite | `No coincide con la OC OC-2026-0012: …` / `No coincide con los Instructivos 15, 16: …`, con los valores permitidos |
| No existe en el maestro | `No existe en el maestro: …` |
| Existe y está permitido (p. ej. por un código equivalente que DataNorm no conoce) | `Revisar: … corresponde a «X» (código): elíjalo en la celda.` |
| Predio de otro productor / CSG compartido | `No coincide con …: «CSG» es de <productor>, que no es productor de …` |

3. Campos **obligatorios** → errores; **opcionales** (notas, etiqueta) → advertencias ("si la deja vacía, se carga sin este dato"). Un error clasificado **reemplaza** el error del motor sobre la misma celda (que solo diría "falta"); nunca se descarta un error del motor por una advertencia.
4. Los errores del motor también llevan prefijo: los estructurales contra la OC (Etapa 3c) `No coincide con la OC: …`; los de maestros inexistentes (3a) `No existe en el maestro: …`.

5. **Tipo del mensaje** (0.7.0): `validarEnSeco` agrega a cada mensaje el `tipo` deducido de su prefijo (`tipoMensaje`): `No existe en el maestro` → `NO_EXISTE`; `No coincide con` → `NO_COINCIDE_REFERENCIA`; `Revisar` → `REVISAR`. Un mensaje sin prefijo conocido (p. ej. "Falta el N° de Pallet") va sin `tipo` (genérico). DataNorm usa el tipo para el color, la leyenda y el texto bajo la celda. Las advertencias aceptadas se siguen comparando solo por `mensaje`.

Celdas con `fuente: 'DETERMINADO'` (0.7.0): DataNorm completa una celda `CODIGO` sin dato cuando la lista de su ámbito tiene una sola opción (`confianza: 'ALTA'`). FAS no distingue por fuente: el valor se valida y se carga como cualquier otro.

Los colores distintos por tipo de mensaje, y que el usuario vea el porqué al abrir la grilla y no solo al validar, son de DataNorm: ver `requerimientos-datanorm.md`.

### 5.2 Etapa 1 — Pantalla web de Recepción

**Pasos 1 a 4: cabecera, en FAS (común a carga manual y asistida).** Es el formulario de Nueva Recepción de hoy, con la mejora de planta del paso 4:

1. **Nueva Recepción.**
2. **Modo:** COMPRA o PROCESO.
3. **Referencia** (**`[DECISIÓN D13]`**): COMPRA → **una OC**; PROCESO → **uno o más Instructivos**. Obligatoria, como hoy.
4. **Planta y dirección** (**`[DECISIÓN D14]`**):
   - **Planta sugerida:** si el productor de la referencia **también es planta** (la misma Entidad tiene el tipo `PLANTA`), se preselecciona.
   - **Lista acotada:** primero las plantas asociadas a los productores de la referencia (`ProductorPlanta`, §4.2). La opción "Ver todas las plantas" muestra el resto, para no bloquear un caso nuevo. Con varios Instructivos de distintos productores, la unión de sus plantas.
   - **Dirección:** se preselecciona siempre la dirección por defecto de la planta, que siempre existe (D11). Se puede cambiar.
   - Al guardar una Recepción con una planta que no estaba asociada al productor, FAS ofrece asociarla ("Agregar a las plantas habituales de X").
   - También se captura `fechaRecepcion` (D1, default hoy).

   Al guardar, la Recepción queda creada en estado `CARGADA`, sin líneas, como hoy.

**Paso 5: carga de las líneas.** La Recepción ofrece dos botones:
- **Carga manual:** el flujo actual (subir el `.xlsx` con un Template de Carga). Sin cambios.
- **Carga asistida:** abre la revisión de DataNorm en una **ventana sobre la Recepción**.
  1. **Sesión** (`POST /api/carga-asistida/sesiones { recepcionId }`): FAS verifica que la Recepción admita carga y crea la `SesionCarga` (`origen = WEB`, `EN_REVISION`, con `recepcionId`); si ya hay una activa del mismo usuario, la retoma (paso 5). Luego llama a `ClienteDataNorm.crearSesionRevision` (`POST /v1/sesiones-revision`) con:
     - `perfil = fas-recepcion` (parámetro de la integración, §9.1);
     - `espacio = fas-empresa-{empresaId}`;
     - `referencia = <codigo de la SesionCarga>`;
     - `contexto = { ambito: { ESPECIE: <código> }, usuarioRef: <usuarioId> }`: el ámbito solo si las líneas de la OC (o el detalle de los Instructivos) tienen **una sola** especie; con varias, solo `usuarioRef`. La clave `ESPECIE` es la misma del ámbito de las listas;
     - `valoresValidos` **solo** para lo que no sale de la fuente de maestros o debe acotarse por la referencia (la lista de la sesión tiene prioridad sobre la fuente):
       - `PRODUCTOR` (predio de la fila): los **predios con CSG de los productores esperados**, uno por CSG distinto, con `codigo = CSG` y `descripcion = nombre CSG`. La grilla solo ofrece predios válidos, y un CSG de otro productor queda sin reconocer;
       - COMPRA: los valores que permite la OC para especie, variedad, calibre, categoría, embalaje y etiqueta (mismo cálculo que `GET /recepciones/formato-base-oc`);
       - PROCESO: los valores que traen **los Instructivos de Embalaje** de la Recepción (especie, variedad, categoría, calibres, embalaje y etiqueta del detalle), igual que la OC (**decisión 2026-12-09**, supersede "maestros completos"). En la grilla solo se puede elegir lo de la referencia, y una lista de un solo valor permite que DataNorm lo determine. Una combinación de valores permitidos que no calza con ninguna línea del Instructivo sigue siendo **advertencia** del motor;
       - **Notas de calidad y condición** (`NOTA_CALIDAD`, `NOTA_CONDICION`) (**decisión 2026-12-11**, supersede "maestros completos"): las que permite la referencia, tomadas de los **pares (calidad, condición) de su documento de respaldo**. En COMPRA son los de las líneas de las Inspecciones de Compra de la OC o los `calidadesPermitidas` de su Instructivo de Embalaje (compras.md §116). En PROCESO, los `calidadesPermitidas` de los Instructivos de la Recepción. Se envían como dos listas sin ámbito, sin repetir y sin notas anuladas ni bloqueadas. Si la referencia no define pares, se envía el maestro completo. Se recalculan también al continuar la revisión (paso 5). DataNorm recibe una lista por campo, así que no valida la combinación calidad + condición.
       - Packings (2026-12-18): los asociados a los productores esperados si **todos** tienen asociados; si alguno no tiene, maestros completos de la empresa. La clasificación de lo no reconocido aplica la regla de `productores.md` (fila `/:entidadId/packings`, "Carga asistida").
       - **Siempre se envían todas las listas** (decisión 2026-12-08): hay una sola Aplicación DataNorm para todas las empresas y su fuente de maestros no sabe de qué empresa es cada espacio. Las listas por especie van con `ambito: { ESPECIE: <código> }`.

     Guarda `sesionRevisionId` y `revisionVenceEn` y responde `{ id, codigo, url, token, venceEn }`. **El `token` no se persiste en FAS** (DataNorm lo entrega una sola vez): viaja solo en esta respuesta al navegador del creador.
  2. **Ventana.** fas-web abre un diálogo (`Dialog` de shadcn) casi a pantalla completa sobre la Recepción, con un encabezado propio de FAS que resume la cabecera (N° de Recepción, OC o Instructivos, productor, planta) y el botón cerrar, y monta en el resto la pantalla con `abrirRevision({ url, token, contenedor, onConfirmado, onCancelado, … })` de `@agtechlive/data-norm/navegador`. El usuario sube el archivo (hasta 5 por sesión), corrige la grilla y confirma **en DataNorm**. FAS no construye grilla ni guarda borrador.
  3. **Validación** (webhook de validación, `POST /api/carga-asistida/webhooks/validacion`): cada vez que el usuario pulsa "Validar" o "Confirmar", DataNorm envía `{ tipo: "VALIDACION_REVISION", id, perfil, espacio, referencia, cabecera, filas }`. FAS:
     - lo lee con `leerSolicitudValidacion` (verifica `X-Firma` con el secreto de la integración de la empresa dueña de la sesión, §7);
     - comprueba que la sesión esté `EN_REVISION`, que `espacio` sea el de su empresa y que `referencia` sea su `codigo`;
     - aplica §5.1 con la cabecera de la Recepción y responde `200 { errores, advertencias }` (hasta 500 mensajes; si hay más, se truncan con un mensaje general "y N más").
     - Debe responder en **menos de 10 s** (si no, DataNorm no deja confirmar: `502 VALIDACION_NO_DISPONIBLE`). Los **errores** bloquean la confirmación; las **advertencias** las acepta el usuario en DataNorm ("Acepto confirmar con advertencias"), igual que hoy en el flujo manual.
  4. **Confirmación.** DataNorm valida una última vez, registra el feedback (el servicio aprende solo) y deja la sesión `CONFIRMADA`. Luego notifica a FAS (webhook de resultado, §5.4). En la ventana, `onConfirmado` muestra "Cargando las líneas…" y consulta `GET /sesiones/:id` (TanStack Query con `refetchInterval` mientras esté `EN_REVISION`/`CONFIRMANDO`) hasta `CARGADA` (cierra la ventana y refresca la Recepción con sus pallets) o `ERROR` (muestra el detalle).
  5. **Guardar, continuar o descartar** (DataNorm 0.8.0, **2026-12-11**, supersede "cancelar y crear otra").
     - **"Guardar y salir"** (botón de la pantalla de DataNorm): `abrirRevision({ onGuardado })` cierra el iframe y la ventana. El borrador queda en DataNorm (7 días sin confirmar) y la `SesionCarga` sigue `EN_REVISION`, que la Recepción muestra como **"Revisión en curso (guardada hasta …)"**. Cerrar la ventana sin guardar tampoco descarta nada.
     - **"Continuar revisión"** (Recepción con una sesión `EN_REVISION`): `POST /sesiones { recepcionId }` llama a `reabrirSesionRevision(sesionRevisionId, { valoresValidos, contexto })` con las listas y el contexto **recalculados** (paso 1: si la OC cambió o se agregó un maestro, DataNorm re-normaliza lo leído sin tocar lo que el usuario ya corrigió) y devuelve el token nuevo; el anterior deja de valer. Es la **misma** revisión: nunca se cancela para abrir otra. Se vacía la caché de lecturas de esa revisión (§5.1.c) y se actualiza `revisionVenceEn`.
     - **Quién:** solo el creador (D7, ratificado 2026-12-11), con `COMPRAS_RECEPCION · TOTAL`.
     - **Errores al reabrir:** `409 SESION_NO_EDITABLE` → FAS consulta el estado real: `CONFIRMADA` → encola la carga y responde `409`; `CONFIRMANDO` → `409` (reintentar en unos segundos); `CANCELADA`/`VENCIDA` → la sesión pasa a `DESCARTADA` y responde `409 REVISION_NO_EDITABLE`, y la ventana ofrece **"Cargar el archivo de nuevo"** (abre una sesión nueva). `502 FUENTE_MAESTROS_NO_DISPONIBLE` o sin red → `502` "intente más tarde": la sesión sigue `EN_REVISION` con su borrador.
     - `onCancelado` o "Descartar" → `POST /sesiones/:id/descartar` (llama a `cancelarSesionRevision`) → `DESCARTADA`. La Recepción queda sin líneas y admite cualquiera de las dos cargas.

### 5.3 Etapa 2 — Acciones para el Asistente

> **Implementado 2.4a (2026-12-16):** `src/plugins/asistente-auth.ts` (`requireAsistente`), `src/modules/asistente/` (manifiesto, contrato con los schemas de `@agtechlive/contrato-asistente` (0.2.0) a la entrada y a la salida, acción `acciones/corregir-pallet.ts`), migración `20261216130000_sesion_carga_asistente`, test `tests/integration/asistente.integration.test.ts`.
>
> - **Autenticación:** token de FAS (firma, `iss`, `exp`, `aud` = client_id vigente, `espacio` = `fas-empresa-{empresaId}`) → firma HMAC con el secreto del cliente (`ClienteOAuth.secretoFirmaCifrado`; sin secreto → `401 FIRMA_NO_CONFIGURADA`), sobre `req.url` tal como llega (incluye `/api`) → contexto igual a `requireAuth` (usuario recargado en cada llamada: eliminado, baneado o sin la empresa → `401 USUARIO_NO_HABILITADO`; auditoría como `email (Asistente)`; temporada = predeterminada de la empresa). Multipart: hasta 5 archivos de 20 MB, firma verificada sobre el hash canónico al leerlo (`leerMultipartFirmado`). Errores `401` con los motivos del paquete (`FIRMA_INVALIDA`, `FUERA_DE_TIEMPO`, `TOKEN_INVALIDO`…).
> - **Permisos:** el manifiesto solo lista las acciones cuyo permiso tiene el perfil; invocar una sin permiso → `403`; acción desconocida → `404`.
> - **`stock.corregir_pallet`:** parámetros `numeroPallet`, `campo` (`calibre`, `cajas`, `variedad`, `categoria`, `etiqueta`, `articulo`, `notaCalidad`, `notaCondicion`, `completo`), `valorNuevo`. Faltantes en orden: `numeroPallet` (TEXTO_LIBRE; sin coincidencia exacta y con ≥ 2 dígitos → busca por **los últimos dígitos** entre los pallets sin Embarque de la temporada: 1 → ese, 2 a 10 → `pallet` ELEGIR_OPCION, más → se repite pidiendo más dígitos; no encontrado → se repite con mensaje) → `pallet` (ELEGIR_OPCION si hay varios con ese N°) → `campo` → `linea` (si el dato es por línea y hay varias) → `valorNuevo` (ELEGIR_OPCION con los valores válidos de la especie/embalaje si son ≤ 100; cajas como NUMERO; sin coincidencia → CONFIRMAR_VALOR con alternativas; igual al actual → se vuelve a preguntar). Respuesta inválida → `ERROR` recuperable con el mismo faltante; clave distinta de la esperada → `409 CLAVE_INESPERADA`. `ejecutar` relee el pallet y cambia **solo** ese dato sobre el estado actual; si el dato cambió desde la propuesta → `ERROR PALLET_MODIFICADO` sin aplicar; rechazos de `editarLote` → `ERROR CORRECCION_RECHAZADA` con su mensaje. Solo el creador ve su propuesta (otro usuario → `404`). El manifiesto explica cada clave de `campo` con su nombre y sinónimos ("calidad B" = `notaCalidad`) y las preguntas concuerdan en género (2026-12-16, tras la primera prueba real). Errores 500 en `/api/asistente`, `/api/oauth` y `/api/externo`: solo `code`, `message` y `reqId`, sin el bloque `debug` que conserva fas-web.
> - **Idempotencia (R6):** `proponer` por (usuario, tipo, `claveIdempotencia`) con índice único parcial; `responder` guarda cada resultado por su clave (`respuestasPorClave`); `ejecutar` con la misma clave devuelve el mismo resultado y con otra → `409 YA_EJECUTADA`. Concurrencia optimista por `actualizadoEn` (`409` → el Asistente reintenta).
> - **Nota para 2.4b:** con advertencias no aceptadas, `ejecutar` responde `200 FALTAN_DATOS` + `ACEPTAR_ADVERTENCIAS` (contrato del Asistente), no `409` como decía §5.4.
>
> **Implementado 2.4b (2026-12-16):** `acciones/recepcion-cargar.ts`, migración `20261216140000_sesion_carga_archivos` (`SesionCargaArchivo` + `feedbackEnviadoEn`), test `tests/integration/asistente-recepcion.integration.test.ts` (DataNorm falso).
> - **Columnas no encontradas (DataNorm 1.R11, `@agtechlive/data-norm` 0.12.0):** si la extracción termina con `columnas.pendientes` (campos de fila sin columna en el documento), se preguntan **antes** que la cabecera y las filas, uno por mensaje: `ELEGIR_OPCION` con clave `columna.<CAMPO>`, primera opción `__no_viene__` ("No viene en el archivo") y una por columna de `GET /v1/extracciones/:id/columnas` (cabecera, con `detalle` = ejemplos). La respuesta va a `emparejarColumnas` y se sigue con la extracción releída. 422 → se repite la pregunta; 409 (ya hubo feedback) → se sigue sin esa columna; columnas no disponibles → se sigue sin preguntar (el dato faltante se pide pallet por pallet). Lo elegido se aprende con el feedback de `ejecutar`. Requiere DataNorm ≥ 0.12 en el servidor; con uno anterior no hay `columnas` y el flujo es el de antes.
> - **Descripciones (contrato 0.2.0):** `COMPLETAR_COLUMNA` envía `opciones` (`CÓDIGO · Descripción`) junto a `opcionesValidas` con los mismos códigos, sin repetidos; el `contexto` de cada fila muestra el valor leído y la variedad con su descripción.
>
> - **Manifiesto:** solo con `COMPRAS_RECEPCION · TOTAL` **y** la integración `EXTRACCION` activa en la empresa.
> - **Cabecera (§5.1):** OC por número si se nombra (fija el productor) → productor por código, nombre, razón social o RUT (varios → `ELEGIR_OPCION`; ninguno → el dueño único de los CSG de las filas; si no, `TEXTO_LIBRE`) → OC candidatas del productor (emitidas, por cajas, sin Recepción, de la temporada; primero las compatibles con especie/variedad del documento): 1 → se usa, varias → `ELEGIR_OPCION`, 0 → `ERROR SIN_OC` → planta (la dicha; si no, la sugerida o la única habitual, D14; varias → `ELEGIR_OPCION`; sin dirección por defecto → se vuelve a preguntar) → fecha (la dicha o leída; si no, hoy en Chile).
> - **Filas:** validación en seco con el motor (`validarEnSeco` sobre una Recepción en memoria: nada se escribe antes de `ejecutar`, R1). Orden de faltantes: errores por celda, **una columna a la vez** en el orden del perfil (1 pallet → `CONFIRMAR_VALOR` clave `CAMPO.n` con alternativas; varios → `COMPLETAR_COLUMNA` con lo leído y el motivo en `contexto` y los códigos válidos de la OC en `opcionesValidas`; las respuestas se normalizan a código contra esas listas) → errores sin celda → `ERROR` con el detalle → CAJAS/N° de Pallet con confianza distinta de ALTA (R4, mismo agrupamiento) → advertencias del motor (`ACEPTAR_ADVERTENCIAS`; "no" repite la pregunta) → `LISTO_PARA_CONFIRMAR` (OC, productor, planta, fecha, pallets, total de cajas, tabla de pallets y advertencias).
> - **`ejecutar`:** revalida todo; crea la Recepción (`creadoPor` = usuario del token), adjunta el archivo original y carga las líneas con `cargarExcelAsistido` (Excel del Template de sistema, `Carga_asistida_{codigo}.xlsx`). Rechazo del motor → `ERROR RECEPCION_RECHAZADA` (la Recepción queda `RECHAZADA` con la evidencia, como en la carga manual). Éxito → `CARGADA` con `recepcionId` y enlace a la Recepción. Después, en segundo plano, `POST /v1/extracciones/:id/feedback` con los códigos finales (3 intentos; nunca revierte la Recepción; `feedbackEnviadoEn`).

Rutas bajo `/api/asistente` (contrato `viain-ia/Docs/servicio-asistente.md` §4.2), protegidas por el plugin `asistente-auth` (§9.3):

- **`GET /api/asistente/manifiesto`** → acciones permitidas al usuario del token:
  - `recepcion.cargar` — "Cargar una recepción de fruta desde una foto, PDF o Excel". Parámetros: `productor`, `planta`, `fecha`, `ordenCompra` (todos texto, opcionales). `aceptaAdjuntos: true`, `adjuntosObligatorios: true`, `asincronica: true`.
  - `stock.corregir_pallet` — "Corregir un dato de un pallet". Parámetros: `numeroPallet`, `campo` (enum: calibre, cajas, variedad, categoria, etiqueta, articulo, notaCalidad, notaCondicion, completo), `valorNuevo`.
- **`recepcion.cargar`:**
  - `proponer` → crea la `SesionCarga` (`origen = ASISTENTE`) y aplica el pipeline §5.1, usando los parámetros como `contexto.texto` y como sugerencias de cabecera. Responde `202 PROCESANDO`, y `estado` devuelve la `RespuestaAccion` con el primer faltante.
  - `responder` → aplica la `Respuesta` sobre la propuesta (`COLUMNA` → celdas con `fuente = USUARIO`; `OPCION` → cabecera; `VALOR` → celda; `ACEPTAR` → advertencias) → nueva resolución y validación en seco → siguiente faltante o `LISTO_PARA_CONFIRMAR` con el resumen (OC, productor, planta, fecha, tabla de pallets, total de cajas).
  - `ejecutar` → §5.4.
  - `descartar` → `DESCARTADA`.
  - **Solo modo COMPRA** en el Asistente (**`[DECISIÓN D9]`**). Sin OC candidata → faltante `ELEGIR_OPCION` con las OC abiertas del productor, o error "no hay OC abierta".
- **`stock.corregir_pallet`** (sesión `tipo = CORRECCION_STOCK`):
  - `proponer` → busca el pallet por `numeroPallet` en la empresa y temporada (varios → `ELEGIR_OPCION`). Si el cambio es por línea y el pallet tiene varias `PalletLinea` → `ELEGIR_OPCION` de la línea. El valor nuevo se resuelve con `find*ByTexto` (sin match → `CONFIRMAR_VALOR` con alternativas). Se arma el `LoteEditarInput` completo desde `stock.service.obtenerLote`, cambiando **solo** ese campo → `LISTO_PARA_CONFIRMAR` con el antes/después.
  - Si `embarqueId != null` → `ERROR` con el mismo mensaje que hoy devuelve `editarLote`.
  - `ejecutar` → `stock.service.editarLote(...)`, con todas sus validaciones.
  - La eliminación de pallets **no** se ofrece (**`[DECISIÓN D6]`**).

### 5.4 Carga de las líneas en la Recepción (web) y creación (Asistente)

**Disparo:**
- **Web:** webhook de resultado `POST /api/carga-asistida/webhooks/resultado` con `{ tipo: "SESION_REVISION", id, estado }`, leído con `leerNotificacionSesionRevision` (firma `X-Firma`). Responde `200` de inmediato y encola el job `cargar-lineas` (cola `carga-asistida`, `jobId = sesion-<id>`, sin `:`; se elimina al terminar para poder reencolar). Mientras haya un job de la sesión esperando o en curso, otro `add` se ignora: una sesión nunca se procesa en paralelo.
  - `CANCELADA` → `DESCARTADA` (si no estaba ya).
  - `CONFIRMADA` → el job hace `GET /v1/sesiones-revision/:id` (`obtenerSesionRevision`), guarda `datosConfirmados`, `advertenciasAceptadas` y `extraccionId`, y sigue abajo (`metodoExtraccion` se descartó: la sesión de revisión no lo informa).
  - **Respaldo:** cada 2 minutos se **encolan** (mismo `jobId`) las sesiones web `EN_REVISION`/`CONFIRMANDO`: si DataNorm dice `CONFIRMADA`, se carga; `CANCELADA`/`VENCIDA` o pasado el `venceEn` **de la revisión** (7 días; no el del token) → `DESCARTADA`, y si sigue abierta se sincroniza `revisionVenceEn`; una `CONFIRMANDO` cuya Recepción ya quedó `VALIDADA` → `CARGADA`. Un fallo de red con la sesión aún en revisión no la marca `ERROR` (el respaldo reintenta); una que ya estaba cargando pasa a `ERROR` al agotar los 3 intentos.
- **Asistente:** acción `ejecutar` sobre una sesión `PROPUESTA` (§5.3). Ahí la Recepción **se crea** con la cabecera de la propuesta (`fechaRecepcion`, `creadoPor = SesionCarga.usuarioId`, D7) y luego se cargan las líneas igual que en la web.

**Carga** (`CONFIRMANDO`; una transacción, por el mismo camino que la carga manual):
1. Se resuelve lo confirmado con §5.1 (la resolución se repite: los maestros pueden haber cambiado desde la validación). La Recepción debe seguir admitiendo carga (estado `CARGADA` y sin pallets); si no → `ERROR`.
2. Se sube como `RecepcionAdjunto` el **Excel generado** con el Template de sistema, `Carga_asistida_{codigo}.xlsx` (en el Asistente, también el archivo original); es **único por sesión**: un reintento reutiliza el adjunto vigente con ese nombre en vez de crear otro. Luego se procesa con `procesarCargaExcel(recepcion, excel, { aceptarAdvertencias, userId: SesionCarga.usuarioId })`, igual que la carga manual:
   - **web:** `aceptarAdvertencias = true` solo si las advertencias actuales están contenidas en `advertenciasAceptadas` de la sesión de revisión; si aparece una advertencia nueva → `ERROR` (el usuario no la aceptó);
   - **Asistente:** con advertencias no aceptadas → `200 FALTAN_DATOS` con el faltante `ACEPTAR_ADVERTENCIAS` (contrato del Asistente; supersede el `409` anterior, 2026-12-16);
   - rechazo del motor (cambio entre la validación y la carga) → `ERROR` con el detalle en `resultado`; la Recepción queda como estaba, sin líneas;
   - éxito → la sesión queda `CARGADA`.
   - Como en la carga manual, un rechazo del motor deja la Recepción `RECHAZADA` (editable y recargable) con el Excel generado como evidencia.

**Idempotencia (R6):** el `jobId`, el estado de la sesión y la regla "la Recepción admite carga solo sin pallets" impiden cargar dos veces. Un webhook repetido o el job de respaldo sobre una sesión `CARGADA` no hacen nada.

**Feedback:**
- **Web:** **FAS no envía feedback.** DataNorm lo registra al confirmar, con lo revisado. Si la carga termina en `ERROR`, el aprendizaje ya quedó: corresponde a lo que el usuario confirmó como lectura correcta del documento.
- **Asistente:** después del commit, un job envía `POST /v1/extracciones/:id/feedback` con los valores finales en códigos y el mapeo final. Si falla, reintenta; un fallo **nunca** revierte la Recepción.

**Después de un `ERROR` (web):** la sesión de revisión ya está `CONFIRMADA` (terminal en DataNorm).
- "Reintentar" (`POST /sesiones/:id/reintentar`) repite la carga con los mismos `datosConfirmados` (sirve si el error fue transitorio o si se corrigió el dato en FAS).
- Una nueva "Carga asistida" sobre la misma Recepción abre otra `SesionCarga`: el usuario vuelve a subir el archivo (DataNorm ya lo reconoce con lo aprendido). También puede usar "Carga manual".

### 5.5 Recuperación
Si el proceso cae en `CONFIRMANDO`, el respaldo la retoma: si la Recepción ya quedó `VALIDADA` (con pallets; mientras hay una sesión activa la carga manual está bloqueada, así que son de esa sesión) → `CARGADA`; si no → web: se re-encola `cargar-lineas`; Asistente: `PROPUESTA`.

### 5.6 Panel de aprendizaje (`/dashboard/configuracion/carga-asistida`)
FAS consume `GET/PATCH /v1/aprendizaje/*` y `GET /v1/uso` del servicio, con el espacio de la empresa activa: formatos aprendidos (desactivar), alias (desactivar) e indicadores (% sin IA, % de celdas corregidas, costo del mes contra el tope). FAS no guarda copia de estos datos.

## 6. Reglas

- **R1 — Sin escritura sin confirmación** (web: la cabecera se guarda en FAS como hoy; las líneas, solo con "Confirmar" en la pantalla de DataNorm, notificado por el webhook de resultado; Asistente: `ejecutar`).
- **R2 — Motor de Recepción y `editarLote` son la barrera:** la integración no repite sus validaciones; las invoca.
- **R3 — Los servicios nunca deciden IDs:** todo código o texto que llega de un servicio pasa por la resolución de FAS.
- **R4 — Campos críticos:** `CAJAS` y `NUMERO_PALLET` se declaran `critico` en el perfil (§9.6). En la web los marca DataNorm (nunca salen `ALTA` si los leyó la IA); en el Asistente, con confianza distinta de `ALTA` siempre generan `CONFIRMAR_VALOR`.
- **R5 — Temporada:** web → `X-Temporada-Id`, como hoy. Asistente → la temporada predeterminada de la empresa del token (el Asistente no la envía). Con OC, manda la de la OC (regla actual).
  - *Ampliación 2026-12-24 (para pruebas):* si el usuario tiene `Usuario.asistenteTemporadaId` ("Temporada para el Asistente", Configuración › Usuarios › editar) y esa temporada existe vigente en la empresa del token, el Asistente usa esa; si no (nula, eliminada o de otra empresa), la predeterminada. Se resuelve en `requireAsistente` (`plugins/asistente-auth.ts`), así que productores, OC y pallets que ofrecen las acciones salen de esa temporada. La auditoría la registra en el email del evento (`… (Asistente · temporada <código>[ del usuario])`) y la Sesión de Carga guarda su `temporadaId`. El contrato del Asistente no cambia. Migración `20261224130000_usuario_asistente_temporada`.
- **R6 — Idempotencia:** `proponer` y `ejecutar` con la misma `claveIdempotencia` devuelven el resultado existente. Un webhook de resultado repetido, el job de respaldo o "Reintentar" sobre una sesión `CARGADA` no vuelven a cargar (la Recepción ya tiene pallets).
- **R7 — Degradación:** si DataNorm no responde al crear la sesión, la pantalla de Recepción muestra el error y deja el flujo manual intacto. Los errores de lectura (archivo ilegible, sin cupo de IA, `FUENTE_MAESTROS_NO_DISPONIBLE`) los muestra la pantalla de DataNorm, que permite subir otro archivo. El Asistente recibe un `ERROR` con un mensaje claro.
- **R8 — Multi-empresa:** el espacio, la configuración de integración y la Aplicación de DataNorm son por empresa (la fuente de maestros es un `ClienteApi` de esa empresa, §9.1). Ninguna llamada usa el espacio de otra empresa, y un webhook cuyo `espacio` no coincide con la empresa de la sesión se rechaza.
- **R9 — Valores válidos desde FAS:** DataNorm valida contra los maestros vigentes de FAS (fuente de maestros) o contra las listas que FAS envía en la sesión. Aun así, FAS resuelve y valida todo de nuevo al validar y al crear (R2, R3).

## 7. Validaciones

| Momento | Validación | Respuesta |
|---|---|---|
| Crear sesión (web) | Integración `EXTRACCION` configurada y activa en la empresa; `recepcionId` de la empresa, en estado `CARGADA` y sin pallets; a lo sumo una sesión activa (`EN_REVISION`/`CONFIRMANDO`) por Recepción (si existe y es del mismo usuario, se retoma); los productores esperados tienen al menos un predio con CSG; `COMPRAS_RECEPCION TOTAL` | `404` / `409` / `422` / `403` |
| Crear sesión (DataNorm) | Error de DataNorm al crear (`ErrorDataNorm`: perfil inactivo, listas incoherentes, sin red) | `502` con el `code` de DataNorm; la `SesionCarga` queda `ERROR` |
| Webhook de validación | Cuerpo con `leerSolicitudValidacion`; sesión ubicada por `referencia` (= `codigo`) y `id` (= `sesionRevisionId`); firma `X-Firma` válida con el secreto de **su** empresa; `espacio` = `fas-empresa-{empresaId}` de la sesión; sesión `EN_REVISION` | `404` (sin sesión) / `401` (firma) / `409` (otro estado: DataNorm no deja confirmar) |
| Webhook de validación (contenido) | Campos y niveles del perfil (Zod); el resto lo decide §5.1 | `200 { errores, advertencias }` en < 10 s |
| Webhook de resultado | Cuerpo con `leerNotificacionSesionRevision`; sesión por `sesionRevisionId`; firma válida con el secreto de su empresa | `404` / `401` |
| Lectura de lo confirmado (`GET /v1/sesiones-revision/:id`) | Estado `CONFIRMADA`; `referencia` = `codigo` de la sesión; datos con `datosRevisadosSchema` | Discrepancia → `ERROR` |
| Descartar / retomar / reintentar | Usuario = creador (D7); estado `EN_REVISION` (descartar, retomar) o `ERROR` con revisión `CONFIRMADA` (reintentar) | `403` / `409` |
| Webhook de extracción (Asistente) | Firma HMAC válida; la extracción corresponde a una sesión de la empresa | `401` / `404` |
| Endpoints `/api/asistente/*` | JWT de FAS válido (firma, `aud`, `exp`); firma `X-Asistente-Firma` válida y con menos de 5 min; permiso de la acción | `401` / `403` |
| Carga de las líneas | Validaciones del motor (R2) o de `editarLote`; la Recepción sigue admitiendo carga | web: `ERROR` con el detalle; Asistente: se propagan tal cual |

La firma de los webhooks se verifica **antes** de usar cualquier dato del cuerpo; solo `referencia`/`id` se leen antes, para ubicar la empresa y su secreto. Los logs nunca incluyen el token de la sesión ni los datos revisados.

## 8. Estados de `SesionCarga`

**Web (origen `WEB`):**

```
EN_REVISION ──(webhook de validación: N veces, sin cambio de estado)
     │
     ├──(DataNorm CONFIRMADA)──► CONFIRMANDO ──► CARGADA
     │                                └──► ERROR ──(reintentar)──► CONFIRMANDO
     ├──(DataNorm CANCELADA / descartar / venceEn)──► DESCARTADA
     └──(Guardar y salir / Continuar revisión: reabre la misma revisión, token nuevo)──► EN_REVISION
     (reabrir una revisión CANCELADA/VENCIDA ──► DESCARTADA, 409 REVISION_NO_EDITABLE)
(error al crear la sesión de revisión) ──► ERROR
```

**Asistente (origen `ASISTENTE`, Etapa 2):**

```
PROCESANDO ──► FALTAN_DATOS ◄──► (respuestas)
     │               │
     │               └──► PROPUESTA ──► CONFIRMANDO ──► CARGADA
     │                       │                 └──► ERROR ──(reintentar)──► PROPUESTA
     │                       └──► DESCARTADA
     └──► ERROR (archivo ilegible / servicio caído / sin cupo de IA)
```

## 9. Integraciones técnicas

### 9.1 Configuración (Configuración → Integraciones, por empresa)
- `EXTRACCION` (interruptor: sin integración activa con URL, `API_KEY` y `SECRETO_WEBHOOK`, el botón "Carga asistida" no aparece y la API responde `422`):
  - `Integracion.url` = URL base de DataNorm (QA: `https://datanorm-qa.agtech.live`);
  - parámetros `API_KEY` (sensible), `SECRETO_WEBHOOK` (sensible) y `PERFIL` (opcional, default `fas-recepcion`).
  - **Una sola Aplicación "fas" en DataNorm para todas las empresas** (decisión 2026-12-08): los valores son los mismos en cada empresa que se habilite; la separación es el espacio `fas-empresa-{empresaId}`, que DataNorm crea en el primer uso. La instala AGTech desde `/admin` de DataNorm (1.I): perfil (§9.6), dominio `https://appfas.agrosanexp.com`, webhooks `https://apifas.agrosanexp.com/api/carga-asistida/webhooks/validacion` y `…/resultado`, y fuente de maestros `https://apifas.agrosanexp.com/api/externo` con el `ClienteApi` "datanorm" (solo para el asistente de instalación: en producción FAS manda todas las listas).
  - Primeras pruebas reales: empresa de prueba **Agrosan Prueba** (`AGRO-PRUEBA`), creada con `QA/crear_empresa_prueba_datanorm.sql`.
- ~~`ASISTENTE`: `clientId`, `clientSecret`, `redirectUris`, `secretoFirma`, `urlPwa`~~ — **superseded (2026-12-16):** el cliente OAuth se valida antes de conocer la empresa y OpsRelay tiene **una** Aplicación `fas` con un solo secreto de firma, así que `clientId`, el hash del `clientSecret`, `redirectUris` y el `secretoFirma` (cifrado) viven en la tabla **global** `ClienteOAuth` (§9.3), administrada con el CLI `node dist/cli/oauth-cliente.js`. Una integración `ASISTENTE` por empresa queda, si hace falta, solo para `urlPwa`.
- Env nuevas en `fas-api` (validadas al arrancar): `OAUTH_CLAVE_PRIVADA` (Ed25519 PEM PKCS#8, admite `\n` escapados; **opcional y fail-closed**: sin ella `/api/oauth/*` responde 503) y `OAUTH_EMISOR` (`iss`; default `API_BASE_URL`/`BETTER_AUTH_URL`).

### 9.2 Cambio mínimo al motor de Recepción
- Las Etapas 1–3 se extraen a una función común; `procesarCargaExcel` las usa igual que antes (comportamiento sin cambios).
- **`validarCargaExcel(recepcion, excel, templateLectura?)`** (validación en seco): Etapas 1–3 más la comparación con la OC o los Instructivos; lanza los errores como hoy (`ValidationError` con `diferencias`) y **devuelve** las advertencias, sin insertar ni cambiar el estado de la Recepción.
- `procesarCargaExcel` acepta `opciones.templateLectura`: el Template de sistema en memoria, en vez del `TemplateCarga` de la Recepción.

### 9.3 FAS como proveedor de identidad (Etapa 2)

> **Implementado (2.3, 2026-12-16) — D10 = implementación mínima propia** con `jose` (el plugin OIDC de Better Auth 1.6 está *deprecated*, usa ids `String`, rutas fijas `/api/auth/oauth2/*` y no permite el claim `espacio` en el access token). Módulo `fas-api/src/modules/oauth/`, migración `20261216120000_oauth_proveedor`, CLI `src/cli/oauth-cliente.ts`, página `fas-web/src/app/oauth/autorizar/page.tsx`, test `tests/integration/oauth.integration.test.ts`.
>
> - **URL de autorización pública = página de fas-web** `https://<fas-web>/oauth/autorizar` (no `GET /api/oauth/autorizar` de fas-api): la cookie de sesión de Better Auth es del dominio de fas-web (proxy `src/app/api/[...path]`) y el proxy sigue redirecciones. La página valida con `GET /api/oauth/autorizar` (sesión) y emite el código o deniega con `POST /api/oauth/autorizar { decision, empresaId }` → `{ redirectTo }`. Sin sesión, `proxy.ts` manda al login con `?from=` (incluye la query) y el login vuelve solo a rutas propias.
> - **Empresa del token:** con una sola empresa se autoriza sin preguntar (consentimiento implícito, servicio-asistente.md §9.1); con varias, el usuario elige (predeterminada preseleccionada). Para cambiar de empresa se vuelve a ingresar desde la app (OpsRelay guarda un `espacio` por usuario vinculado).
> - **Código:** un solo uso (se consume antes de verificar PKCE), 10 min, coincidencia exacta de `redirect_uri`, PKCE **S256 obligatorio**. **Access token:** JWT EdDSA `typ: at+jwt`, 15 min, `iss`, `sub` (Usuario.id), `aud` (client_id), `espacio`, `empresaId`, `name`, `email`, `jti`; JWKS con `kid` = huella RFC 7638. **Refresh:** 30 días, rota en cada uso; presentar uno ya rotado revoca toda la familia. Canje y renovación revisan de nuevo que el usuario siga vigente (no eliminado ni baneado) y con acceso a la empresa. Errores RFC 6749 §5.2 (`invalid_grant` 400, `invalid_client` 401, `unsupported_grant_type`). Solo se guardan hashes; las dos tablas de tokens no se auditan (ruido).
> - **Revocar:** Configuración → Usuarios → "Revocar acceso a la app de terreno" (`POST /api/config/usuarios/:id/app-terreno/revocar`, `CONFIG_USUARIOS TOTAL`; `GET …/app-terreno` cuenta los vigentes). El access token en curso vence en ≤ 15 min (el plugin `asistente-auth` de la 2.4a recarga el usuario en cada llamada).

- Evaluar primero el **plugin OIDC Provider de Better Auth**. Si no calza con el stack (Fastify + Better Auth en `fas-api`), implementar el mínimo:
  - `GET /api/oauth/autorizar` (exige sesión de FAS; sin sesión → login de fas-web con retorno);
  - `POST /api/oauth/token` (`authorization_code` + PKCE, `refresh_token`);
  - `GET /api/oauth/jwks`.
  - Access token: JWT EdDSA o RS256, 15 min, claims `sub`, `espacio = fas-empresa-{empresaId}`, `empresaId`, `aud`. Refresh: 30 días, revocable.
  - **`[DECISIÓN D10]`**
- **Plugin `asistente-auth`:** verifica el JWT y la firma HMAC, carga el `Usuario` y la empresa, y arma el mismo contexto de request que hoy usan `requireAuth`/`requireLevel`, para **reutilizar el guard de permisos sin cambios**.
- **Configuración → Usuarios:** acción "Revocar acceso a la app de terreno" (revoca los refresh tokens del usuario).

### 9.4 Endpoints nuevos de FAS

| Método y ruta | Nivel | Etapa |
|---|---|---|
| `GET /api/carga-asistida/disponible` (¿integración activa?) · `GET /sesiones?recepcionId=` · `GET /sesiones/:id` (sin token) | `COMPRAS_RECEPCION` · `LECTURA` | 1 |
| `POST /api/carga-asistida/sesiones { recepcionId }` (crea la `SesionCarga` y la sesión de revisión, o continúa la revisión guardada del mismo usuario con `reabrirSesionRevision`; responde `{ sesion, url, token, venceEn }`) | `COMPRAS_RECEPCION` · `TOTAL` | 1 |
| `POST /api/carga-asistida/sesiones/:id/descartar` · `POST /sesiones/:id/reintentar` | `COMPRAS_RECEPCION` · `TOTAL` + creador (D7) | 1 |
| `POST /api/carga-asistida/webhooks/validacion` · `POST /api/carga-asistida/webhooks/resultado` | firma `X-Firma` (secreto de la empresa) | 1 |
| ~~`POST /api/carga-asistida/webhooks/extraccion`~~ — no se usa: la extracción se sigue desde `GET /api/asistente/acciones/recepcion.cargar/estado` (§5.1.b, 2026-12-16) | — | — |
| `GET /api/carga-asistida/aprendizaje/{formatos,alias,uso}` · `PATCH /aprendizaje/{formatos,alias}/:id { activo }` (proxy con el espacio de la empresa; el PATCH verifica antes que el id sea de ese espacio, porque la API key es compartida) | `CONFIG_CARGA_ASISTIDA` (`LECTURA` / `TOTAL`) | 1 |
| `GET`/`PUT`/`POST /api/productores/:entidadId/plantas` (D14, `Docs/productores.md` §6) · `GET /api/compras/recepciones/opciones-planta` (`Docs/compras.md` §4.4) | `PROD_FICHA` / `COMPRAS_RECEPCION` | 1 |
| `GET /api/externo/maestros/productores` · `GET /api/externo/maestros/packings` (nuevos valores del catálogo, §9.7) | `ClienteApi` con `MAESTROS_GET` + mantenedor habilitado | 1 |
| `GET /api/asistente/manifiesto` · `POST /api/asistente/acciones/:accion/{proponer,responder,ejecutar,descartar}` · `GET /api/asistente/acciones/:accion/estado` | `asistente-auth` + permiso de la acción | 2.4a/2.4b ✅ |
| `GET`/`POST /api/oauth/autorizar` (los llama la página `/oauth/autorizar` de fas-web) · `POST /api/oauth/token` · `GET /api/oauth/jwks` · `GET`/`POST /api/config/usuarios/:id/app-terreno[/revocar]` | sesión FAS / público / cliente OAuth / `CONFIG_USUARIOS` | 2.3 ✅ |

Ya no existen (respecto de la versión anterior del spec): `PATCH /sesiones/:id/propuesta`, `POST /sesiones/:id/confirmar` y la descarga de archivos de la sesión (la grilla, la confirmación y el archivo original son de DataNorm).

### 9.5 Estructura implementada
```
fas-api/src/modules/carga-asistida/
├── carga-asistida.{routes,controller,service,repository,schema}.ts
├── cliente-datanorm.ts      (configuración EXTRACCION + fábrica de ClienteDataNorm, reemplazable en tests)
├── perfil-recepcion.ts      (campos del perfil §9.6)
├── valores-validos.ts       (listas de la sesión, §5.2)
├── excel-sistema.ts         (Template de sistema en memoria + Excel generado)
├── validar-en-seco.ts       (§5.1: motor en seco → { fila, campo, mensaje })
├── aprendizaje.service.ts   (proxy del panel §5.6, verificando el espacio de la empresa)
└── carga-asistida.queue.ts  (cola carga-asistida: cargar-lineas + respaldo cada 2 min; worker en server.ts)
fas-api/src/modules/productores/plantas/   (plantas habituales, D14)
fas-api/src/modules/externo/externo.catalogo.ts + maestros-externo.repository.ts   (+ productores, packings)
fas-api/prisma/migrations/20261208120000_carga_asistida/   (D1, D11, D14, SesionCarga, ítem CONFIG_CARGA_ASISTIDA)
fas-web/src/features/carga-asistida/      (servicio, ventana con abrirRevision, panel de aprendizaje)
fas-web/src/features/productores/plantas/ (pestaña "Plantas habituales")
fas-web/src/app/dashboard/configuracion/carga-asistida/page.tsx
```
- fas-web no define CSP hoy; si se agrega, debe permitir `frame-src` al origen de DataNorm.
- Etapa 2: `src/modules/oauth/` + `src/cli/oauth-cliente.ts` ✅ (2.3); `src/modules/asistente/` (`recepcion.cargar`, `stock.corregir_pallet`) + `src/plugins/asistente-auth.ts` ✅ (2.4a/2.4b).

### 9.6 Perfil de revisión `fas-recepcion` (instalado en DataNorm)

Tipo de documento inline del perfil (y de la extracción directa del Asistente). **Solo campos de fila:** la cabecera ya está en la Recepción. FAS lo define en `perfil-recepcion.ts`; AGTech lo carga en DataNorm con el asistente de instalación y un test de FAS verifica que ambos coincidan (paridad, por clave y tipo de campo).

| Nivel | Clave | Tipo | `maestro` | Notas |
|---|---|---|---|---|
| FILA | `NUMERO_PALLET` | TEXTO | — | obligatorio, `critico` |
| FILA | `ESPECIE` | CODIGO | `especies` | |
| FILA | `VARIEDAD` | CODIGO | `variedades` · ámbito `{ ESPECIE: "especieId" }` | |
| FILA | `CATEGORIA` | CODIGO | `categorias` · ámbito `{ ESPECIE: "especieId" }` | |
| FILA | `CALIBRE` | CODIGO | `calibres` · ámbito `{ ESPECIE: "especieId" }` | |
| FILA | `ARTICULO` | CODIGO | `embalajes` · ámbito `{ ESPECIE: "especieId" }` | |
| FILA | `CAJAS` | ENTERO | — | obligatorio, `critico` |
| FILA | `PRODUCTOR` | CODIGO | — | obligatorio; **predio (CSG)**, lista en cada sesión: predios de los productores esperados (§5.2, D12) |
| FILA | `FECHA_EMBALAJE` | FECHA | — | obligatorio |
| FILA | `ETIQUETA` | CODIGO | `etiquetas` | opcional: si el artículo tiene una sola etiqueta, el motor la hereda; con varias, es obligatoria (lo valida el motor) |
| FILA | `PACKING` | CODIGO | `packings` | obligatorio |
| FILA | `NOTA_CALIDAD` · `NOTA_CONDICION` | CODIGO | `notas-calidad` · `notas-condicion` | opcionales |
| FILA | `COMPLETO` | BOOLEANO | — | opcional |

- Las claves de fila son las de `CAMPOS_POR_TIPO.RECEPCION` (no se redefinen); obligatoriedad según `CAMPOS_OPCIONALES_POR_TIPO`.
- La extracción directa del Asistente (Etapa 2) usa estos campos más, en la cabecera, `productor` (CODIGO, maestro `productores`), `ordenCompra` (CODIGO, lista en la solicitud), `planta` (CODIGO, lista en la solicitud) y `fechaRecepcion` (FECHA), porque ahí la cabecera sale de la conversación (§5.3).
- `PRODUCTOR` no declara `maestro`: su lista depende de la referencia y siempre viaja en la sesión. Con `codigo = CSG` y `descripcion = nombre CSG`, DataNorm cubre los dos casos sin cambios en su contrato: el CSG coincide por código; un código que no existe en FAS pero cuyo nombre sí coincide se empata por descripción (exacta → `ALTA`; aproximada → `MEDIA` con candidatos) y, al confirmar, se aprende como alias.
- Dominios: los orígenes de fas-web (producción y, si aplica, demo). Webhooks: `https://<fas-api>/api/carga-asistida/webhooks/validacion` y `/resultado`. Tema: color y logo de la empresa.
- Un cambio de campos en FAS exige actualizar el perfil en DataNorm (las sesiones abiertas conservan su copia).
- **Desglose de una celda en varias filas** (DataNorm 0.9.0, 2026-12-11): una celda como `198(39),216(1),175(4)` (calibre(cajas)) se lee como una fila por parte con `CALIBRE` + `desglose: { cantidad: "CAJAS" }`. Se configura **en el perfil de DataNorm** y no requiere cambios en FAS. Lo confirmado puede traer más filas que el archivo (varias con el mismo `NUMERO_PALLET`). El motor de Recepción ya lo admite: crea un Pallet con una `PalletLinea` por fila (test de integración "desglose"). FAS no usa `POST /v1/extracciones` en la Etapa 1. Si el Asistente (Etapa 2) quiere ese comportamiento, el tipo de documento inline debe declarar el mismo `desglose`.

### 9.7 Maestros externos nuevos (`Docs/api-externa.md` §4.1)

Se agregan al catálogo `MAESTROS_CATALOGO` (grupo `Fruta`):

| `maestro` | Registros | `codigo` / `descripcion` | Campos adicionales | `itemMenu` |
|---|---|---|---|---|
| `productores` | Entidades activas y vigentes con tipo `PRODUCTOR` | `codigo` / `descripcion` | `razonSocial`, `identificador` (RUT), `csgs` (CSG de sus predios vigentes) | `CONFIG_ENTIDADES` |
| `packings` | Entidades activas y vigentes con tipo `PACKING` | `codigo` / `descripcion` | `razonSocial`, `identificador`, `csp` | `CONFIG_ENTIDADES` |

- `productores` lo usa la cabecera del Asistente (§9.6) y queda disponible para otros clientes de la API externa. El predio de la fila de la Recepción **no** sale de este maestro: viaja como lista en cada sesión (D12).
- `packings`: DataNorm compara solo `codigo` y `descripcion`. Un documento que trae el CSP queda sin reconocer la primera vez (el usuario elige el packing) y se aprende como alias; no se pierde información, porque el packing es la entidad final. FAS sigue aceptando el CSP al resolver (`findPackingByTexto`).

## 10. Pendientes y decisiones

| # | Decisión | Default | Antes de |
|---|---|---|---|
| D1 | `Recepcion.fechaRecepcion` | Sí, `@db.Date`, default hoy | 1.4 |
| D6 | Eliminar pallets por el Asistente | No | 2.4 |
| D7 | Solo el creador confirma la sesión | Sí | 1.4 |
| D9 | Asistente con modo PROCESO | No en Etapa 2 | 2.4 |
| D10 | Proveedor OAuth: plugin de Better Auth o implementación mínima | ✅ Resuelta (2026-12-16): implementación mínima propia (§9.3) | 2.3 |
| D11 | Dirección de la planta en la carga asistida | ✅ Resuelta (2026-12-08): el sistema obliga a tener exactamente una dirección por defecto por entidad (§4.2, `Docs/entidades.md` R4) | 1.4 |
| D12 | Identificación del productor en las filas | ✅ Resuelta (2026-12-08): el archivo trae siempre el **predio** (CSG), nunca la entidad; FAS lo resuelve a entidad + predio con los productores esperados. Error solo si el CSG está en dos o más productores esperados (PROCESO) o si no identifica un predio (§5.1) | 1.4 |
| D13 | Flujo web | ✅ Resuelta (2026-12-08): la cabecera (modo, OC o Instructivos, planta, dirección, fecha) se crea primero en FAS, como hoy; después se elige Carga manual o Carga asistida, que abre DataNorm en una ventana sobre la Recepción y solo carga las líneas | 1.4 |
| D14 | Planta sugerida y lista acotada | ✅ Resuelta (2026-12-08): relación **física y editable** `ProductorPlanta` (tabla N:M, soft delete), administrada en la ficha del Productor, con backfill desde las Recepciones; se preselecciona el productor si también es planta; "Ver todas" para no bloquear; dirección por defecto preseleccionada | 1.4 |
| D15 | Listas de la revisión en PROCESO | ✅ Resuelta (2026-12-09): se acotan a lo que traen los Instructivos de Embalaje, igual que la OC en COMPRA (§5.2); la combinación que no calza con una línea sigue siendo advertencia | 1.R |
| D16 | Ajustes de la grilla tras las primeras pruebas (Determinado, tablas dinámicas, colores por tipo de mensaje, resumen de cajas, descripción en vez de código, edición tipo Excel) | ✅ Resuelta (2026-12-09): son de DataNorm — `requerimientos-datanorm.md`. En FAS: listas acotadas (D15) y mensajes clasificados (§5.1.c) | 1.R |

Fuera de alcance: canales Correo y WhatsApp (Etapa 3, no aprobada), calificación de calidad en terreno, Packing List por la misma vía.

### Tests mínimos (Vitest; DataNorm siempre con un cliente falso, nunca la instancia real)

Implementados (Etapa 1):
- `fas-api/tests/carga-asistida.test.ts` (sin BD): paridad del perfil con `CAMPOS_POR_TIPO.RECEPCION` y con `camposSchema` de `@agtechlive/data-norm`; el Excel de sistema se lee con el lector del motor; traducción de mensajes del motor a `{ fila, campo }`; fecha de hoy en Chile.
- `fas-api/tests/integration/carga-asistida.integration.test.ts` (PostgreSQL `fas_test` + Redis):
  - sin integración `EXTRACCION` → no disponible;
  - crear sesión: espacio, perfil, `referencia = codigo`, predios solo del productor de la OC, listas por especie con `ambito`; el token no se persiste;
  - la carga manual espera mientras hay una carga asistida en revisión;
  - webhook de validación: firma inválida → `401`; error por celda (`fila`, `campo`); espacio de otra empresa → `401`;
  - validación en seco: no inserta pallets ni cambia el estado; diferencia de cantidad → advertencia;
  - webhook de resultado `CONFIRMADA` → carga una sola vez (segunda vez `SIN_CAMBIO`), con predio en la línea y el Excel generado como adjunto;
  - advertencia no aceptada en la revisión → `ERROR` sin pallets;
  - descartar → `DESCARTADA` y permite una sesión nueva;
  - D11 (primera dirección por defecto, no se desmarca, al anularla pasa a la más antigua), D14 (plantas habituales idempotentes, sugerida) y maestros externos `productores`/`packings`.
- La suite existente `recepciones.integration.test.ts` sigue verde (motor sin cambios de comportamiento).

Etapa 2 (implementados 2026-12-16): `oauth.integration.test.ts` (autorizar, PKCE, JWKS, rotación y reuso del refresh, revocación), `asistente.integration.test.ts` (asistente-auth, manifiesto filtrado, `stock.corregir_pallet` con faltantes, idempotencia y dato modificado) y `asistente-recepcion.integration.test.ts` (manifiesto con EXTRACCION, caso Mondasol completo con feedback, extracción fallida, sin OC, descartar). Pendiente: corrección rechazada por `embarqueId` (el fixture de Embarque es costoso; el guard es el mismo de `editarLote`).


## 9.6b Perfil `fas-recepcion-despacho` (2026-12-20, empresas.md "Fase 2") — para instalar en DataNorm (AGTech)

Empresas con modo de despacho `RECEPCION` (sin Packing List, p. ej. Agrosan LLC) usan este perfil en lugar de `fas-recepcion`. Es **igual a `fas-recepcion`** (mismos campos, tipos, maestros, ámbitos y sinónimos) **más cuatro campos de FILA**, todos **no obligatorios** en el perfil (la obligatoriedad depende de cada empresa y la exige FAS en la validación en seco):

| Clave | Etiqueta | Tipo | Obligatorio | Crítico | Maestro | Sinónimos |
|---|---|---|---|---|---|---|
| `NUMERO_GUIA` | N° Guía de Despacho | TEXTO | no | no | — | Guía, N° Guía, Guía de despacho |
| `EMISOR_GUIA` | Emisor de la Guía | CODIGO | no | no | — (la lista viaja en cada sesión: productores de la OC/Instructivos + Planta de la Recepción) | Emisor, Emisor guía |
| `TERMOGRAFO` | Termógrafo | TEXTO | no | no | — | Termógrafo, Termografo |
| `TEMPERATURA` | Temperatura (°C) | NUMERO | no | no | — | Temperatura, Temp, T° |

Fuente: `fas-api/src/modules/carga-asistida/perfil-recepcion.ts` (`PERFIL_RECEPCION_DESPACHO_CAMPOS`). FAS elige el perfil por la empresa (no por el parámetro `PERFIL` de la Integración). Mientras AGTech no lo instale, la carga asistida de esas empresas fallará al crear la revisión; la carga manual con template `RECEPCION_DESPACHO` funciona igual.
