const { pool } = require('../config/database');

class OnePagerModel {
    /**
     * Contenido del one pager de una funcionalidad, o null si no tiene
     */
    static async obtener(redmine_id) {
        const result = await pool.query('SELECT contenido FROM one_pagers WHERE redmine_id = $1', [redmine_id]);
        return result.rows[0]?.contenido || null;
    }

    /**
     * Crear o reemplazar el one pager de una funcionalidad
     */
    static async guardar(redmine_id, contenido) {
        await pool.query(`
            INSERT INTO one_pagers (redmine_id, contenido)
            VALUES ($1, $2)
            ON CONFLICT (redmine_id)
            DO UPDATE SET contenido = EXCLUDED.contenido, updated_at = CURRENT_TIMESTAMP
        `, [redmine_id, JSON.stringify(contenido)]);
    }

    /**
     * Borrar el one pager de una funcionalidad
     */
    static async eliminar(redmine_id) {
        await pool.query('DELETE FROM one_pagers WHERE redmine_id = $1', [redmine_id]);
    }
}

module.exports = OnePagerModel;
