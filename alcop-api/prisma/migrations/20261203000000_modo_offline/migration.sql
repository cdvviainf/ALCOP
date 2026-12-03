-- Modo sin conexión de la app móvil (Docs/app-movil-offline.md §4.3).
-- CreateEnum
CREATE TYPE "OrigenRegistro" AS ENUM ('WEB', 'APP', 'APP_OFFLINE');

-- AlterTable
ALTER TABLE "HallazgoFoto" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "creadoPor" TEXT,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "HallazgoPrevencion" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "HallazgoPrevencionFoto" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "creadoPor" TEXT,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "HallazgoTecnico" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "creadoPor" TEXT,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "RespuestaFormulario" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "cerradoCapturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "RespuestaPregunta" ADD COLUMN     "respondidoEn" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "RespuestaPreguntaFoto" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "creadoPor" TEXT,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "VisitaPrevencion" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "VisitaTecnica" ADD COLUMN     "capturadoEn" TIMESTAMP(3),
ADD COLUMN     "clienteId" UUID,
ADD COLUMN     "origen" "OrigenRegistro" NOT NULL DEFAULT 'WEB';

-- CreateIndex
CREATE UNIQUE INDEX "HallazgoFoto_clienteId_key" ON "HallazgoFoto"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "HallazgoPrevencion_clienteId_key" ON "HallazgoPrevencion"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "HallazgoPrevencionFoto_clienteId_key" ON "HallazgoPrevencionFoto"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "HallazgoTecnico_clienteId_key" ON "HallazgoTecnico"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "RespuestaFormulario_clienteId_key" ON "RespuestaFormulario"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "RespuestaPreguntaFoto_clienteId_key" ON "RespuestaPreguntaFoto"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "VisitaPrevencion_clienteId_key" ON "VisitaPrevencion"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "VisitaTecnica_clienteId_key" ON "VisitaTecnica"("clienteId");


-- CreateTable (QA-OFF-API-006): envíos ya procesados por clienteId.
CREATE TABLE "OperacionCliente" (
    "clienteId" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "entidadId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperacionCliente_pkey" PRIMARY KEY ("clienteId")
);
