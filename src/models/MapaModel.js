const { pool, transaction } = require('../config/database');

// Orden de avance de una celda: un evento de Redmine solo puede subirla, nunca bajarla.
// Vacío, interesado y rechazado están al mismo nivel: una propuesta nueva los reemplaza.
const NIVEL_ESTADO = {
    'Propuesta enviada': 1,
    'En desarrollo': 2,
    'en desarrollo': 2,
    'productivo': 3
};

// Color del tag de un cliente (c = clientes): null si no es #RRGGBB o nunca se eligió (#0D5AA2 es el valor por defecto)
const COLOR_CLIENTE = `CASE WHEN c.color ~ '^#[0-9A-Fa-f]{6}$' THEN NULLIF(UPPER(c.color), '#0D5AA2') END`;

// Proyecto de Redmine de una celda (cf = cliente_funcionalidad): el guardado o, si el cliente es el sponsor,
// el de la propia funcionalidad.
const COLUMNAS_DETALLE = `
    ${COLOR_CLIENTE} AS color,
    cf.proyecto_redmine,
    COALESCE(cf.proyecto_redmine, (
        SELECT rf.redmine_id::text
        FROM redmine_funcionalidades rf
        INNER JOIN cliente_cliente_redmine ccr ON LOWER(TRIM(ccr.cliente_redmine)) = LOWER(TRIM(rf.cliente))
        WHERE rf.redmine_id = cf.funcionalidad_id AND ccr.cliente_id = cf.cliente_id
        LIMIT 1
    )) AS proyecto
`;

class MapaModel {
    /**
     * Obtener mapa completo (clientes x funcionalidades)
     */
    static async obtenerMapa() {
        try {
            // Orden por defecto de clientes
            const ordenDefecto = ['Macro', 'BH', 'GPET', 'Bancor', 'BST', 'VOII', 'Formosa', 'BMR', 'Naranja', 'Tarjeta', 'BLP', 'Chaco', 'Chubut'];
            
            // Obtener todos los clientes
            const queryClientes = 'SELECT * FROM clientes ORDER BY nombre';
            
            // Obtener todas las funcionalidades desde la vista combinada
            const queryFuncionalidades = `
                SELECT 
                    v.*, 
                    f.titulo_personalizado,
                    f.seccion,
                    f.descripcion,
                    f.monto,
                    s.score_calculado 
                FROM v_funcionalidades_completas v
                LEFT JOIN funcionalidades f ON v.redmine_id = f.redmine_id
                LEFT JOIN score s ON v.redmine_id = s.funcionalidad_id
                ORDER BY COALESCE(f.titulo_personalizado, v.titulo)
            `;
            
            // Obtener todas las relaciones. Las celdas guardadas antes como «en desarrollo» (minúscula)
            // se leen como «En desarrollo», el valor actual, para no tener que migrar los datos.
            const queryRelaciones = `
                SELECT 
                    cliente_id,
                    funcionalidad_id,
                    CASE WHEN estado_comercial = 'en desarrollo' THEN 'En desarrollo' ELSE estado_comercial END AS estado_comercial,
                    version,
                    created_at,
                    updated_at
                FROM cliente_funcionalidad
            `;
            // En paralelo; las relaciones se leen después de la actualización automática (req. clientes con reventa "Si")
            const [resultClientes, resultFuncionalidades, resultRelaciones] = await Promise.all([
                pool.query(queryClientes),
                pool.query(queryFuncionalidades),
                this.actualizarRelacionesAutomaticas().then(() => pool.query(queryRelaciones))
            ]);
            
            // Ordenar clientes según el orden por defecto
            const clientesOrdenados = resultClientes.rows.sort((a, b) => {
                const indexA = ordenDefecto.indexOf(a.nombre);
                const indexB = ordenDefecto.indexOf(b.nombre);
                
                // Si ambos están en el orden por defecto, ordenar por índice
                if (indexA !== -1 && indexB !== -1) {
                    return indexA - indexB;
                }
                // Si solo A está en el orden, A va primero
                if (indexA !== -1) return -1;
                // Si solo B está en el orden, B va primero
                if (indexB !== -1) return 1;
                // Si ninguno está en el orden, ordenar alfabéticamente
                return a.nombre.localeCompare(b.nombre);
            });
            
            // Crear mapa de relaciones para acceso rápido
            const relacionesMap = {};
            resultRelaciones.rows.forEach(rel => {
                const key = `${rel.cliente_id}-${rel.funcionalidad_id}`;
                relacionesMap[key] = {
                    estado: rel.estado_comercial,
                    version: rel.version || null,
                    created_at: rel.created_at,
                    updated_at: rel.updated_at
                };
            });
            
            return {
                clientes: clientesOrdenados,
                funcionalidades: resultFuncionalidades.rows,
                relaciones: relacionesMap
            };
        } catch (error) {
            console.error('Error al obtener mapa:', error);
            throw error;
        }
    }

