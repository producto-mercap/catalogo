const express = require('express');
const router = express.Router();
const MapaModel = require('../models/MapaModel');
const FuncionalidadModel = require('../models/FuncionalidadModel');

// Mismo formato que el identifier de un proyecto de Redmine, que es el id de la funcionalidad en el catálogo.
const IDENTIFIER = require('../config/redmineIdentifier');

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

// Estados de celda que Redmine puede marcar; el resto los carga una persona en el mapa.
const ESTADOS_DE_REDMINE = new Set(['Propuesta enviada', 'En desarrollo']);

// Interna: aplica en la matriz el estado que trae un CatalogCellStatusSet.
async function aplicarCelda(evento, res) {
    // Funcionalidad (Proyecto Original) y estado son obligatorios; sin ellos no hay celda.
    const funcionalidadId = typeof evento.funcionalidadRedmineId === 'string' ? evento.funcionalidadRedmineId : '';
    const estado = evento.status || evento.estado_comercial;
    if (!IDENTIFIER.test(funcionalidadId) || !ESTADOS_DE_REDMINE.has(estado)) {
        return res.status(400).json({ success: false, error: 'funcionalidadRedmineId o status inválidos' });
    }

    // Nombres de cliente con los que el catálogo puede reconocer la columna.
    const clientesRedmine = [evento.clienteRedmineHint, evento.clienteCf]
        .filter((nombre) => typeof nombre === 'string' && nombre.trim() !== '');
    if (clientesRedmine.length === 0) {
        return res.status(400).json({ success: false, error: 'El evento no trae el cliente de Redmine' });
    }

    try {
        const resultado = await MapaModel.aplicarEstadoDesdeRedmine({ funcionalidadId, clientesRedmine, estado });
        // Sin aplicar no es un error de Redmine: queda en el log para cargarlo a mano si hace falta.
        if (!resultado.applied) {
            console.info(`Celda sin aplicar (${resultado.reason}): ${funcionalidadId} / ${clientesRedmine.join(', ')} → ${estado}`);
        }
        return res.status(resultado.applied ? 200 : 202).json({ success: true, ...resultado });
    } catch (error) {
        // El detalle queda en el log; quien llama solo necesita saber que no se aplicó y puede reintentar.
        console.error('Error en API de servicio (celda de la matriz):', error);
        return res.status(500).json({ success: false, error: 'Error al aplicar el estado de la celda' });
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

    // Celda de la matriz de una reventa: «Propuesta enviada» o «En desarrollo».
    if (evento.type === 'CatalogCellStatusSet') {
        return aplicarCelda(evento, res);
    }

    // Cualquier otro tipo es un error de quien llama: no se crea nada.
    return res.status(400).json({ success: false, error: 'Tipo de evento no soportado' });
});

module.exports = router;
