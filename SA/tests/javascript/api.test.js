const fs = require('fs');
const path = require('path');

const INIT_SQL = path.join(__dirname, '../../../RAI/backend/db/init.sql');
const PASSWORD = 'geslo123';

// pravi Postgres v pomnilniku, da testi preverijo tudi SQL
let mock_pg;
jest.mock('../../../RAI/backend/db', () => ({
	query: (sql, params) => mock_pg.query(sql, params),
	withTransaction: (fn) => mock_pg.transaction(fn),
}));

process.env.SCRAPER_TOKEN = 'testni-zeton';

const app = require('../../../RAI/backend/app');
const { processMessage } = require('../../../RAI/backend/mqtt/client');
const { DISCONNECT_GRACE_MS } = require('../../../RAI/backend/mqtt/handlers/workoutHandler');

let server;
let base_url;
let ana;
let bor;

// Pošlje JSON zahtevek in vrne status ter telo odgovora.
async function api(method, url, { token, body, headers = {} } = {})
{
	const auth     = token ? { Authorization: `Bearer ${token}` } : {};
	const response = await fetch(`${base_url}${url}`, {
		method,
		headers: { 'Content-Type': 'application/json', ...auth, ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return { status: response.status, data: await response.json() };
}

// Registrira in prijavi uporabnika; vrne njegov ID in žetona.
async function createUser(username)
{
	await api('POST', '/api/auth/register', { body: { ime: username, priimek: 'Test', username, email: `${username}@test.si`, geslo: PASSWORD } });
	const { data } = await api('POST', '/api/auth/login', { body: { identifier: username, geslo: PASSWORD } });
	return { id: data.user.id, token: data.token, mqtt_token: data.mqtt_token };
}

// Začne trening in premakne njegov začetek v preteklost.
async function startWorkout(user, minutes_ago)
{
	const { data } = await api('POST', '/api/workouts/start', { token: user.token, body: { vrsta_workouta: 'tek' } });
	await mock_pg.query(`UPDATE treningi SET zacetek_vadbe = zacetek_vadbe - $1 * INTERVAL '1 minute' WHERE id = $2`, [minutes_ago, data.workout.id]);
	return data.workout.id;
}

// Shrani GPS točko, zabeleženo pred podanim številom minut.
async function addLocation(workout_id, latitude, longitude, minutes_ago)
{
	await mock_pg.query(
		`INSERT INTO lokacije_treninga (trening_id, latitude, longitude, cas_zapisa)
		VALUES ($1, $2, $3, (NOW() AT TIME ZONE 'Europe/Ljubljana') - $4 * INTERVAL '1 minute')`,
		[workout_id, latitude, longitude, minutes_ago]
	);
}

// Vrne skupni XP uporabnika iz baze.
async function totalXp(user)
{
	const result = await mock_pg.query('SELECT skupni_xp FROM uporabniki WHERE id = $1', [user.id]);
	return result.rows[0].skupni_xp;
}

// Vrne trening iz baze.
async function getWorkout(id)
{
	const result = await mock_pg.query('SELECT * FROM treningi WHERE id = $1', [id]);
	return result.rows[0];
}

beforeAll(async () =>
{
	for (const method of ['log', 'warn', 'error']) { jest.spyOn(console, method).mockImplementation(() => {}); }

	const { PGlite } = require('@electric-sql/pglite');
	mock_pg          = new PGlite();
	await mock_pg.exec(fs.readFileSync(INIT_SQL, 'utf8'));

	await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
	base_url = `http://127.0.0.1:${server.address().port}`;

	ana = await createUser('ana');
	bor = await createUser('bor');
}, 30000);

afterAll(async () =>
{
	await new Promise((resolve) => { server.close(resolve); });
	await mock_pg.close();
});

describe('dostop', () =>
{
	it('zavrne zahtevek brez žetona in z MQTT žetonom', async () =>
	{
		expect((await api('GET', `/api/users/profile/${ana.id}`)).status).toBe(401);
		expect((await api('GET', `/api/users/profile/${ana.id}`, { token: ana.mqtt_token })).status).toBe(401);
		expect((await api('POST', '/api/auth/face-enroll', { body: { uporabnikId: ana.id } })).status).toBe(401);
	});

	it('dovoli samo lastne podatke', async () =>
	{
		expect((await api('GET', `/api/users/profile/${ana.id}`, { token: ana.token })).status).toBe(200);
		expect((await api('GET', `/api/users/profile/${ana.id}`, { token: bor.token })).status).toBe(403);
		expect((await api('GET', `/api/workouts/user/${ana.id}`, { token: bor.token })).status).toBe(403);
	});

	it('ne dovoli tujega treninga', async () =>
	{
		const id = await startWorkout(ana, 0);
		expect((await api('GET', `/api/workouts/${id}/coordinates`, { token: bor.token })).status).toBe(404);
		expect((await api('POST', '/api/workouts/stop', { token: bor.token, body: { trening_id: id } })).status).toBe(404);
		expect((await api('DELETE', `/api/workouts/${id}`, { token: bor.token })).status).toBe(404);
		expect((await getWorkout(id)).status_treninga).toBe('v_teku');
	});

	it('zavrne nalaganje datoteke, ki ni dovoljena slika', async () =>
	{
		const form = new FormData();
		form.append('profilePicture', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'x.html');
		const response = await fetch(`${base_url}/api/users/profile/${ana.id}/avatar`, { method: 'POST', headers: { Authorization: `Bearer ${ana.token}` }, body: form });
		expect(response.status).toBe(400);
	});
});

describe('skupine', () =>
{
	it('lestvico vidijo samo člani, skupino izbriše samo lastnik', async () =>
	{
		const { data: group } = await api('POST', '/api/users/skupina/ustvari', { token: ana.token, body: { imeSkupine: 'Tekači' } });
		const leaderboard     = `/api/skupina/${group.skupinaId}/leaderboard`;

		expect((await api('GET', leaderboard, { token: bor.token })).status).toBe(403);
		expect((await api('POST', '/api/users/skupina/pridruzi-se', { token: bor.token, body: { koda: group.koda } })).status).toBe(200);
		expect((await api('GET', leaderboard, { token: bor.token })).data.clani).toHaveLength(2);
		expect((await api('GET', `/api/users${leaderboard.slice(4)}`, { token: bor.token })).status).toBe(200);

		expect((await api('DELETE', `/api/users/skupina/${group.skupinaId}/izbrisi`, { token: bor.token })).status).toBe(403);
		expect((await api('DELETE', `/api/users/skupina/${group.skupinaId}/izbrisi`, { token: ana.token })).status).toBe(200);
	});
});

describe('XP', () =>
{
	it('upošteva čas in razdaljo ter trening zaključi samo enkrat', async () =>
	{
		const before = await totalXp(ana);
		const id     = await startWorkout(ana, 10);
		const body   = { trening_id: id, razdalja_km: 1 };

		const first = await api('POST', '/api/workouts/stop', { token: ana.token, body });
		expect(first.data.workout.izracunani_xp).toBe(200);
		expect((await api('POST', '/api/workouts/stop', { token: ana.token, body })).status).toBe(409);
		expect(await totalXp(ana)).toBe(before + 200);

		expect((await api('DELETE', `/api/workouts/${id}`, { token: ana.token })).status).toBe(200);
		expect(await totalXp(ana)).toBe(before);
	});

	it('doda vremenski bonus samo ob bližnji postaji', async () =>
	{
		const stations = [
			{ viri_ime: 'ARSO', tip_vira: 'vreme', podatki_json: {}, lat: 46.55, lng: 15.64, kraj: 'Maribor', ekstremno_vreme: true },
			{ viri_ime: 'ARSO', tip_vira: 'vreme', podatki_json: {}, lat: null, lng: null, kraj: 'Brez lokacije', ekstremno_vreme: false },
		];
		expect((await api('POST', '/api/zunanji-viri/bulk', { body: stations })).status).toBe(401);
		expect((await api('POST', '/api/zunanji-viri/bulk', { body: stations, headers: { 'X-Scraper-Token': 'testni-zeton' } })).status).toBe(200);

		const near = await startWorkout(ana, 10);
		await addLocation(near, 46.55, 15.65, 0);
		expect((await api('POST', '/api/workouts/stop', { token: ana.token, body: { trening_id: near, razdalja_km: 1 } })).data.workout.izracunani_xp).toBe(300);

		const far = await startWorkout(ana, 10);
		await addLocation(far, 46.05, 14.5, 0);
		expect((await api('POST', '/api/workouts/stop', { token: ana.token, body: { trening_id: far, razdalja_km: 1 } })).data.workout.izracunani_xp).toBe(200);
	});

	it('ob napaki pri posodobitvi vremena ohrani stare podatke', async () =>
	{
		const invalid = [{ viri_ime: null, tip_vira: 'vreme', podatki_json: {} }];
		expect((await api('POST', '/api/zunanji-viri/bulk', { body: invalid, headers: { 'X-Scraper-Token': 'testni-zeton' } })).status).toBe(500);
		expect((await api('GET', '/api/zunanji-viri')).data).toHaveLength(2);
	});
});

describe('MQTT', () =>
{
	let io;

	beforeEach(() =>
	{
		io    = { emit: jest.fn() };
		io.to = jest.fn(() => io);
	});

	// Obdela MQTT sporočilo uporabnika.
	const send = (topic, payload) => processMessage(io, `app/workouts/${topic}`, Buffer.from(JSON.stringify(payload)));

	it('uporabnika določi žeton in ne vsebina sporočila', async () =>
	{
		await send('start', { uporabnik_id: ana.id, vrsta_workouta: 'hoja' });
		expect(io.emit).not.toHaveBeenCalled();

		await send('start', { token: bor.mqtt_token, uporabnik_id: ana.id, vrsta_workouta: 'hoja' });
		const { rows } = await mock_pg.query(`SELECT uporabnik_id FROM treningi WHERE vrsta_workouta = 'hoja'`);
		expect(rows).toEqual([{ uporabnik_id: bor.id }]);
		expect(JSON.stringify(io.emit.mock.calls)).not.toContain(bor.mqtt_token);
	});

	it('po izpadu počaka in trening zaključi z razdaljo iz GPS točk', async () =>
	{
		const id = await startWorkout(bor, 20);
		await addLocation(id, 46, 15, 15);
		await addLocation(id, 46.01, 15, 10);

		const set_timeout = jest.spyOn(global, 'setTimeout');
		await send('stop', { token: bor.mqtt_token, status: 'izpad_povezave' });
		const [finish] = set_timeout.mock.calls.find(([, delay]) => delay === DISCONNECT_GRACE_MS);
		set_timeout.mockRestore();
		expect((await getWorkout(id)).status_treninga).toBe('v_teku');

		await finish();
		const workout = await getWorkout(id);
		expect(workout.status_treninga).toBe('zakljuceno');
		expect(workout.razdalja_km).toBeCloseTo(1.112, 2);
		// 10 minut do zadnje točke + 1,112 km teka
		expect(workout.skupne_tocke).toBe(211);
	});

	it('nov trening zaključi starega in lokacije pripiše novemu', async () =>
	{
		const old_id = await startWorkout(bor, 60);
		await send('start', { token: bor.mqtt_token, vrsta_workouta: 'tek' });
		await send('location', { token: bor.mqtt_token, latitude: 46, longitude: 15 });

		expect(await getWorkout(old_id)).toMatchObject({ status_treninga: 'zakljuceno', skupne_tocke: 0 });
		const { rows } = await mock_pg.query('SELECT trening_id FROM lokacije_treninga ORDER BY id DESC LIMIT 1');
		expect(rows[0].trening_id).toBeGreaterThan(old_id);
	});
});
