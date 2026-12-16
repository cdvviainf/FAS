// CLI del proveedor OAuth de FAS (Asistente OpsRelay, fas-integracion.md §9.3).
// Sin pantalla en esta etapa: se corre dentro del contenedor de fas-api.
//
//   node dist/cli/oauth-cliente.js generar-clave
//       Imprime una clave Ed25519 (PEM PKCS#8) para OAUTH_CLAVE_PRIVADA. No toca la BD.
//   node dist/cli/oauth-cliente.js crear <codigo> <nombre> <redirect_uri> [<redirect_uri>…]
//       Crea el cliente e imprime client_id y client_secret UNA sola vez.
//   node dist/cli/oauth-cliente.js rotar-secreto <codigo>
//       Nuevo client_secret (el anterior deja de valer). Lo imprime una vez.
//   node dist/cli/oauth-cliente.js redirect-uris <codigo> <redirect_uri> [<redirect_uri>…]
//       Reemplaza la lista de redirect_uri permitidas (coincidencia exacta).
//   echo -n '<secreto>' | node dist/cli/oauth-cliente.js fijar-firma <codigo>
//       Guarda (cifrado) el secreto de firma X-Asistente-Firma que entrega OpsRelay
//       al crear la Aplicación. Se lee de stdin para que no quede en el historial.
//   node dist/cli/oauth-cliente.js revocar <codigo> | activar <codigo>
//       Desactiva/reactiva el cliente (al revocar, también sus refresh tokens).
//   node dist/cli/oauth-cliente.js listar
//
// En producción (contenedor de Coolify): docker exec -i <contenedor-api> node dist/cli/oauth-cliente.js …

import { generateKeyPairSync, randomBytes } from 'node:crypto'

const AUTOR = 'cli-oauth'

function uso(): never {
  console.error('Uso: oauth-cliente.js generar-clave | crear <codigo> <nombre> <redirect_uri>… | rotar-secreto <codigo> |')
  console.error('     redirect-uris <codigo> <redirect_uri>… | fijar-firma <codigo> (stdin) | revocar <codigo> | activar <codigo> | listar')
  process.exit(2)
}

function validarRedirects(uris: string[]) {
  if (uris.length === 0) uso()
  for (const u of uris) {
    let url: URL
    try {
      url = new URL(u)
    } catch {
      throw new Error(`redirect_uri inválida: ${u}`)
    }
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (url.protocol !== 'https:' && !local) throw new Error(`redirect_uri debe ser https: ${u}`)
    if (url.hash) throw new Error(`redirect_uri no puede llevar fragmento: ${u}`)
  }
  return uris
}

async function leerStdin(): Promise<string> {
  const partes: Buffer[] = []
  for await (const p of process.stdin) partes.push(p as Buffer)
  return Buffer.concat(partes).toString('utf8').trim()
}

async function main() {
  const [comando, ...args] = process.argv.slice(2)
  if (!comando) uso()

  if (comando === 'generar-clave') {
    const { privateKey } = generateKeyPairSync('ed25519')
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    console.log(pem.trim())
    console.log('\n# En una sola línea (para Coolify):')
    console.log(pem.trim().replace(/\n/g, '\\n'))
    return
  }

  // El resto usa la BD (carga env y Prisma solo aquí).
  const { prismaBase: prisma } = await import('../lib/prisma.js')
  const { hashSecretoCliente } = await import('../plugins/auth-guard.js')
  const { encrypt } = await import('../lib/crypto.js')
  try {
    const nuevoSecreto = () => randomBytes(32).toString('base64url')
    const buscar = async (codigo: string | undefined) => {
      if (!codigo) uso()
      const c = await prisma.clienteOAuth.findUnique({ where: { codigo } })
      if (!c) throw new Error(`No existe el cliente OAuth "${codigo}"`)
      return c
    }

    switch (comando) {
      case 'crear': {
        const [codigo, nombre, ...uris] = args
        if (!codigo || !nombre) uso()
        validarRedirects(uris)
        const clientId = `${codigo}-${randomBytes(6).toString('hex')}`
        const secreto = nuevoSecreto()
        await prisma.clienteOAuth.create({
          data: { codigo, nombre, clientId, secretoHash: hashSecretoCliente(secreto), redirectUris: uris, creadoPor: AUTOR },
        })
        console.log(`Cliente OAuth "${codigo}" creado.`)
        console.log(`client_id:     ${clientId}`)
        console.log(`client_secret: ${secreto}`)
        console.log('Guarde el client_secret ahora: no se vuelve a mostrar.')
        break
      }
      case 'rotar-secreto': {
        const c = await buscar(args[0])
        const secreto = nuevoSecreto()
        await prisma.clienteOAuth.update({
          where: { id: c.id },
          data: { secretoHash: hashSecretoCliente(secreto), secretoRotadoEn: new Date(), actualizadoPor: AUTOR },
        })
        console.log(`client_id:     ${c.clientId}`)
        console.log(`client_secret: ${secreto}`)
        console.log('El secreto anterior dejó de valer. Guarde este ahora: no se vuelve a mostrar.')
        break
      }
      case 'redirect-uris': {
        const [codigo, ...uris] = args
        const c = await buscar(codigo)
        validarRedirects(uris)
        await prisma.clienteOAuth.update({ where: { id: c.id }, data: { redirectUris: uris, actualizadoPor: AUTOR } })
        console.log(`redirect_uri de "${c.codigo}":\n${uris.join('\n')}`)
        break
      }
      case 'fijar-firma': {
        const c = await buscar(args[0])
        const secreto = await leerStdin()
        if (secreto.length < 16) throw new Error('El secreto de firma debe tener al menos 16 caracteres (se lee de stdin)')
        await prisma.clienteOAuth.update({
          where: { id: c.id },
          data: { secretoFirmaCifrado: encrypt(secreto), actualizadoPor: AUTOR },
        })
        console.log(`Secreto de firma de "${c.codigo}" guardado (cifrado).`)
        break
      }
      case 'revocar': {
        const c = await buscar(args[0])
        const ahora = new Date()
        await prisma.$transaction([
          prisma.clienteOAuth.update({
            where: { id: c.id },
            data: { activo: false, revocadoEn: ahora, revocadoPor: AUTOR, actualizadoPor: AUTOR },
          }),
          prisma.refreshTokenOAuth.updateMany({
            where: { clienteId: c.id, revocadoEn: null },
            data: { revocadoEn: ahora, revocadoPor: AUTOR },
          }),
        ])
        console.log(`Cliente "${c.codigo}" revocado.`)
        break
      }
      case 'activar': {
        const c = await buscar(args[0])
        await prisma.clienteOAuth.update({
          where: { id: c.id },
          data: { activo: true, revocadoEn: null, revocadoPor: null, actualizadoPor: AUTOR },
        })
        console.log(`Cliente "${c.codigo}" activo.`)
        break
      }
      case 'listar': {
        const filas = await prisma.clienteOAuth.findMany({ orderBy: { id: 'asc' } })
        for (const c of filas) {
          console.log(
            `${c.codigo}\t${c.clientId}\t${c.activo && !c.revocadoEn ? 'activo' : 'revocado'}\t` +
              `firma:${c.secretoFirmaCifrado ? 'sí' : 'no'}\t${c.redirectUris.join(' ')}`,
          )
        }
        if (filas.length === 0) console.log('(sin clientes OAuth)')
        break
      }
      default:
        uso()
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
