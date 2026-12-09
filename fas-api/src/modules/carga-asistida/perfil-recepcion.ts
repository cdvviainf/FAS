import type { Campo } from '@agtechlive/data-norm'
import { CAMPOS_POR_TIPO, CAMPO_TEMPLATE_CARGA_LABELS } from '../config/templates-carga/templates-carga.types.js'

// Perfil de revisión `fas-recepcion` (Docs/carga-asistida/fas-integracion.md
// §9.6). FAS es la fuente de estos campos: AGTech los instala en DataNorm con
// el asistente de instalación (1.I) y un test verifica la paridad con
// CAMPOS_POR_TIPO.RECEPCION. Solo campos de FILA: la cabecera (OC o
// Instructivos, planta, dirección, fecha) ya está en la Recepción.
//
// `maestro` documenta el maestro de la API externa equivalente (para el
// asistente de instalación). En producción FAS envía en cada sesión TODAS las
// listas de valores válidos de la empresa (decisión 2026-12-08: una sola
// Aplicación "fas" para todas las empresas — la fuente de maestros no sabe de
// qué empresa es cada espacio).

export const CLAVE_PERFIL_RECEPCION = 'fas-recepcion'

export const CAMPOS_RECEPCION = CAMPOS_POR_TIPO.RECEPCION

type CampoRecepcion = (typeof CAMPOS_RECEPCION)[number]

const POR_ESPECIE = { ESPECIE: 'especieId' }

const DEFINICION: Record<CampoRecepcion, Omit<Campo, 'clave' | 'etiqueta' | 'nivel' | 'sinonimos'>> = {
  NUMERO_PALLET: { tipo: 'TEXTO', obligatorio: true, critico: true },
  ESPECIE: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'especies' } },
  VARIEDAD: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'variedades', ambito: POR_ESPECIE } },
  CATEGORIA: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'categorias', ambito: POR_ESPECIE } },
  ARTICULO: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'embalajes' } },
  CALIBRE: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'calibres', ambito: POR_ESPECIE } },
  CAJAS: { tipo: 'ENTERO', obligatorio: true, critico: true },
  // Predio (CSG), no la entidad (D12): su lista depende de la referencia de la
  // Recepción y siempre viaja en la sesión — sin maestro.
  PRODUCTOR: { tipo: 'CODIGO', obligatorio: true, critico: false },
  NOTA_CALIDAD: { tipo: 'CODIGO', obligatorio: false, critico: false, maestro: { nombre: 'notas-calidad' } },
  NOTA_CONDICION: { tipo: 'CODIGO', obligatorio: false, critico: false, maestro: { nombre: 'notas-condicion' } },
  COMPLETO: { tipo: 'BOOLEANO', obligatorio: false, critico: false },
  FECHA_EMBALAJE: { tipo: 'FECHA', obligatorio: true, critico: false },
  // Opcional: si el artículo tiene una sola etiqueta, el motor la hereda.
  ETIQUETA: { tipo: 'CODIGO', obligatorio: false, critico: false, maestro: { nombre: 'etiquetas' } },
  PACKING: { tipo: 'CODIGO', obligatorio: true, critico: false, maestro: { nombre: 'packings' } },
}

const SINONIMOS: Partial<Record<CampoRecepcion, string[]>> = {
  NUMERO_PALLET: ['Pallet', 'N° Pallet', 'Folio'],
  ARTICULO: ['Embalaje', 'Envase'],
  PRODUCTOR: ['CSG', 'Predio', 'Código CSG'],
  PACKING: ['CSP', 'Planta embaladora'],
  FECHA_EMBALAJE: ['Fecha embalaje', 'Fecha de packing'],
}

export const PERFIL_RECEPCION_CAMPOS: Campo[] = CAMPOS_RECEPCION.map((clave) => ({
  clave,
  etiqueta: clave === 'PRODUCTOR' ? 'Predio (CSG)' : (CAMPO_TEMPLATE_CARGA_LABELS[clave] ?? clave),
  nivel: 'FILA' as const,
  sinonimos: SINONIMOS[clave as CampoRecepcion] ?? [],
  ...DEFINICION[clave as CampoRecepcion],
}))

export const CAMPOS_CODIGO = PERFIL_RECEPCION_CAMPOS.filter((c) => c.tipo === 'CODIGO').map((c) => c.clave)
