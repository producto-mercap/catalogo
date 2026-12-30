const { pool, transaction } = require('../config/database');
const { COLUMNAS_SPONSOR, JOIN_SPONSOR } = require('../config/clienteSponsorSql');

class FuncionalidadModel {
    /**
     * Obtener todas las funcionalidades con sus scores
     * Usa la vista combinada que incluye datos de Redmine
     */
    static async obtenerTodas(filtros = {}) {
        try {
            let query = `
                SELECT 
                    v.*,
                    ${COLUMNAS_SPONSOR},
                    f.titulo_personalizado,
                    f.seccion,
                    f.descripcion,
                    f.monto,
                    op.redmine_id IS NOT NULL AS tiene_one_pager,
                    s.origen, s.facturacion, s.facturacion_potencial,
                    s.impacto_cliente, s.esfuerzo, s.incertidumbre, s.riesgo,
                    s.score_calculado
                FROM v_funcionalidades_completas v
                LEFT JOIN funcionalidades f ON v.redmine_id = f.redmine_id
                LEFT JOIN score s ON v.redmine_id = s.funcionalidad_id
                LEFT JOIN one_pagers op ON v.redmine_id = op.redmine_id
                ${JOIN_SPONSOR}
                WHERE 1=1
            `;
            const params = [];
            let paramCount = 1;

            // Filtro por búsqueda
            if (filtros.busqueda) {
                query += ` AND (
                    COALESCE(f.titulo_personalizado, v.titulo) ILIKE $${paramCount} OR 
                    v.titulo ILIKE $${paramCount} OR 
                    f.descripcion ILIKE $${paramCount} OR 
                    v.cliente ILIKE $${paramCount} OR 
                    cs.nombre ILIKE $${paramCount} OR 
                    f.seccion ILIKE $${paramCount}
                )`;
                params.push(`%${filtros.busqueda}%`);
                paramCount++;
            }

            // Filtro por sección (compatibilidad con filtro único)
            if (filtros.seccion) {
                query += ` AND f.seccion = $${paramCount}`;
                params.push(filtros.seccion);
                paramCount++;
            }
            
            // Filtro por múltiples secciones
            if (filtros.secciones && filtros.secciones.length > 0) {
                query += ` AND f.seccion = ANY($${paramCount})`;
                params.push(filtros.secciones);
                paramCount++;
            }
            
            // Filtro por sponsor: nombre mostrado en el tag o nombre de Redmine
            if (filtros.sponsor) {
                query += ` AND $${paramCount} IN (cs.nombre, v.cliente)`;
                params.push(filtros.sponsor);
                paramCount++;
            }
            
            // Filtro por múltiples sponsors
            if (filtros.sponsors && filtros.sponsors.length > 0) {
                query += ` AND (cs.nombre = ANY($${paramCount}) OR v.cliente = ANY($${paramCount}))`;
                params.push(filtros.sponsors);
                paramCount++;
            }

            // Ordenamiento (por defecto: score_total DESC)
            const ordenValido = ['titulo', 'score_total', 'monto', 'fecha_creacion', 'created_at', 'epic_redmine', 'sponsor', 'seccion', 'cliente'];
            const orden = ordenValido.includes(filtros.orden) ? filtros.orden : 'score_total';
            
            const direccion = filtros.direccion === 'asc' ? 'ASC' : 'DESC';
            
            // Columna real de cada orden: lo de Redmine está en v y lo editable en f.
            // Sin score va siempre al final (NULLS LAST), no como si tuviera 0.
            const columnasOrden = {
                titulo: 'COALESCE(f.titulo_personalizado, v.titulo)',
                score_total: 's.score_calculado',
                monto: 'f.monto',
                fecha_creacion: 'v.fecha_creacion',
                created_at: 'COALESCE(f.created_at, v.fecha_creacion)',
                epic_redmine: 'v.redmine_id',
                sponsor: 'COALESCE(cs.nombre, v.cliente)',
                seccion: 'f.seccion',
                cliente: 'v.cliente'
            };
            query += ` ORDER BY ${columnasOrden[orden]} ${direccion} NULLS LAST`;

            const result = await pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Error al obtener funcionalidades:', error);
            throw error;
        }
    }

