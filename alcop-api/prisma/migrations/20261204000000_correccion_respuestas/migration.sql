
-- CreateTable
CREATE TABLE "CorreccionRespuesta" (
    "id" SERIAL NOT NULL,
    "respuestaPreguntaId" INTEGER NOT NULL,
    "valorAnterior" TEXT NOT NULL,
    "valorNuevo" TEXT NOT NULL,
    "observacion" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorreccionRespuesta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorreccionFoto" (
    "id" SERIAL NOT NULL,
    "correccionId" INTEGER NOT NULL,
    "mimetype" TEXT NOT NULL,
    "calidad" "CalidadImagen" NOT NULL,
    "tamano" INTEGER NOT NULL,
    "ancho" INTEGER,
    "alto" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorreccionFoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorreccionFotoData" (
    "id" SERIAL NOT NULL,
    "fotoId" INTEGER NOT NULL,
    "datos" BYTEA NOT NULL,

    CONSTRAINT "CorreccionFotoData_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CorreccionRespuesta_respuestaPreguntaId_idx" ON "CorreccionRespuesta"("respuestaPreguntaId");

-- CreateIndex
CREATE UNIQUE INDEX "CorreccionFoto_correccionId_key" ON "CorreccionFoto"("correccionId");

-- CreateIndex
CREATE UNIQUE INDEX "CorreccionFotoData_fotoId_key" ON "CorreccionFotoData"("fotoId");

-- AddForeignKey
ALTER TABLE "CorreccionRespuesta" ADD CONSTRAINT "CorreccionRespuesta_respuestaPreguntaId_fkey" FOREIGN KEY ("respuestaPreguntaId") REFERENCES "RespuestaPregunta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorreccionRespuesta" ADD CONSTRAINT "CorreccionRespuesta_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorreccionFoto" ADD CONSTRAINT "CorreccionFoto_correccionId_fkey" FOREIGN KEY ("correccionId") REFERENCES "CorreccionRespuesta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorreccionFotoData" ADD CONSTRAINT "CorreccionFotoData_fotoId_fkey" FOREIGN KEY ("fotoId") REFERENCES "CorreccionFoto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

