const express = require('express');
const router = express.Router();
const configuracionController = require('../controllers/configuracionController');
const { requireAdmin } = require('../middleware/authJWT');

// Vistas
router.get('/', configuracionController.index);

// API
router.put('/clientes/:clienteId/color', requireAdmin, configuracionController.actualizarColor);

module.exports = router;
