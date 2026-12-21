const crypto = require('crypto');

/**
 * Autenticación de otros sistemas (por ejemplo, proffer) con una clave de servicio compartida.
 * Va aparte del login con JWT porque quien llama es un servidor, no una persona con sesión.
 */
function requireServiceKey(req, res, next) {
    const expected = process.env.CATALOGO_SERVICE_KEY || '';

    // Sin clave configurada la ruta queda apagada: así no se abre por olvido en un despliegue nuevo.
    if (expected.length < 32) {
        return res.status(503).json({ success: false, error: 'Acceso de servicio no configurado' });
    }

    // Comparación en tiempo constante sobre el hash, para no filtrar la clave por tiempos ni por largo.
    const received = String(req.get('X-Catalogo-Service-Key') || '');
    const hash = (value) => crypto.createHash('sha256').update(value).digest();
    if (!received || !crypto.timingSafeEqual(hash(received), hash(expected))) {
        return res.status(401).json({ success: false, error: 'Clave de servicio inválida' });
    }

    return next();
}

module.exports = { requireServiceKey };
