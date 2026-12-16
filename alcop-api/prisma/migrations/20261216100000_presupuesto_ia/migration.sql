-- Control de presupuesto de IA (Docs/ia-proveedores.md §11).
-- AlterTable
ALTER TABLE "ProveedorIA" ADD COLUMN     "alertaPorcentaje" INTEGER NOT NULL DEFAULT 80,
ADD COLUMN     "precioEntradaUsd" DECIMAL(10,4),
ADD COLUMN     "precioSalidaUsd" DECIMAL(10,4),
ADD COLUMN     "presupuestoMensualUsd" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "ConsumoIA" (
    "id" SERIAL NOT NULL,
    "proveedorIAId" INTEGER NOT NULL,
    "uso" "UsoIA",
    "usuarioId" TEXT,
    "tokensEntrada" INTEGER NOT NULL DEFAULT 0,
    "tokensSalida" INTEGER NOT NULL DEFAULT 0,
    "costoUsd" DECIMAL(12,6) NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumoIA_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConsumoIA_proveedorIAId_creadoEn_idx" ON "ConsumoIA"("proveedorIAId", "creadoEn");

-- AddForeignKey
ALTER TABLE "ConsumoIA" ADD CONSTRAINT "ConsumoIA_proveedorIAId_fkey" FOREIGN KEY ("proveedorIAId") REFERENCES "ProveedorIA"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


