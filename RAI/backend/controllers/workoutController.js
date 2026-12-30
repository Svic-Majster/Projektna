const workoutService = require('../services/workoutService');

exports.startWorkout = async (req, res) => {
    try {
        const workout = await workoutService.startWorkout({ ...req.body, uporabnik_id: req.user_id });

        res.status(201).json({
            message: 'Trening začet',
            workout,
        });
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({
            error: err.message || 'Napaka na strežniku',
        });
    }
};

exports.stopWorkout = async (req, res) => {
    try {
        const workout = await workoutService.stopWorkout({ trening_id: req.body?.trening_id, razdalja_km: req.body?.razdalja_km, uporabnik_id: req.user_id });

        res.json({
            message: 'Trening zaključen',
            workout,
        });
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({
            error: err.message || 'Napaka na strežniku',
        });
    }
};

exports.getUserWorkouts = async (req, res) => {
    try {
        const { uporabnikId } = req.params;
        const workouts = await workoutService.getUserWorkouts(uporabnikId);
        res.json(workouts);
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({
            error: err.message || 'Napaka na strežniku',
        });
    }
};

exports.deleteWorkout = async (req, res) => {
    try {
        const { id } = req.params;
        await workoutService.deleteWorkout(id, req.user_id);

        res.json({
            success: true,
            message: 'Trening uspešno odstranjen'
        });
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({
            error: err.message || 'Napaka na strežniku',
        });
    }
};

exports.getWorkoutCoordinates = async (req, res) => {
    try {
        const { id } = req.params;
        const coordinates = await workoutService.getWorkoutCoordinates(id, req.user_id);
        res.json(coordinates);
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({
            error: err.message || 'Napaka na strežniku',
        });
    }
};