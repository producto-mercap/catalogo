// Cuánto se aclara el fondo: de 0 (color original) a 1 (lo más suave)
const SUAVIDAD = 0.95;

/**
 * Estilo del tag de un cliente a partir de su color: el fondo se aclara (más cuanto más fuerte es el color)
 * y el texto es del mismo tono, muy oscuro.
 * @param {string|null} color - #RRGGBB
 * @returns {string} CSS para el atributo style, o '' si no hay un color válido (queda el gris del CSS)
 */
module.exports = (color) => {
    if (!/^#[0-9a-f]{6}$/i.test(color || '')) return '';

    const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    const max = Math.max(...rgb);
    const min = Math.min(...rgb);
    const intensidad = max - min;

    const blanco = SUAVIDAD * intensidad / (intensidad + 60);
    const fondo = rgb.map(canal => Math.round(canal + (255 - canal) * blanco));

    let tono = 0;
    if (intensidad) {
        const [r, g, b] = rgb;
        if (max === r) tono = ((g - b) / intensidad + 6) % 6;
        else if (max === g) tono = (b - r) / intensidad + 2;
        else tono = (r - g) / intensidad + 4;
    }
    const saturacion = intensidad ? intensidad / (255 - Math.abs(max + min - 255)) : 0;

    return `background: rgb(${fondo.join(', ')}); color: hsl(${Math.round(tono * 60)}, ${Math.round(saturacion * 75)}%, 22%);`;
};
