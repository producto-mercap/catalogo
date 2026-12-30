const FuncionalidadModel = require('../models/FuncionalidadModel');
const OnePagerModel = require('../models/OnePagerModel');

const TEXTOS = ['titulo', 'titulo_destacado', 'descripcion_principal', 'descripcion', 'circuito', 'alcance_intro'];
const LISTAS_DE_TEXTO = ['pasos', 'interesados'];
const LISTAS_DE_ITEMS = { alcance: ['titulo', 'ruta', 'texto'], ventajas: ['titulo', 'texto'] };

// Partes interesadas con las que arranca un one pager nuevo, según la sección de la funcionalidad.
// Sin sección, o con una que no está acá, arrancan todas.
const INTERESADOS = ['Sistemas', 'Mesa de Dinero', 'HomeBanking', 'Backoffice', 'Impuestos', 'Contabilidad'];
const INTERESADOS_POR_SECCION = {
    'Operatorias': ['Sistemas', 'Mesa de Dinero', 'Backoffice'],
    'Mercados': INTERESADOS,
    'Backoffice': ['Sistemas', 'Backoffice', 'Impuestos', 'Contabilidad'],
    'Reportes e interfaces': ['Sistemas', 'Backoffice', 'Contabilidad'],
    'Contabilidad': ['Sistemas', 'Backoffice', 'Impuestos', 'Contabilidad'],
    'Valuacion': ['Sistemas', 'Mesa de Dinero', 'Backoffice', 'Contabilidad']
};

const PASOS_INICIALES = ['', '', 'UniTrade', ''];

const limpiar = valor => (typeof valor === 'string' ? valor.trim().slice(0, 2000) : '');
const lista = valor => (Array.isArray(valor) ? valor.slice(0, 20) : []);

/** Deja solo los campos del template, sin ítems vacíos */
function normalizar(datos = {}) {
    const contenido = {};
    TEXTOS.forEach(campo => { contenido[campo] = limpiar(datos[campo]); });
    LISTAS_DE_TEXTO.forEach(campo => { contenido[campo] = lista(datos[campo]).map(limpiar).filter(Boolean); });
    Object.entries(LISTAS_DE_ITEMS).forEach(([campo, claves]) => {
        contenido[campo] = lista(datos[campo])
            .map(item => Object.fromEntries(claves.map(clave => [clave, limpiar(item?.[clave])])))
            .filter(item => claves.some(clave => item[clave]));
    });
    return contenido;
}

/**
 * Secciones que faltan completar. Los ítems vacíos ya se descartaron; uno a medio llenar cuenta como faltante.
 * El circuito es opcional: si se quitó de la hoja, no viene en los datos.
 */
function seccionesIncompletas(contenido, conCircuito) {
    const completa = (items, ...claves) => items.length > 0 && items.every(item => claves.every(clave => item[clave]));
    const secciones = {
        titulo: contenido.titulo,
        descripcion: contenido.descripcion_principal && contenido.descripcion,
        circuito: !conCircuito || (contenido.pasos.length > 1 && contenido.circuito),
        alcance: completa(contenido.alcance, 'titulo', 'texto'),
        ventajas: completa(contenido.ventajas, 'titulo', 'texto'),
        interesados: contenido.interesados.length > 0
    };
    return Object.keys(secciones).filter(seccion => !secciones[seccion]);
}

/** Template en blanco: el título sale de la funcionalidad, sin el cliente ("UT Banco | Título") */
function plantilla(funcionalidad) {
    const titulo = funcionalidad.titulo_personalizado || funcionalidad.titulo || '';
    return {
        ...normalizar({ titulo: titulo.split(' | ').slice(1).join(' | ') || titulo }),
        pasos: PASOS_INICIALES,
        alcance: [{}, {}, {}],
        ventajas: [{}, {}, {}, {}],
        interesados: INTERESADOS_POR_SECCION[(funcionalidad.seccion || '').trim()] || INTERESADOS
    };
}

async function mostrar(req, res, editar) {
    try {
        const { id } = req.params;
        const funcionalidad = await FuncionalidadModel.obtenerPorId(id);
        const guardado = funcionalidad && await OnePagerModel.obtener(id);
        if (!funcionalidad || (!guardado && !editar)) {
            return res.status(404).render('pages/404', { title: 'One pager no encontrado' });
        }

        const onePager = guardado || plantilla(funcionalidad);
        const sinCircuito = onePager.pasos.length === 0;
        // Oculto en la edición, pero listo por si se vuelve a agregar
        if (editar && sinCircuito) onePager.pasos = PASOS_INICIALES;

        res.render('pages/one-pager', {
            onePager,
            sinCircuito,
            nuevo: !guardado,
            editar,
            urlDetalle: `/funcionalidades/${encodeURIComponent(id)}`
        });
    } catch (error) {
        console.error('Error al cargar el one pager:', error);
        res.status(500).render('pages/error', { title: 'Error', message: 'Error al cargar el one pager' });
    }
}

exports.ver = (req, res) => mostrar(req, res, false);
exports.editar = (req, res) => mostrar(req, res, true);

exports.guardar = async (req, res) => {
    try {
        const { id } = req.params;
        const contenido = normalizar(req.body);
        const incompletas = seccionesIncompletas(contenido, req.body.pasos !== undefined);
        if (incompletas.length > 0) {
            return res.status(400).json({ success: false, error: 'Hay secciones sin completar', incompletas });
        }
        if (!await FuncionalidadModel.obtenerPorId(id)) {
            return res.status(404).json({ success: false, error: 'Funcionalidad no encontrada' });
        }

        await OnePagerModel.guardar(id, contenido);
        res.json({ success: true });
    } catch (error) {
        console.error('Error al guardar el one pager:', error);
        res.status(500).json({ success: false, error: 'Error al guardar el one pager' });
    }
};

/** Restablecer: borra lo guardado, así la funcionalidad vuelve a quedar sin one pager */
exports.eliminar = async (req, res) => {
    try {
        await OnePagerModel.eliminar(req.params.id);
        res.json({ success: true });
    } catch (error) {
        console.error('Error al restablecer el one pager:', error);
        res.status(500).json({ success: false, error: 'Error al restablecer el one pager' });
    }
};
