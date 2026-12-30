const workoutService = require('../../services/workoutService');
const db = require('../../db');

const DISCONNECT_GRACE_MS = 5 * 60 * 1000;

// časovniki za zaključek treninga po izpadu povezave (uporabnik_id -> časovnik)
const disconnect_timers = new Map();

// Prekliče čakajoč samodejni zaključek, ker se je uporabnik spet oglasil.
function cancelDisconnectTimer(uporabnik_id)
{
	clearTimeout(disconnect_timers.get(uporabnik_id));
	disconnect_timers.delete(uporabnik_id);
}

// Po izpadu povezave počaka na vrnitev naprave, nato trening zaključi z GPS podatki.
function scheduleDisconnectFinish(uporabnik_id)
{
	cancelDisconnectTimer(uporabnik_id);

	const timer = setTimeout(async () =>
	{
		disconnect_timers.delete(uporabnik_id);
		try
		{
			await workoutService.finishInterruptedWorkouts(uporabnik_id);
		}
		catch (err)
		{
			console.error('[MQTT] Napaka pri zaključevanju prekinjenega treninga:', err.message);
		}
	}, DISCONNECT_GRACE_MS);
	timer.unref();
	disconnect_timers.set(uporabnik_id, timer);
}

// Shrani lokacijo k aktivnemu treningu uporabnika.
async function saveLocation({ uporabnik_id, latitude, longitude, hitrost })
{
	if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
	{
		console.warn(`[MQTT] Nepopolna lokacija uporabnika #${uporabnik_id}.`);
		return;
	}

	const trening_id = await workoutService.getActiveWorkoutId(uporabnik_id);
	if (!trening_id)
	{
		console.warn(`[MQTT] Lokacija zavrnjena. Uporabnik #${uporabnik_id} nima aktivnega treninga.`);
		return;
	}

	await db.query(
		`INSERT INTO lokacije_treninga (trening_id, latitude, longitude, hitrost, cas_zapisa)
		VALUES ($1, $2, $3, $4, NOW() AT TIME ZONE 'Europe/Ljubljana')`,
		[trening_id, latitude, longitude, hitrost || 0]
	);
}

// Zaključi aktivni trening uporabnika.
async function stopActiveWorkout({ uporabnik_id, razdalja_km })
{
	const trening_id = await workoutService.getActiveWorkoutId(uporabnik_id);
	if (!trening_id)
	{
		console.warn(`[MQTT] Ni aktivnega treninga (v_teku) za uporabnika #${uporabnik_id}`);
		return;
	}

	const workout = await workoutService.stopWorkout({ trening_id, uporabnik_id, razdalja_km });
	console.log(`[MQTT] Trening uspešno zaključen v bazi. ID: ${workout.id}, Razdalja: ${workout.razdalja_km} km`);
}

// Obdela sporočilo o treningu. payload.uporabnik_id mora biti že preverjen.
async function handleWorkoutTopic(topic, payload)
{
	console.log(`[MQTT] Prejeto sporočilo na topiku [${topic}]`);
	const { uporabnik_id } = payload;

	if (topic === 'app/workouts/stop' && payload.status === 'izpad_povezave')
	{
		console.log(`[MQTT LWT] Zaznan nepričakovan izpad naprave za uporabnika #${uporabnik_id}!`);
		scheduleDisconnectFinish(uporabnik_id);
		return;
	}

	cancelDisconnectTimer(uporabnik_id);

	switch (topic)
	{
		case 'app/workouts/start':
			await workoutService.startWorkout(payload);
			break;
		case 'app/workouts/stop':
			await stopActiveWorkout(payload);
			break;
		case 'app/workouts/location':
			await saveLocation(payload);
			break;
		default:
			console.log(`[MQTT] Prejet neznan topik: ${topic}`);
			break;
	}
}

module.exports = {
	DISCONNECT_GRACE_MS,
	handleWorkoutTopic,
};
