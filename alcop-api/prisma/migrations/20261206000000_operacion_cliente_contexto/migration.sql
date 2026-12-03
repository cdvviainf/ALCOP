-- Contexto de la operación (QA-OFF-API-003): para una foto borrada guarda su entidad
-- padre y la obra, así un reintento valida autor, padre y acceso antes de responder 404.
ALTER TABLE "OperacionCliente" ADD COLUMN "contexto" JSONB;
