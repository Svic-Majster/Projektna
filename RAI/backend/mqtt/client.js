const mqtt = require('mqtt');
const { handleWorkoutTopic } = require('./handlers/workoutHandler');
const { MQTT_AUDIENCE, verifyToken } = require('../middleware/auth');

const MQTT_URL      = process.env.MQTT_URL || 'mqtt://localhost:1883';
const MQTT_USER     = process.env.MQTT_USER;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD;

// uporabniki, ki trenutno trenirajo
const active_users = new Set();

/*
 * Preveri žeton v sporočilu in obdela trening.
 * Uporabnika določi žeton, ne uporabnik_id iz sporočila.
 */
async function processMessage(io, topic, message)
{
	let payload;
	try
	{
		payload = JSON.parse(message.toString());
	}
	catch
	{
		console.warn(`[MQTT] Sporočilo na [${topic}] ni veljaven JSON.`);
		return;
	}

	// žeton se ne sme posredovati naprej
	const { token, ...data } = payload ?? {};
	const user_id            = verifyToken(token, MQTT_AUDIENCE);
	if (!user_id)
	{
		console.warn(`[MQTT] Sporočilo na [${topic}] nima veljavnega žetona.`);
		return;
	}
	data.uporabnik_id = user_id;

	await handleWorkoutTopic(topic, data);

	if (topic.endsWith('stop')) { active_users.delete(user_id); }
	else { active_users.add(user_id); }

	io.emit('global-active-count', { count: active_users.size });
	io.to(`user_${user_id}`).emit('mqtt-device-update', {
		topic,
		data,
		timestamp: new Date().toISOString(),
	});
}

// Poveže se z brokerjem in posluša sporočila o treningih.
function startMqttClient(io)
{
	const client = mqtt.connect(MQTT_URL, {
		username: MQTT_USER,
		password: MQTT_PASSWORD,
		reconnectPeriod: 5000,
	});

	// sporočila obdelujemo po vrsti, da lokacija ne prehiti začetka treninga
	let queue = Promise.resolve();

	client.on('connect', () =>
	{
		console.log('MQTT povezan');

		client.subscribe(['app/workouts/start', 'app/workouts/stop', 'app/workouts/location'], (err) =>
		{
			if (err) { console.error('Napaka pri subscribe:', err.message); }
			else { console.log('MQTT topici prijavljeni (start, stop, location)'); }
		});
	});

	client.on('message', (topic, message) =>
	{
		queue = queue.then(() => processMessage(io, topic, message)).catch((err) => { console.error('MQTT napaka pri obdelavi:', err.message); });
	});

	client.on('error', (err) => { console.error('MQTT error:', err.message); });

	return client;
}

module.exports = {
	processMessage,
	startMqttClient,
};
