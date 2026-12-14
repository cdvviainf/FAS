# API Externa — Integración de sistemas de terceros

> Spec autoritativa (CLAUDE.md §0). Creada 2026-12-03 · v0.2 (clientes API con usuario/contraseña y permisos propios)
> Documentación viva (OpenAPI): `GET /docs` (Swagger UI) y `GET /docs/json` en fas-api.

## 1. Alcance

Exponer a sistemas de terceros (máquina a máquina, sin sesión de usuario) un
subconjunto acotado de la API de FAS, documentado en OpenAPI:

1. **Lectura de maestros** — fruta (especies, variedades, calibres, etc.) y los
   maestros que se referencian al registrar un Cierre Comercial.
2. **Alta/reemplazo de Cierres Comerciales** (Nota de Venta) — `PUT` idempotente
   por un código propio del sistema externo.

Los clientes (terceros) se administran en **Configuración → Integraciones →
Clientes API**, con permisos propios por endpoint y por mantenedor (§3).

Fuera de alcance v0.2: lectura de cierres, cerrar/reabrir, Embarques.

La API externa de documentos de Reclamos (`/api/externo/reclamos/...`,
`RECLAMOS_API_KEY`, ver `reclamos.md` §6) **no cambia** y no se publica en este
OpenAPI.

## 2. Convenciones

- Prefijo: `/api/externo`. JSON. Errores `{ error: { code, message, details? } }`.
- Fechas `YYYY-MM-DD` (ISO 8601). Montos como **string decimal** (`"12.5000"`).
- Paginación `?page=1&limit=100` → `{ data, meta: { total, page, limit, totalPages } }` (límite máx. 1000).
- Las referencias a maestros en el `PUT` son por **`id`** tal como lo devuelven
  los `GET /maestros/...` (los `codigo` no son únicos en todos los maestros).
- Encabezado `X-Temporada-Id` (§4.2): mismo contrato que la aplicación web.

## 3. Autenticación y permisos — Clientes API

### 3.1 Modelo

Cada tercero es un **Cliente API** de **una Empresa**, con usuario (`clientId`,
`cli_<16 hex>`, generado) y contraseña (`client_secret`, 32 bytes base64url,
generada por el sistema y mostrada **una sola vez**; en BD solo su SHA-256).
Sus permisos son **propios** (no los de un perfil): qué endpoints y, para
`MAESTROS_GET`, qué mantenedores. Se le asigna un **Usuario FAS responsable**,
que queda como `creadoPor`/responsable de venta de lo que el cliente registre;
la auditoría registra además el cliente (`<email> (API <clientId>)`).

```prisma
model ClienteApi {
  id              Int       @id @default(autoincrement())
  empresaId       Int
  usuarioId       String    // usuario FAS responsable (boundary Usuario = String)
  nombre          String
  clientId        String    @unique
  secretoHash     String    // SHA-256 del secreto
  secretoRotadoEn DateTime  // versión del secreto: regenerar invalida tokens previos
  endpoints       String[]  // MAESTROS_GET, CIERRES_PUT (externo.catalogo.ts)
  maestros        String[]  // especies, variedades, … (solo con MAESTROS_GET)
  activo          Boolean   // pausa temporal
  expiraEn        DateTime?
  ultimoUsoEn     DateTime?
  revocadoEn      DateTime? // definitivo
  revocadoPor     String?
  creadoEn/creadoPor/actualizadoEn/actualizadoPor
}
```

No es modelo tenant (el token se resuelve antes de conocer la empresa); la
administración filtra `empresaId` = empresa activa explícitamente.
`NotaVenta.clienteApiId` + `codigoExterno` (§4.2).

### 3.2 Uso — OAuth2 client credentials

1. `POST /api/externo/auth/token` con `grant_type=client_credentials`,
   `client_id`, `client_secret` (JSON, form-urlencoded o `Authorization: Basic`)
   → `{ access_token, token_type: "Bearer", expires_in: 3600 }` (`Cache-Control: no-store`).
2. Cada llamada: `Authorization: Bearer <access_token>` (+ `X-Temporada-Id` en el PUT de cierres).

Token: JWT HS256 (clave derivada de `BETTER_AUTH_SECRET`), claims `sub`
(cliente), `ver` (versión del secreto), `iat`, `exp`. `requireClienteApi(endpoint)`
recarga el cliente en **cada** request: inactivo, revocado, expirado, secreto
regenerado, empresa inactiva o usuario responsable sin acceso → `401`
(mensaje genérico). Endpoint no habilitado → `403`. Carga el contexto de
request (usuario responsable, empresa, temporada, auditoría) igual que
`requireAuth`. `ultimoUsoEn` best-effort, a lo más 1 escritura/min.

### 3.3 Administración (Configuración → Integraciones → pestaña "Clientes API")

