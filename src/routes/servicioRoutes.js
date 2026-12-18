const express = require('express');
const router = express.Router();
const MapaModel = require('../models/MapaModel');

// Mismo formato que el identifier de un proyecto de Redmine, que es el id de la funcionalidad en el catálogo.
const IDENTIFIER = /^[a-z][a-z0-9_-]{0,99}$/;

/**
 * Clientes marcados como «interesado» en una funcionalidad.
 * GET /api/servicio/funcionalidades/:identifier/interesados
 * El identifier es el del proyecto de Redmine: el mismo valor que guarda el «Proyecto Original» de una reventa.
 */
router.get('/funcionalidades/:identifier/interesados', async (req, res) => {
    const { identifier } = req.params;

    // Se valida el formato antes de consultar: un valor raro devuelve 400 en vez de una lista vacía engañosa.
    if (!IDENTIFIER.test(identifier)) {
        return res.status(400).json({ success: false, error: 'Identifier de proyecto inválido' });
    }

    try {
        const clientes = await MapaModel.obtenerClientesInteresados(identifier);
        return res.json({ success: true, funcionalidad: identifier, clientes });
    } catch (error) {
        // El detalle queda en el log; quien llama solo necesita saber que el catálogo falló.
        console.error('Error en API de servicio (interesados):', error);
        return res.status(500).json({ success: false, error: 'Error al obtener clientes interesados' });
    }
});

module.exports = router;
