import { NotFoundError, ValidationError } from '../../shared/errors.js'
import { clienteDataNorm, espacioDeEmpresa, obtenerConfigExtraccion } from './cliente-datanorm.js'

// Panel de aprendizaje (Docs/carga-asistida/fas-integracion.md §5.6): proxy a
// /v1/aprendizaje/* y /v1/uso de DataNorm con el espacio de la empresa activa.
// FAS no guarda copia. La API key es de la Aplicación "fas" (todas las
// empresas): antes de cambiar un formato o alias se verifica que sea del
// espacio de la empresa activa — nunca se toca el de otra empresa (R8).

const PAGINA_BUSQUEDA = 100
const MAX_PAGINAS_BUSQUEDA = 50

async function cliente() {
  const config = await obtenerConfigExtraccion()
  if (!config) throw new ValidationError('La carga asistida no está habilitada en esta empresa')
  return clienteDataNorm(config)
}

export async function listarFormatos(page: number, limit: number) {
  return (await cliente()).listarFormatos({ espacio: espacioDeEmpresa(), page, limit })
}

export async function listarAlias(page: number, limit: number, campo?: string) {
  return (await cliente()).listarAlias({ espacio: espacioDeEmpresa(), page, limit, ...(campo ? { campo } : {}) })
}

export async function obtenerUso(desde?: string, hasta?: string) {
  return (await cliente()).obtenerUso({ espacio: espacioDeEmpresa(), ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}) })
}

async function perteneceAlEspacio(
  listar: (page: number) => Promise<{ data: { id: number }[]; meta: { totalPages: number } }>,
  id: number,
) {
  for (let page = 1; page <= MAX_PAGINAS_BUSQUEDA; page++) {
    const r = await listar(page)
    if (r.data.some((x) => x.id === id)) return true
    if (page >= r.meta.totalPages) return false
  }
  return false
}

export async function cambiarEstadoFormato(id: number, activo: boolean) {
  const c = await cliente()
  const espacio = espacioDeEmpresa()
  if (!(await perteneceAlEspacio((page) => c.listarFormatos({ espacio, page, limit: PAGINA_BUSQUEDA }), id))) {
    throw new NotFoundError('Formato aprendido', String(id))
  }
  return c.cambiarEstadoFormato(id, activo)
}

export async function cambiarEstadoAlias(id: number, activo: boolean) {
  const c = await cliente()
  const espacio = espacioDeEmpresa()
  if (!(await perteneceAlEspacio((page) => c.listarAlias({ espacio, page, limit: PAGINA_BUSQUEDA }), id))) {
    throw new NotFoundError('Alias', String(id))
  }
  return c.cambiarEstadoAlias(id, activo)
}
