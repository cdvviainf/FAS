-- CreateTable
CREATE TABLE "clientes_oauth" (
    "id" SERIAL NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "secretoHash" TEXT NOT NULL,
    "secretoRotadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redirectUris" TEXT[],
    "secretoFirmaCifrado" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "revocadoEn" TIMESTAMP(3),
    "revocadoPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,

    CONSTRAINT "clientes_oauth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_codigos" (
    "id" SERIAL NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "usadoEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_codigos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_refresh_tokens" (
    "id" SERIAL NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familia" TEXT NOT NULL,
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "rotadoEn" TIMESTAMP(3),
    "revocadoEn" TIMESTAMP(3),
    "revocadoPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clientes_oauth_codigo_key" ON "clientes_oauth"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "clientes_oauth_clientId_key" ON "clientes_oauth"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_codigos_codigoHash_key" ON "oauth_codigos"("codigoHash");

-- CreateIndex
CREATE INDEX "oauth_codigos_clienteId_idx" ON "oauth_codigos"("clienteId");

-- CreateIndex
CREATE INDEX "oauth_codigos_usuarioId_idx" ON "oauth_codigos"("usuarioId");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_refresh_tokens_tokenHash_key" ON "oauth_refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "oauth_refresh_tokens_clienteId_idx" ON "oauth_refresh_tokens"("clienteId");

-- CreateIndex
CREATE INDEX "oauth_refresh_tokens_usuarioId_idx" ON "oauth_refresh_tokens"("usuarioId");

-- CreateIndex
CREATE INDEX "oauth_refresh_tokens_familia_idx" ON "oauth_refresh_tokens"("familia");

-- AddForeignKey
ALTER TABLE "oauth_codigos" ADD CONSTRAINT "oauth_codigos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes_oauth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_codigos" ADD CONSTRAINT "oauth_codigos_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_codigos" ADD CONSTRAINT "oauth_codigos_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "oauth_refresh_tokens_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes_oauth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "oauth_refresh_tokens_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "oauth_refresh_tokens_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