Ítem `CONFIG_INTEGRACIONES` (LECTURA ver; TOTAL administrar). Rutas
`/api/config/clientes-api`: `GET` (listado), `GET /catalogo`, `GET /usuarios`,
`POST` (crear → devuelve `clientSecret` una vez), `PATCH /:id` (nombre,
responsable, expiración, activo, permisos), `POST /:id/regenerar-secreto`
(nuevo secreto una vez; invalida el anterior y todos los tokens), `POST /:id/revocar`
(definitivo).

### 3.4 Permisos — catálogo y regla sin escalamiento

| Endpoint | Ruta | Para otorgarlo, el administrador necesita |
|---|---|---|
| `MAESTROS_GET` | `GET /api/externo/maestros/{maestro}` | — (cada mantenedor se valida aparte) |
| `CIERRES_PUT` | `PUT /api/externo/cierres/{codigoExterno}` | `VENTAS_NV` TOTAL |

Cada mantenedor de §4.1 exige LECTURA en su ítem (p. ej. `especies` →
`CONFIG_ESPECIES`, `embalajes` → `MATERIALES_ARTICULOS`, `clientes`/`consignatarios`/`notifies`/`exportadores`/`productores`/`packings` → `CONFIG_ENTIDADES`).
Solo se valida lo que se **agrega**: quitar permisos siempre se puede. Mantenedor
no habilitado → `403` en el GET.

## 4. Endpoints

### 4.1 `GET /api/externo/maestros/{maestro}`

Lista los registros **vigentes** (no eliminados/bloqueados) de la empresa de la
key, ordenados por `codigo`. Query: `page`, `limit`, `especieId` (solo
maestros por especie), `codigo` (búsqueda exacta).

Campos comunes: `id`, `codigo`, `descripcion`. Adicionales por maestro:

| `maestro` | Campos adicionales | Uso en el PUT |
|---|---|---|
| `especies` | `codigosEquivalentes` | `detalles[].especieId` |
| `grupos-variedad` | `especieId` | — |
| `variedades` | `especieId`, `grupoVariedadId`, `codigosEquivalentes` | `detalles[].variedadIds` (o `variedadesTodas: true`; `variedadId` único = legado, 2026-12-14) |
| `categorias` | `especieId`, `orden`, `codigosEquivalentes` | `detalles[].categoriaId` |
| `calibres` | `especieId`, `orden`, `codigosEquivalentes` | `detalles[].calibreIds` |
| `alturas` | — | — |
| `tipos-produccion` | — | — |
| `etiquetas` | — | `detalles[].etiquetaId` |
| `tipos-pallet` | — | `detalles[].tipoPalletId` |
| `embalajes` | `especieId`, `etiquetaIds` (permitidas), `codigosEquivalentes`, `cajasPorPallet` | `detalles[].articuloId` (solo Artículos tipo EMBALAJE activos) |
| `notas-calidad` / `notas-condicion` | `orden` | `detalles[].notaCalidadHastaId` / `notaCondicionHastaId` |
| `productores` *(2026-12-08)* | `razonSocial`, `identificador`, `csgs` (CSG de sus predios vigentes) | — (fuente de maestros de DataNorm, `carga-asistida/fas-integracion.md` §9.7) |
| `packings` *(2026-12-08)* | `razonSocial`, `identificador`, `csp` | — (ídem) |
| `clientes` | `razonSocial`, `identificador` | `clienteId` (Entidades CLIENTE_NACIONAL/CLIENTE_EXTRANJERO) |
| `consignatarios` / `notifies` | `razonSocial`, `identificador` | `consignatarioId` / `notifyId` |
| `exportadores` | `razonSocial`, `identificador` | `exportadorId` |
| `tipos-embarque`, `mercados`, `paises`, `monedas` | — | ídem nombre |
| `puertos` | `paisId`, `tipoEmbarqueId` | `puertoDestinoId` |
| `clausulas-venta`, `condiciones-pago` (solo tipo VENTA), `formas-pago` | — | ídem nombre |
| `temporadas` | `fechaInicio`, `fechaTermino`, `predeterminada` | header `X-Temporada-Id` |

Propiedades para DataNorm *(2026-12-14)*, traídas en la misma consulta del maestro:

- `codigosEquivalentes: string[]` (especies, variedades, categorias, calibres,
  embalajes): códigos alternativos vigentes del registro (cliente, proveedor,
  planta), en orden de alta y sin repetidos; `[]` si no tiene. Solo códigos de 1
  a 100 caracteres y hasta 100 por registro (límites de DataNorm). DataNorm (1.M3) reconoce con ellos
  los códigos externos del Excel, con el mismo criterio que el motor de Recepción
  (`condicionCodigosEquivalentes`). Se mantienen en la ficha del maestro.
- `cajasPorPallet: number[]` (embalajes): cantidades **distintas** de Cajas por
  Pallet vigentes del artículo en la empresa, de todos los tipos de pallet,
  ascendente, enteros positivos, hasta 100; `[]` si no hay. DataNorm (1.R8) marca un pallet como completo cuando
  la suma de sus cajas es una de esas cantidades.