    /**
     * Actualizar estado comercial de cliente-funcionalidad
     * @param {number} clienteId - ID del cliente
     * @param {number} funcionalidadId - redmine_id de la funcionalidad
     */
    static async actualizarEstado(clienteId, funcionalidadId, datos) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Verificar si ya existe la relación
            const existeResult = await client.query(
                `
                SELECT id, estado_comercial
                FROM cliente_funcionalidad
                WHERE cliente_id = $1 AND funcionalidad_id = $2
                `,
                [clienteId, funcionalidadId]
            );

            let result;

            if (existeResult.rows.length === 0) {
                // No existe: crear relación
                result = await client.query(
                    `
                    INSERT INTO cliente_funcionalidad 
                        (cliente_id, funcionalidad_id, estado_comercial)
                    VALUES ($1, $2, $3)
                    RETURNING *
                    `,
                    [
                        clienteId,
                        funcionalidadId,
                        datos.estado_comercial || null
                    ]
                );
            } else {
                // Ya existe: actualizar solo estado_comercial y updated_at
                result = await client.query(
                    `
                    UPDATE cliente_funcionalidad
                    SET estado_comercial = $3,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE cliente_id = $1 AND funcionalidad_id = $2
                    RETURNING *
                    `,
                    [
                        clienteId,
                        funcionalidadId,
                        datos.estado_comercial || null
                    ]
                );
            }

