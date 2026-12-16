-- 05-reset-transaccional.sql — Arranque de PRD "desde 0" (15-12-2026, decisión de Christian).
-- Borra TODO lo transaccional generado durante el desarrollo/QA y conserva:
--   * maestros (obras, lotes y unidades, formularios/preguntas, procedimientos, catálogos, usuarios, perfiles, permisos, config)
--   * los registros técnicos importados masivamente desde MS Forms (creadoPor LIKE 'import-msforms:%').
-- Uso: psql -v modo=prueba|aplicar -f 05-reset-transaccional.sql   (prueba = ROLLBACK)
\set ON_ERROR_STOP on
\pset footer off
BEGIN;

\echo '== Programaciones a borrar (revisar que no haya calendario real cargado)'
SELECT p.id, o.codigo obra, p.area, p.fecha, p."creadoEn"::date creado, p."creadoPor"
FROM "ProgramacionPrevencion" p JOIN "Obra" o ON o.id = p."obraId" ORDER BY p.fecha;

\echo '== Correcciones (si alguna toca un registro importado, se revierte el valor)'
SELECT c.id, rp."respuestaFormularioId" rf, r."creadoPor" LIKE 'import-msforms:%' importado, c."valorAnterior", c."valorNuevo", rp."valorCheckbox" actual
FROM "CorreccionRespuesta" c JOIN "RespuestaPregunta" rp ON rp.id = c."respuestaPreguntaId"
JOIN "RespuestaFormulario" r ON r.id = rp."respuestaFormularioId";

-- Revertir correcciones sobre registros importados (deja el valor tal como vino del import).
UPDATE "RespuestaPregunta" rp SET "valorCheckbox" = c."valorAnterior"
FROM "CorreccionRespuesta" c, "RespuestaFormulario" r
WHERE c."respuestaPreguntaId" = rp.id AND r.id = rp."respuestaFormularioId"
  AND r."creadoPor" LIKE 'import-msforms:%'
  AND c.id = (SELECT min(c2.id) FROM "CorreccionRespuesta" c2 WHERE c2."respuestaPreguntaId" = rp.id);

CREATE TEMP TABLE _rf_borrar ON COMMIT DROP AS
  SELECT id FROM "RespuestaFormulario" WHERE "creadoPor" IS NULL OR "creadoPor" NOT LIKE 'import-msforms:%';

-- Correcciones (todas)
DELETE FROM "CorreccionFotoData";
DELETE FROM "CorreccionFoto";
DELETE FROM "CorreccionRespuesta";
-- Registros de formularios (no importados)
DELETE FROM "RespuestaPreguntaFotoData" d USING "RespuestaPreguntaFoto" f, "RespuestaPregunta" rp
  WHERE d."fotoId" = f.id AND f."respuestaPreguntaId" = rp.id AND rp."respuestaFormularioId" IN (SELECT id FROM _rf_borrar);
DELETE FROM "RespuestaPreguntaFoto" f USING "RespuestaPregunta" rp
  WHERE f."respuestaPreguntaId" = rp.id AND rp."respuestaFormularioId" IN (SELECT id FROM _rf_borrar);
DELETE FROM "RespuestaPregunta" WHERE "respuestaFormularioId" IN (SELECT id FROM _rf_borrar);
DELETE FROM "RespuestaFormulario" WHERE id IN (SELECT id FROM _rf_borrar);
-- Programación (calendario)
DELETE FROM "FormularioProgramado";
DELETE FROM "ProgramacionPrevencion";
-- Visitas técnicas
DELETE FROM "HallazgoFotoData";
DELETE FROM "HallazgoFoto";
DELETE FROM "HallazgoTecnico";
DELETE FROM "VisitaTecnica";
-- Visitas de prevención
DELETE FROM "HallazgoPrevencionFotoData";
DELETE FROM "HallazgoPrevencionFoto";
DELETE FROM "HallazgoPrevencion";
DELETE FROM "VisitaPrevencion";
-- Idempotencia offline
DELETE FROM "OperacionCliente";

-- Numeración desde 1 en las tablas que quedan vacías.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['CorreccionRespuesta','CorreccionFoto','CorreccionFotoData','ProgramacionPrevencion','FormularioProgramado',
    'VisitaTecnica','HallazgoTecnico','HallazgoFoto','HallazgoFotoData','VisitaPrevencion','HallazgoPrevencion',
    'HallazgoPrevencionFoto','HallazgoPrevencionFotoData'] LOOP
    PERFORM setval(pg_get_serial_sequence(format('%I', t), 'id'), 1, false);
  END LOOP; END $$;

\echo '== Resultado'
SELECT 'RespuestaFormulario (quedan)' k, count(*) FROM "RespuestaFormulario"
UNION ALL SELECT '  de ellos importados', count(*) FROM "RespuestaFormulario" WHERE "creadoPor" LIKE 'import-msforms:%'
UNION ALL SELECT 'RespuestaPregunta', count(*) FROM "RespuestaPregunta"
UNION ALL SELECT 'RespuestaPreguntaFoto', count(*) FROM "RespuestaPreguntaFoto"
UNION ALL SELECT 'CorreccionRespuesta', count(*) FROM "CorreccionRespuesta"
UNION ALL SELECT 'VisitaTecnica', count(*) FROM "VisitaTecnica"
UNION ALL SELECT 'VisitaPrevencion', count(*) FROM "VisitaPrevencion"
UNION ALL SELECT 'ProgramacionPrevencion', count(*) FROM "ProgramacionPrevencion"
UNION ALL SELECT 'Obra', count(*) FROM "Obra"
UNION ALL SELECT 'ObraLote', count(*) FROM "ObraLote"
UNION ALL SELECT 'LoteUnidad', count(*) FROM "LoteUnidad"
UNION ALL SELECT 'Formulario', count(*) FROM "Formulario"
UNION ALL SELECT 'Pregunta', count(*) FROM "Pregunta"
UNION ALL SELECT 'Procedimiento', count(*) FROM "Procedimiento"
UNION ALL SELECT 'Usuario', count(*) FROM "Usuario";

SELECT :'modo' = 'aplicar' AS aplicar \gset
\if :aplicar
  COMMIT;
  \echo '✅ APLICADO'
\else
  ROLLBACK;
  \echo '↩️  MODO PRUEBA: ROLLBACK, nada cambió'
\endif
