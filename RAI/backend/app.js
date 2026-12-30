const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const db = require('./db');
const { requireAuth } = require('./middleware/auth');
const userController = require('./controllers/userController');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
	setHeaders: (res) => { res.setHeader('X-Content-Type-Options', 'nosniff'); },
}));
app.use('/src', express.static(path.join(__dirname, '../frontend/src')));
app.use(express.static(path.join(__dirname, '../frontend/public')));

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/workouts', require('./routes/workoutRoutes'));
app.use('/api/zunanji-viri', require('./routes/zunanjiViriRoutes'));
app.get('/api/skupina/:skupinaId/leaderboard', requireAuth, userController.getGroupLeaderboard);

app.get('/api/health', async (req, res) =>
{
	try
	{
		const result = await db.query('SELECT NOW()');
		res.json({
			status: 'vse ok',
			db_time: result.rows[0].now,
			sporocilo: 'Povezava z Docker bazo deluje!',
		});
	}
	catch (err)
	{
		console.error(err);
		res.status(500).json({ error: 'Baza ne odgovarja', details: err.message });
	}
});

// Napake pri nalaganju datotek in neveljaven JSON vrne kot JSON namesto HTML strani.
app.use((err, req, res, next) =>
{
	if (res.headersSent) { return next(err); }

	const status = err instanceof multer.MulterError ? 400 : (err.statusCode || 500);
	if (status >= 500) { console.error(err); }
	res.status(status).json({ error: status >= 500 ? 'Napaka na strežniku' : err.message });
});

module.exports = app;
