import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import {
  BorradoFisicoProhibidoError,
  borradoAnidadoProhibido,
  MODELOS_BORRADO_PENDIENTE,
  withSinBorradoFisico,
} from '../src/lib/prisma-sin-borrado.js'

// Regla (Christian, 2026-12-04): en FAS NUNCA hay borrado físico — todo es soft
// delete (eliminadoEn / eliminadoPor + filtrar eliminadoEn = null al leer).
//
// PENDIENTES = borrados heredados que aún faltan por migrar (fases 2–4 de
// QA/plan-eliminar-borrado-fisico-dic2026.md). Esta lista SOLO puede achicarse:
//  - un borrado nuevo en el código hace fallar el test → conviértelo en soft delete;
//  - al migrar uno, el test falla pidiendo bajar su cuenta aquí (y quitar el
//    modelo de MODELOS_BORRADO_PENDIENTE en src/lib/prisma-sin-borrado.ts).
const PENDIENTES: Record<string, Record<string, number>> = {
  'src/modules/calidad/reclamos/reclamos.repository.ts': { reclamoDefecto: 1, reclamoPalletLinea: 1 },
  'src/modules/calidad/solicitudes/solicitudes.repository.ts': {
    solicitudInspeccionAsignado: 2,
    solicitudInspeccionDefecto: 2,
    solicitudInspeccionLinea: 1,
    solicitudInspeccionMadurez: 2,
    solicitudInspeccionPais: 1,
  },
  'src/modules/compras/instructivo-embalaje/instructivo-embalaje.repository.ts': {
    'calidadesPermitidas (anidado)': 1,
    'detalle (anidado)': 1,
  },
  'src/modules/compras/ordenes-compra/ordenes-compra.repository.ts': {
    'calibres (anidado)': 1,
    'instructivos (anidado)': 1,
    ordenCompraCuotaPago: 1,
    ordenCompraInstructivoEmbalaje: 1,
    ordenCompraSolicitudInspeccion: 1,
    'solicitudes (anidado)': 1,
  },
  'src/modules/config/conceptos-liquidacion/conceptos-liquidacion.repository.ts': { conceptoLiquidacionEspecie: 1 },
  'src/modules/config/condiciones-pago/condiciones-pago.repository.ts': { condicionPagoCuota: 1 },
  'src/modules/config/config.repository.ts': {
    bodegaContacto: 1,
    caracteristicaMadurezEspecie: 1,
    defectoEspecie: 1,
    mercadoPais: 1,
  },
  'src/modules/config/empresas/empresas.repository.ts': { empresaClausulaOc: 1 },
  'src/modules/config/entidades/entidades.repository.ts': { entidadRelacionCliente: 1 },
  'src/modules/config/notas-calidad/notas-calidad.repository.ts': { notaCalidadEspecie: 1 },
  'src/modules/config/notas-condicion/notas-condicion.repository.ts': { notaCondicionEspecie: 1 },
  'src/modules/config/perfiles/perfiles.repository.ts': { perfilAcceso: 1 },
  'src/modules/config/templates-carga/templates-carga.repository.ts': { templateCargaCampo: 1 },
  'src/modules/config/usuarios/usuarios.repository.ts': { usuarioEmpresa: 1 },
  'src/modules/finanzas/generador-dte/generador-dte.repository.ts': { documentoManualLinea: 1, documentoManualReferencia: 1 },
  'src/modules/materiales/articulos/articulos.repository.ts': { articuloCodigoEquivalente: 1, articuloEtiqueta: 1 },
  'src/modules/materiales/ordenes-compra/ordenes-compra.repository.ts': { ordenCompraMaterialCuotaPago: 1 },
  'src/modules/materiales/proformas-venta/proformas-venta.repository.ts': { proformaMaterialCuotaPago: 1 },
  'src/modules/materiales/recetas/recetas.repository.ts': { recetaDetalle: 1 },
  'src/modules/productores/contratos/contratos.repository.ts': { productorContratoLinea: 1 },
  'src/modules/productores/proformas/proformas.repository.ts': { proformaProductorCuotaPago: 1, proformaProductorLinea: 1 },
  'src/modules/productores/solicitudes-pago/solicitudes-pago.repository.ts': { solicitudPagoLinea: 1 },
  'src/modules/ventas/cobranza/factura-exportacion.repository.ts': { facturaExportacionCuota: 1, facturaExportacionLinea: 1 },
  'src/modules/ventas/cobranza/factura-nacional.repository.ts': { facturaNacionalCuota: 1, facturaNacionalLinea: 1 },
  'src/modules/ventas/embarques/embarques.repository.ts': { embarqueStackingRango: 1 },
  'src/modules/ventas/notas-venta/notas-venta.repository.ts': { 'calibres (anidado)': 1, notaVentaCuotaPago: 2 },
  // Seed: limpieza de ítems de menú obsoletos (Fase 3: ItemMenu/PerfilAcceso a soft delete).
  'prisma/seed.ts': { itemMenu: 3, perfilAcceso: 3 },
  // Scripts operativos de reinicio total de datos (recarga desde cero, se corren
  // a mano en el contenedor). Excepción explícita PENDIENTE DE DECISIÓN de
  // Christian (retirarlos ahora que hay operación real, o mantenerlos).
  'prisma/wipe-prod.ts': { 'SQL TRUNCATE': 1 },
  'prisma/wipe-transaccional.ts': { 'SQL TRUNCATE': 1 },
}