    /**
     * Obtener funcionalidad por redmine_id con score
     * @param {number} redmine_id - ID del issue en Redmine
     */
    static async obtenerPorId(redmine_id) {
        try {
            const query = `
                SELECT 
                    v.*,
                    ${COLUMNAS_SPONSOR},
                    f.titulo_personalizado,
                    f.seccion,
                    f.descripcion,
                    f.monto,
                    op.redmine_id IS NOT NULL AS tiene_one_pager,
                    s.origen, s.facturacion, s.facturacion_potencial,
                    s.impacto_cliente, s.esfuerzo, s.incertidumbre, s.riesgo,
                    s.score_calculado,
                    s.peso_origen, s.peso_facturacion, 
                    s.peso_facturacion_potencial, s.peso_impacto_cliente,
                    s.peso_esfuerzo, s.peso_incertidumbre, s.peso_riesgo
                FROM v_funcionalidades_completas v
                LEFT JOIN funcionalidades f ON v.redmine_id = f.redmine_id
                LEFT JOIN score s ON v.redmine_id = s.funcionalidad_id
                LEFT JOIN one_pagers op ON v.redmine_id = op.redmine_id
                ${JOIN_SPONSOR}
                WHERE v.redmine_id = $1
            `;
            const result = await pool.query(query, [redmine_id]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al obtener funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Crear nueva funcionalidad manualmente (puede incluir datos de Redmine)
     */
    static async crearManual(datos) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            
            let redmineId = null;
            
            // Verificar si se proporcionan datos de Redmine
            const tieneDatosRedmine = datos.redmine_id || datos.proyecto || datos.cliente || 
                                     datos.reventa !== null && datos.reventa !== '' || 
                                     datos.fecha_creacion || datos.total_spent_hours !== null;
            
            // Si se proporcionan datos de Redmine, crear registro en redmine_funcionalidades
            if (tieneDatosRedmine) {
                // Generar redmine_id si no se proporciona (usar números negativos para diferenciarlos de Redmine real)
                if (!datos.redmine_id) {
                    // Obtener el menor redmine_id negativo existente y restar 1
                    const minIdResult = await client.query(`
                        SELECT MIN(redmine_id) as min_id 
                        FROM redmine_funcionalidades 
                        WHERE redmine_id < 0
                    `);
                    const minId = minIdResult.rows[0]?.min_id || 0;
                    redmineId = minId - 1; // Generar un ID negativo único
                } else {
                    redmineId = parseInt(datos.redmine_id, 10);
                }
                
                const fechaCreacion = datos.fecha_creacion 
                    ? new Date(datos.fecha_creacion).toISOString() 
                    : new Date().toISOString();
                
                // Normalizar reventa (Si/No/null)
                let reventaNormalizada = null;
                if (datos.reventa && datos.reventa !== '') {
                    const reventaLower = datos.reventa.toLowerCase();
                    if (reventaLower === 'si' || reventaLower === 'yes' || reventaLower === 'true' || reventaLower === '1') {
                        reventaNormalizada = 'Si';
                    } else if (reventaLower === 'no' || reventaLower === 'false' || reventaLower === '0') {
                        reventaNormalizada = 'No';
                    }
                }
                
                await client.query(`
                    INSERT INTO redmine_funcionalidades (
                        redmine_id, titulo, cliente, fecha_creacion, reventa, 
                        total_spent_hours, sincronizado_en
                    ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
                    ON CONFLICT (redmine_id) 
                    DO UPDATE SET
                        titulo = EXCLUDED.titulo,
                        cliente = EXCLUDED.cliente,
                        fecha_creacion = EXCLUDED.fecha_creacion,
                        reventa = EXCLUDED.reventa,
                        total_spent_hours = EXCLUDED.total_spent_hours,
                        sincronizado_en = CURRENT_TIMESTAMP
                `, [
                    redmineId,
                    datos.titulo || 'Sin título',
                    datos.cliente || datos.proyecto || null, // Soporta ambos nombres por compatibilidad
                    fechaCreacion,
                    reventaNormalizada,
                    datos.total_spent_hours || null
                ]);
            }
            
            // Crear funcionalidad (usar redmine_id si se creó en redmine_funcionalidades, sino NULL)
            const tituloPersonalizado = datos.titulo_personalizado || datos.titulo || null;
            
            const query = `
                INSERT INTO funcionalidades (redmine_id, titulo, descripcion, seccion, monto, titulo_personalizado, created_at, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                RETURNING *
            `;
            
            const result = await client.query(query, [
                redmineId,
                datos.titulo,
                datos.descripcion || null,
                datos.seccion || null,
                datos.monto || null,
                tituloPersonalizado
            ]);
            
            await client.query('COMMIT');
            return result.rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('Error al crear funcionalidad manual:', error);
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Crear nueva funcionalidad (solo datos editables)
     * NOTA: Las funcionalidades se crean automáticamente desde la sincronización
     * Este método solo actualiza los campos editables
     */
    static async crear(datos) {
        try {
            // Si viene redmine_id, actualizar la funcionalidad existente
            if (datos.redmine_id) {
                return await this.actualizar(datos.redmine_id, datos);
            }
            
            // Si no viene redmine_id, crear manualmente
            return await this.crearManual(datos);
        } catch (error) {
            console.error('Error al crear funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Actualizar funcionalidad (solo campos editables)
     * @param {number} redmine_id - ID del issue en Redmine
     */
    static async actualizar(redmine_id, datos) {
        try {
            const query = `
                UPDATE funcionalidades
                SET descripcion = $1,
                    seccion = $2,
                    monto = $3,
                    titulo_personalizado = $4,
                    updated_at = CURRENT_TIMESTAMP
                WHERE redmine_id = $5
                RETURNING *
            `;
            const values = [
                datos.descripcion || null,
                datos.seccion || null,
                datos.monto ? parseFloat(datos.monto) : null,
                datos.titulo_personalizado || null,
                redmine_id
            ];
            const result = await pool.query(query, values);
            
            if (!result.rows[0]) {
                return null;
            }
            
            // Obtener datos completos desde la vista
            return await this.obtenerPorId(redmine_id);
        } catch (error) {
            console.error('Error al actualizar funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Eliminar funcionalidad
     * @param {number} redmine_id - ID del issue en Redmine
     */
    static async eliminar(redmine_id) {
        try {
            const query = 'DELETE FROM funcionalidades WHERE redmine_id = $1 RETURNING *';
            const result = await pool.query(query, [redmine_id]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al eliminar funcionalidad:', error);
            throw error;
        }
    }

    /**
     * Obtener secciones únicas
     */
    static async obtenerSecciones() {
        try {
            const query = `
                SELECT DISTINCT seccion 
                FROM funcionalidades 
                WHERE seccion IS NOT NULL 
                ORDER BY seccion
            `;
            const result = await pool.query(query);
            return result.rows.map(row => row.seccion);
        } catch (error) {
            console.error('Error al obtener secciones:', error);
            throw error;
        }
    }
    
    /**
     * Obtener todos los sponsors únicos (con el nombre mostrado en el tag)
     */
    static async obtenerSponsors() {
        try {
            const query = `
                SELECT DISTINCT COALESCE(cs.nombre, v.cliente) AS sponsor
                FROM v_funcionalidades_completas v
                ${JOIN_SPONSOR}
                WHERE v.cliente IS NOT NULL AND v.cliente != ''
                ORDER BY sponsor
            `;
            const result = await pool.query(query);
            return result.rows.map(row => row.sponsor);
        } catch (error) {
            console.error('Error al obtener sponsors:', error);
            throw error;
        }
    }

    /**
     * Obtener funcionalidad por sponsor (código del proyecto)
     * El sponsor es el código del proyecto (identifier) de Redmine
     * @param {string} sponsor - Código del proyecto (ej: "ut-bancor-ext-49213")
     * @returns {Promise<Object|null>} - Funcionalidad encontrada o null
     */
    static async obtenerPorSponsor(sponsor) {
        try {
            if (!sponsor) {
                return null;
            }
            
            const sponsorNormalizado = String(sponsor).trim();
            
            // Buscar por redmine_id (puede ser el identifier del proyecto) o por cliente
            const query = `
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
                WHERE TRIM(v.cliente) = TRIM($1)
                   OR CAST(v.redmine_id AS TEXT) = $1
                ORDER BY v.redmine_id DESC
                LIMIT 1
            `;
            const result = await pool.query(query, [sponsorNormalizado]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error al obtener funcionalidad por sponsor:', error);
            throw error;
        }
    }

    /**
     * Obtener estadísticas
     */
    static async obtenerEstadisticas() {
        try {
            const query = `
                SELECT 
                    COUNT(*) as total_funcionalidades,
                    AVG(COALESCE(s.score_calculado, 0)) as score_promedio,
                    SUM(COALESCE(f.monto, 0)) as monto_total,
                    COUNT(DISTINCT f.seccion) as total_secciones
                FROM v_funcionalidades_completas v
                LEFT JOIN funcionalidades f ON v.redmine_id = f.redmine_id
                LEFT JOIN score s ON v.redmine_id = s.funcionalidad_id
            `;
            const result = await pool.query(query);
            return result.rows[0];
        } catch (error) {
            console.error('Error al obtener estadísticas:', error);
            throw error;
        }
    }

    /**
     * Pública: alta de una funcionalidad a partir del evento de Redmine (proyecto nuevo sin reventa).
     * Es idempotente por identifier: si el evento llega dos veces, actualiza los datos de Redmine
     * y no duplica la funcionalidad ni pisa lo que se editó a mano en el catálogo.
     * @returns {Promise<{ redmine_id: string, created: boolean }>} created = se creó la funcionalidad ahora
     */
    static async registrarDesdeRedmine({ redmineId, titulo, cliente, reventa, fechaCreacion }) {
        return transaction(async (client) => {
            // Datos de Redmine: se actualizan en cada evento, pero la fecha de creación y las horas
            // que trae la sincronización no se pisan, y un evento sin cliente o reventa no borra los que había.
            await client.query(`
                INSERT INTO redmine_funcionalidades (
                    redmine_id, titulo, cliente, fecha_creacion, reventa, sincronizado_en
                ) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
                ON CONFLICT (redmine_id)
                DO UPDATE SET
                    titulo = EXCLUDED.titulo,
                    cliente = COALESCE(EXCLUDED.cliente, redmine_funcionalidades.cliente),
                    reventa = COALESCE(EXCLUDED.reventa, redmine_funcionalidades.reventa),
                    fecha_creacion = COALESCE(redmine_funcionalidades.fecha_creacion, EXCLUDED.fecha_creacion),
                    sincronizado_en = CURRENT_TIMESTAMP
            `, [redmineId, titulo, cliente, fechaCreacion, reventa]);

            // La fila editable se crea solo si falta, igual que en la sincronización: si ya existe,
            // descripción, sección, monto y título personalizado quedan como estaban. El ON CONFLICT sin
            // columna cubre dos eventos simultáneos cuando redmine_id es único, sin exigir esa restricción.
            const insertada = await client.query(`
                INSERT INTO funcionalidades (redmine_id, titulo_personalizado)
                SELECT $1::varchar, $2::text
                WHERE NOT EXISTS (SELECT 1 FROM funcionalidades WHERE redmine_id = $1::varchar)
                ON CONFLICT DO NOTHING
                RETURNING id
            `, [redmineId, titulo]);

            return { redmine_id: redmineId, created: insertada.rowCount > 0 };
        });
    }
}

module.exports = FuncionalidadModel;

