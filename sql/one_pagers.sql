-- One pager para marketing de cada funcionalidad (una fila por funcionalidad que lo tiene).
-- Ejecutar antes de desplegar el código que lo usa: el listado de funcionalidades consulta esta tabla.
CREATE TABLE IF NOT EXISTS one_pagers (
    redmine_id TEXT PRIMARY KEY,
    contenido  JSONB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
