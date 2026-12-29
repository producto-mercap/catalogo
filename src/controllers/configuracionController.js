const MapaModel = require('../models/MapaModel');
const COLORES_CLIENTE = require('../config/coloresCliente');

/**
 * Renderizar página de configuración (solo admin): relación entre los clientes del mapa y sus nombres en Redmine
 */
exports.index = async (req, res) => {
    if (!req.isAdmin) {
        return res.status(403).render('pages/error', {
            title: 'Acceso denegado',
            message: 'Solo administradores pueden ver la configuración'
        });
    }

    try {
        const [clientes, clientesRedmine] = await Promise.all([
            MapaModel.obtenerClientesConRedmine(),
            MapaModel.obtenerClientesRedmine()
        ]);

        // Nombres de Redmine que todavía no apuntan a ningún cliente del mapa. Son los únicos que se ofrecen
        // para agregar: con el mismo nombre en dos clientes, las reventas no se pueden vincular.
        const normalizar = nombre => nombre.trim().toLowerCase();
        const relacionados = new Set(clientes.flatMap(c => c.cliente_redmine).map(normalizar));
        const sinRelacionar = clientesRedmine.filter(nombre => !relacionados.has(normalizar(nombre)));

        res.render('pages/configuracion', {
            title: 'Configuración',
            clientes,
            sinRelacionar,
            colores: COLORES_CLIENTE,
            activeMenu: 'configuracion',
            isAdmin: true
        });
    } catch (error) {
        console.error('Error al cargar configuración:', error);
        res.status(500).render('pages/error', {
            title: 'Error',
            message: 'Error al cargar la configuración'
        });
    }
};

/**
 * Guardar el color del tag de un cliente (solo los de la paleta)
 */
exports.actualizarColor = async (req, res) => {
    try {
        const { color } = req.body;
        if (!COLORES_CLIENTE.some(opcion => opcion.color === color)) {
            return res.status(400).json({ success: false, error: 'Color inválido' });
        }

        const guardado = await MapaModel.actualizarColorCliente(parseInt(req.params.clienteId, 10), color);
        if (!guardado) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado' });
        }

        res.json({ success: true, color });
    } catch (error) {
        console.error('Error al guardar el color del cliente:', error);
        res.status(500).json({ success: false, error: 'Error al guardar el color' });
    }
};
