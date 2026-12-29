// Paleta de colores suaves para el tag de cada cliente (se usan con texto oscuro): tres tonos por familia
const FAMILIAS = {
    'Rojo': ['#FFCDD2', '#FFB3BA', '#F5A3A3'],
    'Coral': ['#FFD8CC', '#FFC1AB', '#FFAB91'],
    'Naranja': ['#FFF3E0', '#FFDFBA', '#FFCC80'],
    'Ámbar': ['#FFE0B2', '#FFE082', '#FFD54F'],
    'Amarillo': ['#FFF9C4', '#FFF59D', '#FFF066'],
    'Lima': ['#F0F4C3', '#DCEDC8', '#DCE775'],
    'Verde': ['#E8F5E9', '#BAFFC9', '#A5D6A7'],
    'Turquesa': ['#E0F2F1', '#B2DFDB', '#80CBC4'],
    'Celeste': ['#B2EBF2', '#B4E4FF', '#80DEEA'],
    'Azul': ['#C7CEEA', '#90CAF9', '#A3B1E8'],
    'Violeta': ['#D1C4E9', '#E1BEE7', '#C9A7E8'],
    'Rosa': ['#FCE4EC', '#F8BBD0', '#F79ABF'],
    'Marrón': ['#EBE3DF', '#D7CCC8', '#C4B0A9'],
    'Gris': ['#CFD8DC', '#B0BEC5', '#BDBDBD']
};

module.exports = Object.entries(FAMILIAS).flatMap(([familia, colores]) =>
    colores.map((color, i) => ({ color, nombre: `${familia} ${i + 1}` }))
);
