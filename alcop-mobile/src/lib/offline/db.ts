import * as SQLite from 'expo-sqlite'

/**
 * Base local del modo sin conexión (Docs/app-movil-offline.md §4.2).
 *
 * - `visita` / `registro`: trabajo abierto. `servidor` = última copia de la API (mismo
 *   DTO que el detalle); `local` = lo hecho en el teléfono encima de esa copia.
 * - `hallazgo` / `foto`: lo creado en el teléfono. Al enviarse guardan su `serverId` y
 *   se purgan cuando la copia del servidor ya los trae.
 * - `respuesta`: respuestas editadas aún no confirmadas por la API (una por pregunta).
 * - `cola`: operaciones por enviar, en orden; `grupo` = visita o registro dueño.
 * - `paquete`: último paquete offline descargado por usuario.
 * Todas las filas llevan `usuarioId`: lo de un usuario nunca se envía con otra sesión (R-7).
 */
let _db: SQLite.SQLiteDatabase | null = null

const ESQUEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS visita (
  clave TEXT PRIMARY KEY NOT NULL, usuarioId TEXT NOT NULL, area TEXT NOT NULL,
  serverId INTEGER, servidor TEXT, local TEXT NOT NULL DEFAULT '{}', actualizadoEn TEXT
);
CREATE TABLE IF NOT EXISTS hallazgo (
  clave TEXT PRIMARY KEY NOT NULL, usuarioId TEXT NOT NULL, visitaClave TEXT NOT NULL, area TEXT NOT NULL,
  serverId INTEGER, datos TEXT NOT NULL, creadoEn TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS registro (
  clave TEXT PRIMARY KEY NOT NULL, usuarioId TEXT NOT NULL, area TEXT NOT NULL,
  serverId INTEGER, servidor TEXT, local TEXT NOT NULL DEFAULT '{}', actualizadoEn TEXT
);
CREATE TABLE IF NOT EXISTS respuesta (
  registroClave TEXT NOT NULL, preguntaId INTEGER NOT NULL, valor TEXT NOT NULL,
  respondidoEn TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, sinSenal INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (registroClave, preguntaId)
);
CREATE TABLE IF NOT EXISTS foto (
  clave TEXT PRIMARY KEY NOT NULL, usuarioId TEXT NOT NULL, entidad TEXT NOT NULL, entidadClave TEXT NOT NULL,
  preguntaId INTEGER, archivo TEXT NOT NULL, capturadoEn TEXT NOT NULL, serverId INTEGER
);
CREATE TABLE IF NOT EXISTS cola (
  id INTEGER PRIMARY KEY AUTOINCREMENT, usuarioId TEXT NOT NULL, tipo TEXT NOT NULL, grupo TEXT NOT NULL,
  entidadClave TEXT NOT NULL, payload TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pendiente',
  intentos INTEGER NOT NULL DEFAULT 0, error TEXT, proximoEn INTEGER, creadaEn TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cola_usuario ON cola (usuarioId, id);
CREATE TABLE IF NOT EXISTS paquete (
  usuarioId TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL, generadoEn TEXT NOT NULL, descargadoEn TEXT NOT NULL
);
`

/** Columnas agregadas después de la primera versión (instalaciones existentes). */
function migrar(d: SQLite.SQLiteDatabase) {
  const cols = d.getAllSync<{ name: string }>('PRAGMA table_info(respuesta)').map((c) => c.name)
  // Si la respuesta se capturó sin señal (QA-OFF-APP-003): define el origen del envío.
  if (!cols.includes('sinSenal')) d.execSync('ALTER TABLE respuesta ADD COLUMN sinSenal INTEGER NOT NULL DEFAULT 0')
}

export function db(): SQLite.SQLiteDatabase {
  if (!_db) {
    _db = SQLite.openDatabaseSync('alcop-offline.db')
    _db.execSync(ESQUEMA)
    migrar(_db)
  }
  return _db
}

export function json<T>(s: string | null | undefined, porDefecto: T): T {
  if (!s) return porDefecto
  try {
    return JSON.parse(s) as T
  } catch {
    return porDefecto
  }
}
