-- API Externa (2026-12-03, Docs/api-externa.md)

-- §3.1 Clientes de la API Externa (client credentials; solo hash del secreto).
CREATE TABLE "clientes_api" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "secretoHash" TEXT NOT NULL,
    "secretoRotadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endpoints" TEXT[],
    "maestros" TEXT[],
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "expiraEn" TIMESTAMP(3),
    "ultimoUsoEn" TIMESTAMP(3),
    "revocadoEn" TIMESTAMP(3),
    "revocadoPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,
    CONSTRAINT "clientes_api_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "clientes_api_clientId_key" ON "clientes_api"("clientId");
CREATE INDEX "clientes_api_empresaId_idx" ON "clientes_api"("empresaId");
CREATE INDEX "clientes_api_usuarioId_idx" ON "clientes_api"("usuarioId");
ALTER TABLE "clientes_api" ADD CONSTRAINT "clientes_api_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clientes_api" ADD CONSTRAINT "clientes_api_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- §4.2 Cierre creado por un cliente API: único por (empresa, cliente, código).
ALTER TABLE "notas_venta" ADD COLUMN "clienteApiId" INTEGER;
ALTER TABLE "notas_venta" ADD COLUMN "codigoExterno" TEXT;
ALTER TABLE "notas_venta" ADD CONSTRAINT "notas_venta_clienteApiId_fkey" FOREIGN KEY ("clienteApiId") REFERENCES "clientes_api"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "notas_venta_cliente_api_codigo_externo_uq"
  ON "notas_venta"("empresaId", "clienteApiId", "codigoExterno")
  WHERE "codigoExterno" IS NOT NULL AND "eliminadoEn" IS NULL;