            await client.query('COMMIT');
            return result.rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('Error al actualizar estado:', error);
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Eliminar relación cliente-funcionalidad
     * @param {number} clienteId - ID del cliente
     * @param {number} funcionalidadId - redmine_id de la funcionalidad
     */
    static async eliminarRelacion(clienteId, funcionalidadId) {
        try {
            const query = `
                DELETE FROM cliente_funcionalidad 
                WHERE cliente_id = $1 AND funcionalidad_id = $2
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, funcionalidadId]); // funcionalidadId es redmine_id
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al eliminar relación:', error);
            throw error;
        }
    }

    /**
     * Obtener estadísticas del mapa
     */
    static async obtenerEstadisticas() {
        try {
            // «en desarrollo» y «En desarrollo» cuentan juntos: son el mismo estado guardado con dos grafías.
            const query = `
                SELECT 
                    CASE WHEN estado_comercial = 'en desarrollo' THEN 'En desarrollo' ELSE estado_comercial END AS estado_comercial,
                    COUNT(*) as cantidad
                FROM cliente_funcionalidad
                GROUP BY 1
                ORDER BY cantidad DESC
            `;
            // Total de relaciones
            const queryTotal = 'SELECT COUNT(*) as total FROM cliente_funcionalidad';
            
            // Funcionalidades productivas por cliente
            const queryProductivasPorCliente = `
                SELECT 
                    c.id,
                    c.nombre,
                    COUNT(cf.id) as cantidad_productivas
                FROM clientes c
                LEFT JOIN cliente_funcionalidad cf ON c.id = cf.cliente_id AND cf.estado_comercial = 'productivo'
                GROUP BY c.id, c.nombre
                HAVING COUNT(cf.id) > 0
                ORDER BY cantidad_productivas DESC
            `;
            
            // Top clientes con más funcionalidades productivas
            const queryTopClientes = `
                SELECT 
                    c.id,
                    c.nombre,
                    COUNT(cf.id) as cantidad_productivas
                FROM clientes c
                LEFT JOIN cliente_funcionalidad cf ON c.id = cf.cliente_id AND cf.estado_comercial = 'productivo'
                GROUP BY c.id, c.nombre
                HAVING COUNT(cf.id) > 0
                ORDER BY cantidad_productivas DESC
                LIMIT 5
            `;
            const [result, resultTotal, resultProductivas, resultTopClientes] = await Promise.all([
                pool.query(query),
                pool.query(queryTotal),
                pool.query(queryProductivasPorCliente),
                pool.query(queryTopClientes)
            ]);
            
            return {
                por_estado: result.rows,
                total: resultTotal.rows[0].total,
                productivas_por_cliente: resultProductivas.rows,
                top_clientes: resultTopClientes.rows
            };
        } catch (error) {
            console.error('Error al obtener estadísticas del mapa:', error);
            throw error;
        }
    }

    /**
     * Crear nuevo cliente
     */
    static async crearCliente(datos) {
        try {
            const query = `
                INSERT INTO clientes (nombre, color)
                VALUES ($1, $2)
                RETURNING *
            `;
            const values = [
                datos.nombre,
                datos.color || '#0D5AA2'
            ];
            const result = await pool.query(query, values);
            return result.rows[0];
        } catch (error) {
            console.error('Error al crear cliente:', error);
            throw error;
        }
    }

    /**
     * Obtener todos los clientes (incluyendo inactivos)
     */
    static async obtenerTodosLosClientes() {
        try {
            const query = 'SELECT * FROM clientes ORDER BY nombre';
            const result = await pool.query(query);
            return result.rows;
        } catch (error) {
            console.error('Error al obtener clientes:', error);
            throw error;
        }
    }

    /**
     * Obtener clientes de una funcionalidad (por redmine_id) con estado "productivo"
     * Incluye la versión (campo version en cliente_funcionalidad)
     */
    static async obtenerClientesPorFuncionalidad(redmine_id) {
        try {
            const query = `
                SELECT 
                    c.id,
                    c.nombre,
                    cf.version,
                    ${COLUMNAS_DETALLE}
                FROM clientes c
                INNER JOIN cliente_funcionalidad cf ON c.id = cf.cliente_id
                WHERE cf.funcionalidad_id = $1 AND cf.estado_comercial = 'productivo'
                ORDER BY c.nombre
            `;
            const result = await pool.query(query, [redmine_id]);
            return result.rows;
        } catch (error) {
            console.error('Error al obtener clientes por funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Clientes con una reventa en curso en la matriz (interesado, propuesta enviada o en desarrollo),
     * con su estado, para el detalle de la funcionalidad. Los productivos van en «Productivo en».
     */
    static async obtenerClientesEnReventa(redmine_id) {
        const query = `
            SELECT c.id, c.nombre,
                   CASE WHEN cf.estado_comercial = 'en desarrollo' THEN 'En desarrollo' ELSE cf.estado_comercial END AS estado,
                   ${COLUMNAS_DETALLE}
            FROM clientes c
            INNER JOIN cliente_funcionalidad cf ON c.id = cf.cliente_id
            WHERE cf.funcionalidad_id = $1
              AND cf.estado_comercial IN ('interesado', 'Propuesta enviada', 'En desarrollo', 'en desarrollo')
            ORDER BY c.nombre
        `;
        const result = await pool.query(query, [redmine_id]);
        return result.rows;
    }

    /**
     * Clientes con estado comercial «interesado» en una funcionalidad, para otros sistemas.
     * Solo id y nombre: es lo que se necesita para sugerir un precio y no expone el resto del mapa.
     */
    static async obtenerClientesInteresados(redmine_id) {
        const query = `
            SELECT c.id, c.nombre
            FROM clientes c
            INNER JOIN cliente_funcionalidad cf ON c.id = cf.cliente_id
            WHERE cf.funcionalidad_id = $1 AND cf.estado_comercial = 'interesado'
            ORDER BY c.nombre
        `;
        const result = await pool.query(query, [redmine_id]);
        return result.rows;
    }

    /**
     * Pública: aplica en la matriz el estado de una reventa que manda Redmine («Propuesta enviada»
     * o «En desarrollo»). Busca el cliente del catálogo por su nombre en Redmine y solo hace avanzar
     * la celda: no pisa un estado más avanzado (por ejemplo «productivo»).
     * Con proyectoRedmine guarda además el proyecto de la reventa, si la celda no tiene uno cargado.
     * @returns {{ applied: boolean, reason?: string, cliente_id?: number, anterior?: string|null }}
     */
    static async aplicarEstadoDesdeRedmine({ funcionalidadId, clientesRedmine, estado, proyectoRedmine = null }) {
        return transaction(async (client) => {
            // La funcionalidad tiene que existir en el catálogo: sin eso la celda quedaría huérfana.
            const funcionalidad = await client.query(
                'SELECT 1 FROM redmine_funcionalidades WHERE redmine_id = $1',
                [funcionalidadId]
            );
            if (funcionalidad.rows.length === 0) {
                return { applied: false, reason: 'funcionalidad_inexistente' };
            }

            // Cliente del catálogo según los nombres de Redmine que trae el evento, con la misma
            // relación que se carga a mano en el mapa. Sin coincidencia única no se adivina.
            const candidatos = clientesRedmine.map((nombre) => nombre.trim().toLowerCase());
            const clientes = await client.query(
                `SELECT DISTINCT cliente_id FROM cliente_cliente_redmine
                 WHERE LOWER(TRIM(cliente_redmine)) = ANY($1::text[])`,
                [candidatos]
            );
            if (clientes.rows.length !== 1) {
                return { applied: false, reason: clientes.rows.length === 0 ? 'cliente_sin_relacion' : 'cliente_ambiguo' };
            }
            const clienteId = clientes.rows[0].cliente_id;

            // Estado actual bloqueado hasta el commit, para que dos eventos seguidos no se pisen.
            const actual = await client.query(
                `SELECT estado_comercial FROM cliente_funcionalidad
                 WHERE cliente_id = $1 AND funcionalidad_id = $2 FOR UPDATE`,
                [clienteId, funcionalidadId]
            );

            // Celda nueva: se crea directamente con el estado del evento.
            if (actual.rows.length === 0) {
                await client.query(
                    `INSERT INTO cliente_funcionalidad (cliente_id, funcionalidad_id, estado_comercial, proyecto_redmine)
                     VALUES ($1, $2, $3, $4)`,
                    [clienteId, funcionalidadId, estado, proyectoRedmine]
                );
                return { applied: true, cliente_id: clienteId, anterior: null };
            }

            // El proyecto se guarda aunque el estado no avance; no pisa uno ya cargado.
            if (proyectoRedmine) {
                await client.query(
                    `UPDATE cliente_funcionalidad SET proyecto_redmine = $3
                     WHERE cliente_id = $1 AND funcionalidad_id = $2 AND proyecto_redmine IS NULL`,
                    [clienteId, funcionalidadId, proyectoRedmine]
                );
            }

            // Solo avanza: igual o más adelante no se toca, así no se pierde un «productivo».
            const anterior = actual.rows[0].estado_comercial;
            if ((NIVEL_ESTADO[anterior] || 0) >= NIVEL_ESTADO[estado]) {
                return { applied: false, reason: 'estado_igual_o_mas_avanzado', cliente_id: clienteId, anterior };
            }
            await client.query(
                `UPDATE cliente_funcionalidad
                 SET estado_comercial = $3, updated_at = CURRENT_TIMESTAMP
                 WHERE cliente_id = $1 AND funcionalidad_id = $2`,
                [clienteId, funcionalidadId, estado]
            );
            return { applied: true, cliente_id: clienteId, anterior };
        });
    }

    /**
     * Guardar el proyecto de Redmine de una celda existente (null lo borra)
     * @returns {Promise<boolean>} - false si el cliente no tiene celda en esa funcionalidad
     */
    static async actualizarProyectoRedmine(clienteId, funcionalidadId, proyectoRedmine) {
        const result = await pool.query(
            `UPDATE cliente_funcionalidad
             SET proyecto_redmine = $3, updated_at = CURRENT_TIMESTAMP
             WHERE cliente_id = $1 AND funcionalidad_id = $2`,
            [clienteId, funcionalidadId, proyectoRedmine]
        );
        return result.rowCount > 0;
    }

    /**
     * Guardar el color del tag de un cliente
     * @returns {Promise<boolean>} - false si el cliente no existe
     */
    static async actualizarColorCliente(clienteId, color) {
        const result = await pool.query('UPDATE clientes SET color = $2 WHERE id = $1', [clienteId, color]);
        return result.rowCount > 0;
    }

    /**
     * Actualizar versión de una relación cliente-funcionalidad (productivo en)
     * Solo edita celdas existentes: devuelve null si el cliente no tiene esa funcionalidad en la matriz
     */
    static async actualizarVersionClienteFuncionalidad(clienteId, funcionalidadId, version) {
        try {
            const query = `
                UPDATE cliente_funcionalidad
                SET version = $3,
                    updated_at = CURRENT_TIMESTAMP
                WHERE cliente_id = $1 AND funcionalidad_id = $2
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, funcionalidadId, version || null]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al actualizar versión cliente-funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Agregar cliente a funcionalidad (productivo en)
     */
    static async agregarClienteAFuncionalidad(clienteId, redmineId, estadoComercial = null) {
        try {
            const query = `
                INSERT INTO cliente_funcionalidad (cliente_id, funcionalidad_id, estado_comercial)
                VALUES ($1, $2, $3)
                ON CONFLICT (cliente_id, funcionalidad_id) 
                DO UPDATE SET 
                    estado_comercial = $3,
                    updated_at = CURRENT_TIMESTAMP
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, redmineId, estadoComercial]);
            return result.rows[0];
        } catch (error) {
            console.error('Error al agregar cliente a funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Eliminar cliente de funcionalidad
     */
    static async eliminarClienteDeFuncionalidad(clienteId, redmineId) {
        try {
            const query = `
                DELETE FROM cliente_funcionalidad 
                WHERE cliente_id = $1 AND funcionalidad_id = $2
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, redmineId]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al eliminar cliente de funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Obtener funcionalidades con más clientes
     */
    static async obtenerTopFuncionalidades(limite = 10) {
        try {
            const query = `
                SELECT 
                    v.redmine_id,
                    v.titulo,
                    f.titulo_personalizado,
                    f.seccion,
                    v.cliente AS sponsor,
                    COUNT(DISTINCT cf.cliente_id) as cantidad_clientes
                FROM v_funcionalidades_completas v
                LEFT JOIN funcionalidades f ON v.redmine_id = f.redmine_id
                LEFT JOIN cliente_funcionalidad cf ON v.redmine_id = cf.funcionalidad_id
                GROUP BY v.redmine_id, v.titulo, f.titulo_personalizado, f.seccion, v.cliente
                HAVING COUNT(DISTINCT cf.cliente_id) > 0
                ORDER BY cantidad_clientes DESC
                LIMIT $1
            `;
            const result = await pool.query(query, [limite]);
            return result.rows;
        } catch (error) {
            console.error('Error al obtener top funcionalidades:', error);
            throw error;
        }
    }

    /**
     * Obtener todos los clientes_redmine únicos de redmine_funcionalidades y redmine_req_clientes
     */
    static async obtenerClientesRedmine() {
        try {
            const query = `
                SELECT DISTINCT cliente AS cliente_redmine
                FROM (
                    SELECT cliente FROM redmine_funcionalidades WHERE cliente IS NOT NULL AND cliente != ''
                    UNION
                    SELECT cliente FROM redmine_req_clientes WHERE cliente IS NOT NULL AND cliente != ''
                ) AS todos_clientes
                ORDER BY cliente_redmine ASC
            `;
            const result = await pool.query(query);
            return result.rows.map(row => row.cliente_redmine);
        } catch (error) {
            console.error('Error al obtener clientes Redmine:', error);
            throw error;
        }
    }

    /**
     * Obtener cliente_redmine asociados a un cliente
     */
    static async obtenerClienteRedminePorCliente(clienteId) {
        try {
            const query = `
                SELECT cliente_redmine
                FROM cliente_cliente_redmine
                WHERE cliente_id = $1
                ORDER BY cliente_redmine ASC
            `;
            const result = await pool.query(query, [clienteId]);
            return result.rows.map(row => row.cliente_redmine);
        } catch (error) {
            console.error('Error al obtener cliente_redmine por cliente:', error);
            throw error;
        }
    }

    /**
     * Obtener todos los clientes con sus cliente_redmine, en una sola consulta
     */
    static async obtenerClientesConRedmine() {
        const query = `
            SELECT c.*, ${COLOR_CLIENTE} AS color, ARRAY(
                SELECT ccr.cliente_redmine::text
                FROM cliente_cliente_redmine ccr
                WHERE ccr.cliente_id = c.id
                ORDER BY ccr.cliente_redmine ASC
            ) AS cliente_redmine
            FROM clientes c
            ORDER BY c.nombre
        `;
        const result = await pool.query(query);
        return result.rows;
    }

    /**
     * Agregar cliente_redmine a un cliente
     */
    static async agregarClienteRedmine(clienteId, clienteRedmine) {
        try {
            const query = `
                INSERT INTO cliente_cliente_redmine (cliente_id, cliente_redmine)
                VALUES ($1, $2)
                ON CONFLICT (cliente_id, cliente_redmine) DO NOTHING
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, clienteRedmine]);
            return result.rows[0];
        } catch (error) {
            console.error('Error al agregar cliente_redmine:', error);
            throw error;
        }
    }

    /**
     * Eliminar cliente_redmine de un cliente
     */
    static async eliminarClienteRedmine(clienteId, clienteRedmine) {
        try {
            const query = `
                DELETE FROM cliente_cliente_redmine
                WHERE cliente_id = $1 AND cliente_redmine = $2
                RETURNING *
            `;
            const result = await pool.query(query, [clienteId, clienteRedmine]);
            return result.rows[0];
        } catch (error) {
            console.error('Error al eliminar cliente_redmine:', error);
            throw error;
        }
    }

    /**
     * Actualizar todos los cliente_redmine de un cliente
     */
    static async actualizarClienteRedmine(clienteId, clientesRedmine) {
        try {
            // Iniciar transacción
            const client = await pool.connect();
            try {
                await client.query('BEGIN');

                // Eliminar todas las relaciones existentes
                await client.query(
                    'DELETE FROM cliente_cliente_redmine WHERE cliente_id = $1',
                    [clienteId]
                );

                // Insertar las nuevas relaciones
                if (clientesRedmine && clientesRedmine.length > 0) {
                    for (const clienteRedmine of clientesRedmine) {
                        if (clienteRedmine && clienteRedmine.trim()) {
                            await client.query(
                                'INSERT INTO cliente_cliente_redmine (cliente_id, cliente_redmine) VALUES ($1, $2)',
                                [clienteId, clienteRedmine.trim()]
                            );
                        }
                    }
                }

                await client.query('COMMIT');

                // Obtener las relaciones actualizadas
                return await this.obtenerClienteRedminePorCliente(clienteId);
            } catch (error) {
                await client.query('ROLLBACK');
                throw error;
            } finally {
                client.release();
            }
        } catch (error) {
            console.error('Error al actualizar cliente_redmine:', error);
            throw error;
        }
    }

    /**
     * Actualizar relaciones automáticas basadas en req. clientes con reventa "Si" y sponsor mapeado
     * Marca automáticamente como "interesado" las relaciones cliente-funcionalidad
     */
    static async actualizarRelacionesAutomaticas() {
        try {
            // Una sola sentencia: se ejecuta en cada carga del mapa y cada ida a la base cuesta ~170 ms.
            // El sponsor puede ser el código del proyecto (identifier) o el cliente de redmine_funcionalidades.
            // Solo completa celdas inexistentes o sin estado: no pisa las cargadas (productivo, rechazado, etc.).
            await pool.query(`
                WITH pares AS (
                    SELECT DISTINCT rel.cliente_id, rf.redmine_id AS funcionalidad_id
                    FROM v_req_clientes_completos rc
                    INNER JOIN redmine_funcionalidades rf ON (
                        TRIM(rc.cf_92) = TRIM(rf.cliente)
                        OR CAST(rf.redmine_id AS TEXT) = TRIM(rc.cf_92)
                    )
                    INNER JOIN (
                        SELECT TRIM(ccr.cliente_redmine) AS cliente_redmine, MIN(c.id) AS cliente_id
                        FROM cliente_cliente_redmine ccr
                        INNER JOIN clientes c ON c.id = ccr.cliente_id
                        GROUP BY TRIM(ccr.cliente_redmine)
                    ) rel ON rel.cliente_redmine = TRIM(rc.cliente)
                    WHERE rc.cf_91 = 'Si'
                      AND TRIM(rc.cf_92) != ''
                      AND TRIM(rc.cliente) != ''
                ), sin_estado AS (
                    UPDATE cliente_funcionalidad cf
                    SET estado_comercial = 'interesado',
                        updated_at = CURRENT_TIMESTAMP
                    FROM pares p
                    WHERE cf.cliente_id = p.cliente_id
                      AND cf.funcionalidad_id = p.funcionalidad_id
                      AND COALESCE(cf.estado_comercial, '') = ''
                )
                INSERT INTO cliente_funcionalidad (cliente_id, funcionalidad_id, estado_comercial)
                SELECT p.cliente_id, p.funcionalidad_id, 'interesado'
                FROM pares p
                WHERE NOT EXISTS (
                    SELECT 1 FROM cliente_funcionalidad cf
                    WHERE cf.cliente_id = p.cliente_id AND cf.funcionalidad_id = p.funcionalidad_id
                )
            `);
        } catch (error) {
            console.error('Error al actualizar relaciones automáticas:', error);
            // No lanzar error para no interrumpir la obtención del mapa
        }
    }
}

module.exports = MapaModel;
