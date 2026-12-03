-- Versiones de formulario (Docs/formularios-dinamicos.md §15).
-- Todas las versiones comparten el código: deja de ser único y pasa a (codigo, version).
DROP INDEX "Formulario_codigo_key";

ALTER TABLE "Formulario" ADD COLUMN     "familiaId" INTEGER,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "vigente" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "Formulario_familiaId_idx" ON "Formulario"("familiaId");

CREATE UNIQUE INDEX "Formulario_codigo_version_key" ON "Formulario"("codigo", "version");

ALTER TABLE "Formulario" ADD CONSTRAINT "Formulario_familiaId_fkey" FOREIGN KEY ("familiaId") REFERENCES "Formulario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
