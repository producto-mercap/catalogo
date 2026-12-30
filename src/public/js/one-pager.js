// Edición del one pager: se escribe sobre la hoja y se guarda todo junto
const hoja = document.getElementById('hoja');
const aviso = document.getElementById('aviso');
const circuito = document.getElementById('circuito');
const agregarCircuito = document.getElementById('agregarCircuito');
let cambios = false;

const NOMBRES = {
    titulo: 'Título',
    descripcion: 'Descripción general',
    circuito: 'Circuito (al menos dos pasos y la explicación)',
    alcance: 'Alcance',
    ventajas: 'Ventajas esperadas',
    interesados: 'Partes interesadas'
};

const leer = campo => campo.innerText.trim();

function marcarUnitrade(item) {
    item.classList.toggle('es-unitrade', /^unitrade$/i.test(leer(item.querySelector('.campo'))));
}

hoja.addEventListener('input', e => {
    cambios = true;
    // El navegador deja un salto de línea al borrar todo y taparía la ayuda
    if (!leer(e.target)) e.target.textContent = '';
    if (e.target.matches('.paso')) marcarUnitrade(e.target.closest('li'));
});

function mostrarCircuito(visible) {
    circuito.hidden = !visible;
    agregarCircuito.hidden = visible;
    cambios = true;
}

// Marca en la hoja las secciones que el servidor devolvió como incompletas
function marcarIncompletas(incompletas) {
    hoja.querySelectorAll('[data-seccion]').forEach(seccion => {
        seccion.classList.toggle('incompleta', incompletas.includes(seccion.dataset.seccion));
    });
    aviso.classList.toggle('error', incompletas.length > 0);
    aviso.textContent = incompletas.length ? 'Falta completar: ' + incompletas.map(seccion => NOMBRES[seccion]).join(', ') : '';
    hoja.querySelector('.incompleta')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

hoja.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.target.hasAttribute('aria-multiline') && e.target.matches('.campo')) e.preventDefault();
});

hoja.addEventListener('click', e => {
    const lista = e.target.dataset.agregar;
    if (lista) {
        const item = document.getElementById(`nuevo-${lista}`).content.firstElementChild.cloneNode(true);
        hoja.querySelector(`[data-lista="${lista}"]`).append(item);
        item.querySelector('.campo').focus();
        cambios = true;
    } else if (e.target === agregarCircuito || e.target.id === 'quitarCircuito') {
        mostrarCircuito(e.target === agregarCircuito);
    } else if (e.target.matches('.quitar')) {
        e.target.closest('li').remove();
        cambios = true;
    }
});

// El circuito quitado no se manda: así el servidor sabe que no va
function leerHoja() {
    const contenido = {};
    hoja.querySelectorAll('[data-seccion]:not([hidden]) .campo').forEach(campo => {
        if (!campo.closest('[data-lista]')) contenido[campo.dataset.campo] = leer(campo);
    });
    hoja.querySelectorAll('[data-seccion]:not([hidden]) [data-lista]').forEach(lista => {
        contenido[lista.dataset.lista] = [...lista.children].map(item => {
            const valores = Object.fromEntries([...item.querySelectorAll('.campo')].map(campo => [campo.dataset.campo, leer(campo)]));
            return 'valor' in valores ? valores.valor : valores;
        });
    });
    return contenido;
}

document.getElementById('guardar').addEventListener('click', async e => {
    const boton = e.currentTarget;
    boton.disabled = true;
    try {
        const response = await fetch(URL_ONE_PAGER, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(leerHoja())
        });
        // Con la sesión vencida, el servidor manda al login
        if (response.redirected) throw new Error('la sesión venció. Ingresá en otra pestaña y volvé a guardar.');
        const data = await response.json();
        marcarIncompletas(data.incompletas || []);
        if (data.incompletas) {
            boton.disabled = false;
            return;
        }
        if (!data.success) throw new Error(data.error || 'error desconocido');
        cambios = false;
        window.location.href = URL_ONE_PAGER;
    } catch (error) {
        alert('No se pudo guardar: ' + error.message);
        boton.disabled = false;
    }
});

document.getElementById('restablecer').addEventListener('click', async e => {
    if (!confirm('¿Restablecer el one pager? Se borra todo el texto, también lo guardado, y no se puede deshacer.')) return;
    const boton = e.currentTarget;
    boton.disabled = true;
    try {
        const response = await fetch(URL_ONE_PAGER, { method: 'DELETE' });
        if (response.redirected) throw new Error('la sesión venció. Ingresá en otra pestaña y volvé a intentar.');
        const data = await response.json();
        if (!data.success) throw new Error(data.error || 'error desconocido');
        cambios = false;
        window.location.reload();
    } catch (error) {
        alert('No se pudo restablecer: ' + error.message);
        boton.disabled = false;
    }
});

window.addEventListener('beforeunload', e => {
    if (cambios) e.preventDefault();
});
