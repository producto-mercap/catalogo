const express = require('express');
const router = express.Router();
const MapaModel = require('../models/MapaModel');
const FuncionalidadModel = require('../models/FuncionalidadModel');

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

// Valores de «Es Reventa» que manda Redmine en el evento; el catálogo los guarda igual que la sincronización.
const REVENTA = new Set(['Si', 'No']);

/**
 * Alta de una funcionalidad desde el evento CatalogFeatureRegistered de Redmine
 * (proyecto Unitrade nuevo sin reventa). Idempotente por funcionalidadRedmineId.
 * POST /api/servicio/funcionalidades
 */
router.post('/funcionalidades', async (req, res) => {
    const evento = req.body || {};

    // Solo se acepta este tipo de evento: otro tipo mandado acá por error no debe crear nada.
    if (evento.type !== 'CatalogFeatureRegistered') {
        return res.status(400).json({ success: false, error: 'Tipo de evento no soportado' });
    }

    // El identifier y el título son lo mínimo para que la funcionalidad aparezca en el listado.
    const redmineId = typeof evento.funcionalidadRedmineId === 'string' ? evento.funcionalidadRedmineId : '';
    const titulo = typeof evento.titulo === 'string' ? evento.titulo.trim() : '';
    if (!IDENTIFIER.test(redmineId) || !titulo) {
        return res.status(400).json({ success: false, error: 'funcionalidadRedmineId o titulo inválidos' });
    }

    // Fecha y reventa mal formadas se guardan vacías en vez de rechazar el alta: no cambian qué funcionalidad es.
    const fecha = evento.occurredAt ? new Date(evento.occurredAt) : null;
    const fechaCreacion = fecha && !Number.isNaN(fecha.getTime()) ? fecha : null;
    if (evento.occurredAt && !fechaCreacion) {
        console.warn(`Alta de funcionalidad ${redmineId}: occurredAt inválido (${evento.occurredAt}), se guarda sin fecha`);
    }
    const reventa = REVENTA.has(evento.esReventaCatalogo) ? evento.esReventaCatalogo : null;
    const cliente = evento.clienteRedmineHint || evento.clienteCf || null;

    try {
        const { created } = await FuncionalidadModel.registrarDesdeRedmine({
            redmineId, titulo, cliente, reventa, fechaCreacion,
        });
        return res.json({ success: true, redmine_id: redmineId, created });
    } catch (error) {
        // El detalle queda en el log; quien llama solo necesita saber que el alta no se hizo y puede reintentar.
        console.error('Error en API de servicio (alta de funcionalidad):', error);
        return res.status(500).json({ success: false, error: 'Error al registrar la funcionalidad' });
    }
});

module.exports = router;
