const express = require('express');
const router = express.Router();
const workoutController = require('../controllers/workoutController.js');
const { requireAuth, requireSelf } = require('../middleware/auth');

router.use(requireAuth);

// Začetek treninga
router.post('/start', workoutController.startWorkout);

// Zaključek treninga
router.post('/stop', workoutController.stopWorkout);

// Pridobivanje treningov uporabnika
router.get('/user/:uporabnikId', requireSelf('uporabnikId'), workoutController.getUserWorkouts);

// Izbris treninga preko controllerja
router.delete('/:id', workoutController.deleteWorkout);

// Pridobivanje GPS za trening
router.get('/:id/coordinates', workoutController.getWorkoutCoordinates);

module.exports = router;