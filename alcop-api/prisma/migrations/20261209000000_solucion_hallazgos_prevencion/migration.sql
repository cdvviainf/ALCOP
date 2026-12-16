-- Hallazgos de prevención con solución obligatoria (Docs/prevencion.md §11).
-- Las visitas FINALIZADAS antes de esta regla quedan como están (histórico).

-- AlterEnum
ALTER TYPE "EstadoVisita" ADD VALUE 'NO_CONFORME' BEFORE 'FINALIZADA';

-- CreateTable
CREATE TABLE "SolucionHallazgoPrevencion" (
    "id" SERIAL NOT NULL,
    "hallazgoId" INTEGER NOT NULL,
    "observacion" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SolucionHallazgoPrevencion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolucionHallazgoPrevencionFoto" (
    "id" SERIAL NOT NULL,
    "solucionId" INTEGER NOT NULL,
    "mimetype" TEXT NOT NULL,
    "calidad" "CalidadImagen" NOT NULL,
    "tamano" INTEGER NOT NULL,
    "ancho" INTEGER,
    "alto" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SolucionHallazgoPrevencionFoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolucionHallazgoPrevencionFotoData" (
    "id" SERIAL NOT NULL,
    "fotoId" INTEGER NOT NULL,
    "datos" BYTEA NOT NULL,

    CONSTRAINT "SolucionHallazgoPrevencionFotoData_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SolucionHallazgoPrevencion_hallazgoId_key" ON "SolucionHallazgoPrevencion"("hallazgoId");

-- CreateIndex
CREATE UNIQUE INDEX "SolucionHallazgoPrevencionFoto_solucionId_key" ON "SolucionHallazgoPrevencionFoto"("solucionId");

-- CreateIndex
CREATE UNIQUE INDEX "SolucionHallazgoPrevencionFotoData_fotoId_key" ON "SolucionHallazgoPrevencionFotoData"("fotoId");

-- AddForeignKey
ALTER TABLE "SolucionHallazgoPrevencion" ADD CONSTRAINT "SolucionHallazgoPrevencion_hallazgoId_fkey" FOREIGN KEY ("hallazgoId") REFERENCES "HallazgoPrevencion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolucionHallazgoPrevencion" ADD CONSTRAINT "SolucionHallazgoPrevencion_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolucionHallazgoPrevencionFoto" ADD CONSTRAINT "SolucionHallazgoPrevencionFoto_solucionId_fkey" FOREIGN KEY ("solucionId") REFERENCES "SolucionHallazgoPrevencion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolucionHallazgoPrevencionFotoData" ADD CONSTRAINT "SolucionHallazgoPrevencionFotoData_fotoId_fkey" FOREIGN KEY ("fotoId") REFERENCES "SolucionHallazgoPrevencionFoto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
