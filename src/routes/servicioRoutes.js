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

// Interna: alta de la funcionalidad que trae un CatalogFeatureRegistered (proyecto Unitrade
// nuevo sin reventa). Idempotente por funcionalidadRedmineId.
async function registrarFuncionalidad(evento, res) {
    // El identifier y el título son lo mínimo para que la funcionalidad aparezca en el listado.
    const redmineId = typeof evento.funcionalidadRedmineId === 'string' ? evento.funcionalidadRedmineId : '';
    const titulo = typeof evento.titulo === 'string' ? evento.titulo.trim() : '';
    if (!IDENTIFIER.test(redmineId) || !titulo) {
        return res.status(400).json({ success: false, error: 'funcionalidadRedmineId o titulo inválidos' });
    }

    // Fecha y reventa mal formadas se guardan vacías en vez de rechazar el alta: no cambian qué funcionalidad es.
    // La fecha de creación del proyecto en Redmine manda; si no viene, la del evento.
    const fechaTexto = evento.fechaCreacion || evento.occurredAt;
    const fecha = fechaTexto ? new Date(fechaTexto) : null;
    const fechaCreacion = fecha && !Number.isNaN(fecha.getTime()) ? fecha : null;
    if (fechaTexto && !fechaCreacion) {
        console.warn(`Alta de funcionalidad ${redmineId}: fecha inválida (${fechaTexto}), se guarda sin fecha`);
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
}

/**
 * Pública: entrada única de los eventos que Redmine manda al catálogo; reparte por tipo.
 * POST /api/servicio/eventos
 */
router.post('/eventos', async (req, res) => {
    const evento = req.body || {};

    // Alta de funcionalidad: aparece en el listado del catálogo.
    if (evento.type === 'CatalogFeatureRegistered') {
        return registrarFuncionalidad(evento, res);
    }

    // Celda de la matriz: todavía no se sabe a qué cliente del catálogo corresponde la columna
    // que manda Redmine, así que se acepta sin cambiar nada (Redmine no debe registrarlo como
    // error) y queda en el log para poder cargarla a mano.
    if (evento.type === 'CatalogCellStatusSet') {
        console.info(`Evento de celda sin aplicar: ${evento.funcionalidadRedmineId} / ${evento.columnProjectIdentifier} → ${evento.status}`);
        return res.status(202).json({ success: true, applied: false, reason: 'Celda de la matriz todavía no automatizada' });
    }

    // Cualquier otro tipo es un error de quien llama: no se crea nada.
    return res.status(400).json({ success: false, error: 'Tipo de evento no soportado' });
});

module.exports = router;
