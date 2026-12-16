-- Proveedores de IA (Docs/ia-proveedores.md).
-- CreateEnum
CREATE TYPE "TipoProveedorIA" AS ENUM ('MOCK', 'GEMINI', 'OPENAI', 'ANTHROPIC');

-- CreateEnum
CREATE TYPE "UsoIA" AS ENUM ('ASISTENTE_VISITAS');

-- CreateTable
CREATE TABLE "ProveedorIA" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "proveedor" "TipoProveedorIA" NOT NULL,
    "modelo" TEXT NOT NULL,
    "apiKeyCifrada" TEXT,
    "apiKeyFinal" TEXT,
    "baseUrl" TEXT,
    "temperatura" DECIMAL(3,2),
    "maxTokens" INTEGER,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "notas" TEXT,
    "ultimaPruebaEn" TIMESTAMP(3),
    "ultimaPruebaOk" BOOLEAN,
    "ultimaPruebaMsg" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT,
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,

    CONSTRAINT "ProveedorIA_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AsignacionUsoIA" (
    "uso" "UsoIA" NOT NULL,
    "proveedorIAId" INTEGER NOT NULL,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    "actualizadoPor" TEXT,

    CONSTRAINT "AsignacionUsoIA_pkey" PRIMARY KEY ("uso")
);

-- CreateIndex
CREATE INDEX "AsignacionUsoIA_proveedorIAId_idx" ON "AsignacionUsoIA"("proveedorIAId");

-- AddForeignKey
ALTER TABLE "AsignacionUsoIA" ADD CONSTRAINT "AsignacionUsoIA_proveedorIAId_fkey" FOREIGN KEY ("proveedorIAId") REFERENCES "ProveedorIA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

