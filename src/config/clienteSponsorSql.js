/**
 * Cliente de la app relacionado (en Configuración) con el nombre de Redmine v.cliente: nombre y color del tag.
 * Los dos son null si no hay relación; el color también si no es #RRGGBB o nunca se eligió (#0D5AA2 es el valor por defecto).
 */
module.exports = {
    COLUMNAS_SPONSOR: 'cs.nombre AS sponsor_nombre, cs.color AS sponsor_color',
    JOIN_SPONSOR: `LEFT JOIN LATERAL (
        SELECT c.nombre, CASE WHEN c.color ~ '^#[0-9A-Fa-f]{6}$' THEN NULLIF(UPPER(c.color), '#0D5AA2') END AS color
        FROM cliente_cliente_redmine ccr
        INNER JOIN clientes c ON c.id = ccr.cliente_id
        WHERE LOWER(TRIM(ccr.cliente_redmine)) = LOWER(TRIM(v.cliente))
        ORDER BY c.id
        LIMIT 1
    ) cs ON TRUE`
};