### 4.2 `PUT /api/externo/cierres/{codigoExterno}`

Crea o **reemplaza completo** (cabecera + líneas) el Cierre Comercial
identificado por `codigoExterno` (1–50 chars `[A-Za-z0-9._-]`, único por
empresa). Idempotente: repetir el mismo body deja el mismo estado.

Campos `NotaVenta.clienteApiId Int?` + `codigoExterno String?` — índice único
parcial `(empresaId, clienteApiId, codigoExterno) WHERE eliminadoEn IS NULL`.
Solo los cierres creados por la API los tienen: un `PUT` nunca toca cierres
digitados en la app.

Body (todas las validaciones del Cierre de `ventas.md` aplican igual —
se reutilizan las del service):

```jsonc
{
  "fecha": "2026-12-03",
  "tipoVenta": "EXPORTACION",            // opcional, default EXPORTACION
  "clienteId": 12,
  "exportadorId": 3,                     // opcional → exportadora de la empresa
  "consignatarioId": null, "notifyId": null,
  "tipoEmbarqueId": 1, "mercadoId": 4, "paisDestinoId": 37, "puertoDestinoId": 210,
  "monedaId": 2,
  "clausulaVentaId": 1, "condicionPagoId": 5, "formaPagoId": 1,
  "contratoNaviero": "AGROSAN_AGL",       // opcional
  "observaciones": "texto libre",
  "detalles": [                           // 1..200 líneas
    {
      "fechaCompromiso": "2026-12-20",
      "especieId": 1, "variedadId": 8, "articuloId": 55, "etiquetaId": 2,
      "categoriaId": 1, "tipoPalletId": 1,
      "cantidadPallets": 20, "cajasPorPallet": 108, "cajas": 2160,
      "precio": "18.5000",
      "calibreIds": [3, 4],
      "calibreModo": "ESPECIFICOS",
      "notaCalidadHastaId": null, "notaCondicionHastaId": null
    }
  ]
}
```

Temporada: la del header `X-Temporada-Id` al **crear** (obligatoria; 422 si
falta). En un reemplazo debe coincidir con la del cierre existente (la temporada
no cambia, `temporada.md`).

Responsable de venta: el usuario FAS responsable del cliente API (al crear).

Campos del Cierre **no expuestos** en la API (comprador, dirección, modalidad de
venta, tipo de flete, tipo de BL, responsable): al crear quedan vacíos (responsable =
usuario responsable del cliente); en un reemplazo **se preservan** — si alguien los completa en la
app, un `PUT` posterior no los borra.

Cuotas de pago (R12): el snapshot se regenera solo si cambia `condicionPagoId`;
si no, se recalculan los montos MONTO_UNITARIO contra las líneas nuevas.

Respuestas: `201` creado / `200` reemplazado, con `{ data: { id, folio, codigoExterno, temporadaId, creado, detalles: [...] } }`.

Reglas de bloqueo (→ `409 CONFLICT`):
- **R-EXT-1** Cierre cerrado (`cerradoEn`) — reabrir en la app.
- **R-EXT-2** Cierre con Embarque asociado.
- **R-EXT-3** Alguna línea con cajas comprometidas por una Orden de Compra **vigente** (no eliminada).

(El reemplazo de líneas elimina con **soft delete** las líneas actuales y crea las
nuevas — 2026-12-04; las líneas de OC eliminadas conservan su referencia a la
línea eliminada.) Cada cliente solo crea/reemplaza **sus** cierres: el mismo
`codigoExterno` en dos clientes son Cierres distintos.

Atomicidad: cabecera, líneas, calibres y snapshot de cuotas de pago (R12) en una
única transacción, con el lock de folio de Nota de Venta. Concurrencia sobre el
mismo `codigoExterno`: advisory lock por (empresa, codigoExterno).

Errores: `401` token inválido · `403` endpoint no habilitado · `404` maestro inexistente ·
`409` bloqueo R-EXT-* · `422` validación (Zod o de negocio, mismo mensaje que la app).

## 5. OpenAPI

- `@fastify/swagger` con `hideUntagged: true`: solo las rutas con tag
  `API Externa` se publican (el resto de la API interna no se documenta allí).
- Los JSON Schema de body/params/query/respuesta se generan desde los mismos
  schemas Zod (`z.toJSONSchema`). Zod sigue siendo el único validador (regla
  CLAUDE.md §12.1): en el plugin externo los validator/serializer compilers de
  Fastify son pass-through.
- Esquema de seguridad `clienteApi` (OAuth2 `clientCredentials`, `tokenUrl` = `/api/externo/auth/token`): el botón *Authorize* de Swagger UI pide usuario y contraseña. `servers` = `API_BASE_URL` (env opcional; si falta, `BETTER_AUTH_URL`).
- `/health` (tag Sistema) también se publica.