const RAIZ = join(__dirname, '..')

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (n === 'migrations' || n === 'node_modules') return []
    if (statSync(p).isDirectory()) return archivosTs(p)
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : []
  })
}

function borradosEnCodigo(): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  const sumar = (archivo: string, clave: string) => {
    out[archivo] ??= {}
    out[archivo][clave] = (out[archivo][clave] ?? 0) + 1
  }
  // src/ (la app) y prisma/ (seed y cargadores, que usan su propio cliente).
  for (const abs of [...archivosTs(join(RAIZ, 'src')), ...archivosTs(join(RAIZ, 'prisma'))]) {
    const archivo = relative(RAIZ, abs).split(sep).join('/')
    const s = readFileSync(abs, 'utf8')
    // prisma.modelo.delete( / tx.modelo.deleteMany( (incluye cortes de línea)
    for (const m of s.matchAll(/\.\s*(\w+)\s*\.\s*(delete|deleteMany)\s*\(/g)) {
      if (m[1] === 'app') continue // app.delete(...) = ruta HTTP de Fastify, no un borrado
      sumar(archivo, m[1])
    }
    // relacion: { deleteMany: ... } / { delete: ... } dentro de un create/update,
    // también asignado: data.relacion = { deleteMany: ... } (caso códigos alternativos 2026-12-14)
    for (const m of s.matchAll(/(\w+)\s*\)?\s*[:=]\s*\{\s*(deleteMany|delete)\s*:/g)) sumar(archivo, `${m[1]} (anidado)`)
    // SQL crudo
    for (const m of s.matchAll(/\b(DELETE\s+FROM|TRUNCATE)\b/gi)) sumar(archivo, `SQL ${m[1].toUpperCase()}`)
  }
  return out
}

describe('Sin borrado físico (regla 2026-12-04)', () => {
  it('el código no tiene borrados físicos fuera de los pendientes conocidos (la lista solo se achica)', () => {
    const actuales = borradosEnCodigo()
    const nuevos: string[] = []
    const yaMigrados: string[] = []
    for (const [archivo, claves] of Object.entries(actuales)) {
      for (const [clave, n] of Object.entries(claves)) {
        const permitido = PENDIENTES[archivo]?.[clave] ?? 0
        if (n > permitido) nuevos.push(`${archivo} → ${clave} (${n}, permitido ${permitido})`)
      }
    }
    for (const [archivo, claves] of Object.entries(PENDIENTES)) {
      for (const [clave, n] of Object.entries(claves)) {
        const actual = actuales[archivo]?.[clave] ?? 0
        if (actual < n) yaMigrados.push(`${archivo} → ${clave} (quedan ${actual}, la lista dice ${n})`)
      }
    }
    expect(
      nuevos,
      'Borrado físico nuevo: en FAS todo es soft delete (eliminadoEn/eliminadoPor + filtrar eliminadoEn = null al leer).',
    ).toEqual([])
    expect(yaMigrados, 'Se migraron borrados pendientes: baja su cuenta en PENDIENTES de este test.').toEqual([])
  })

  it('el candado de Prisma rechaza delete/deleteMany directos fuera de la lista blanca', async () => {
    const cliente = withSinBorradoFisico(new PrismaClient())
    await expect(cliente.palletLinea.delete({ where: { id: 1 } })).rejects.toBeInstanceOf(BorradoFisicoProhibidoError)
    await expect(cliente.notaVentaDetalle.deleteMany({ where: { id: 1 } })).rejects.toBeInstanceOf(BorradoFisicoProhibidoError)
    await expect(cliente.ordenCompraLinea.deleteMany({})).rejects.toBeInstanceOf(BorradoFisicoProhibidoError)
  })

  it('detecta borrados anidados dentro de un update (y deja pasar los pendientes conocidos)', () => {
    expect(borradoAnidadoProhibido('Pallet', { lineas: { deleteMany: {} } })).toBe('PalletLinea')
    expect(borradoAnidadoProhibido('OrdenCompra', { lineas: { delete: { id: 1 } } })).toBe('OrdenCompraLinea')
    expect(borradoAnidadoProhibido('NotaVenta', { detalles: { update: [{ where: { id: 1 }, data: { calibres: { deleteMany: {} } } }] } })).toBeNull()
    expect(borradoAnidadoProhibido('Movimiento', { detalle: { deleteMany: { id: 1 } } })).toBe('MovimientoDetalle')
  })

  it('la lista blanca del candado solo contiene modelos que existen en el schema', async () => {
    const { Prisma } = await import('@prisma/client')
    const modelos = new Set(Prisma.dmmf.datamodel.models.map((m) => m.name))
    expect([...MODELOS_BORRADO_PENDIENTE].filter((m) => !modelos.has(m))).toEqual([])
  })
})
