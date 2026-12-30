const db = require('../db');

const EARTH_RADIUS_KM   = 6371;
const WEATHER_RADIUS_KM = 10;
const WEATHER_BONUS     = 1.5;
const XP_PER_MINUTE     = 10;

// XP na 100 m za posamezno vrsto treninga
const XP_PER_100M = { tek: 10, hoja: 6, kolesarjenje: 3 };

// Ustvari napako s HTTP statusom, ki ga uporabi kontroler.
function createError(message, status_code)
{
	const error      = new Error(message);
	error.statusCode = status_code;
	return error;
}

// Vrne razdaljo v km med dvema GPS točkama (haversine).
function distanceKm(from, to)
{
	const to_rad = Math.PI / 180;
	const d_lat  = (to.latitude - from.latitude) * to_rad;
	const d_lng  = (to.longitude - from.longitude) * to_rad;
	const a      = Math.sin(d_lat / 2) ** 2 + Math.cos(from.latitude * to_rad) * Math.cos(to.latitude * to_rad) * Math.sin(d_lng / 2) ** 2;
	return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Vrne skupno razdaljo v km po zaporednih GPS točkah.
function routeDistanceKm(points)
{
	let total = 0;
	for (let i = 1; i < points.length; i++) { total += distanceKm(points[i - 1], points[i]); }
	return total;
}

// Vrne true, če je najbližja vremenska postaja dovolj blizu in ima ekstremne razmere.
async function hasWeatherBonus(location)
{
	if (!location) { return false; }

	try
	{
		const result = await db.query(
			`SELECT lat, lng, ekstremno_vreme FROM zunanji_viri
			WHERE tip_vira = 'vreme' AND lat IS NOT NULL AND lng IS NOT NULL`
		);

		let nearest          = null;
		let nearest_distance = Infinity;
		for (const station of result.rows)
		{
			const distance = distanceKm(location, { latitude: Number(station.lat), longitude: Number(station.lng) });
			if (distance < nearest_distance)
			{
				nearest          = station;
				nearest_distance = distance;
			}
		}

		return nearest !== null && nearest_distance <= WEATHER_RADIUS_KM && nearest.ekstremno_vreme === true;
	}
	catch (err)
	{
		console.error('[XP BONUS ERROR] Napaka pri iskanju vremenske postaje:', err.message);
		return false;
	}
}

/*
 * Začne nov trening.
 * Morebiten star nedokončan trening najprej zaključi, da se lokacije ne pripišejo napačnemu.
 */
async function startWorkout({ uporabnik_id, vrsta_workouta })
{
	if (!uporabnik_id || !vrsta_workouta) { throw createError('Manjkata uporabnik_id ali vrsta_workouta', 400); }
	if (!Object.hasOwn(XP_PER_100M, vrsta_workouta)) { throw createError('Neznana vrsta treninga', 400); }

	await finishInterruptedWorkouts(uporabnik_id);

	const result = await db.query(
		`INSERT INTO treningi (uporabnik_id, vrsta_workouta, zacetek_vadbe, status_treninga)
		VALUES ($1, $2, NOW() AT TIME ZONE 'Europe/Ljubljana', 'v_teku')
		RETURNING *`,
		[uporabnik_id, vrsta_workouta]
	);

	return result.rows[0];
}

/*
XP SISTEM:

Pravila točkovanja:
1 min = 10xp
Tek = 10 XP / 100m (100 na km) (faktor 10)
Hoja =  6 XP / 100m (60 na km) (faktor 6)
Kolesarjenje = 3 XP / 100m (30 na km) (faktor 3)

ENACBA:
xp = (((trajanje_sekunde/60) * 10) + ((razdalja_km * 10) * Faktor)) * vremenski bonus (1.5 ali 1)
zaokrozeno na celo st
*/

/*
 * Zaključi trening in uporabniku prišteje XP. Vsak trening se lahko zaključi samo enkrat.
 * Brez veljavne razdalje se ta izračuna iz shranjenih GPS točk.
 * Pri prekinjenem treningu je konec čas zadnje prejete lokacije.
 */
async function stopWorkout({ trening_id, uporabnik_id, razdalja_km, prekinjen = false })
{
	if (!trening_id) { throw createError('Manjka trening_id', 400); }

	const points         = await getWorkoutCoordinates(trening_id, uporabnik_id);
	const has_distance   = typeof razdalja_km === 'number' && Number.isFinite(razdalja_km) && razdalja_km >= 0;
	const final_distance = has_distance ? razdalja_km : routeDistanceKm(points);
	const weather_bonus  = await hasWeatherBonus(points.at(-1));

	return db.withTransaction(async (client) =>
	{
		// trajanje računa baza, zato ni odvisno od časovnega pasu strežnika
		const workout_info = await client.query(
			`SELECT vrsta_workouta, status_treninga, k.konec::text AS konec,
				EXTRACT(EPOCH FROM (k.konec - t.zacetek_vadbe))::float AS trajanje_sekunde
			FROM treningi t
			CROSS JOIN LATERAL (
				SELECT GREATEST(t.zacetek_vadbe, CASE
					WHEN $3::boolean THEN (SELECT MAX(l.cas_zapisa) FROM lokacije_treninga l WHERE l.trening_id = t.id)
					ELSE NOW() AT TIME ZONE 'Europe/Ljubljana'
				END) AS konec
			) k
			WHERE t.id = $1 AND t.uporabnik_id = $2
			FOR UPDATE OF t`,
			[trening_id, uporabnik_id, prekinjen]
		);

		const workout = workout_info.rows[0];
		if (!workout) { throw createError('Trening ne obstaja', 404); }
		if (workout.status_treninga !== 'v_teku') { throw createError('Trening je že zaključen', 409); }

		const minutes  = workout.trajanje_sekunde / 60;
		const base_xp  = minutes * XP_PER_MINUTE + final_distance * 10 * XP_PER_100M[workout.vrsta_workouta];
		const total_xp = Math.round(base_xp * (weather_bonus ? WEATHER_BONUS : 1));

		console.log(`[XP IZRAČUN] Čas: ${minutes.toFixed(1)} min, Razdalja: ${final_distance.toFixed(3)} km, vremenski bonus: ${weather_bonus}. Skupaj: ${total_xp} XP`);

		const result = await client.query(
			`UPDATE treningi
			SET konec_vadbe = $2::timestamp,
				status_treninga = 'zakljuceno',
				razdalja_km = $3,
				skupne_tocke = $4,
				vremenski_bonus = $5
			WHERE id = $1
			RETURNING *`,
			[trening_id, workout.konec, final_distance, total_xp, weather_bonus]
		);
		await client.query('UPDATE uporabniki SET skupni_xp = skupni_xp + $1 WHERE id = $2', [total_xp, uporabnik_id]);

		return { ...result.rows[0], izracunani_xp: total_xp };
	});
}

// Vrne ID zadnjega aktivnega treninga uporabnika ali null.
async function getActiveWorkoutId(uporabnik_id)
{
	const result = await db.query(
		`SELECT id FROM treningi WHERE uporabnik_id = $1 AND status_treninga = 'v_teku' ORDER BY id DESC LIMIT 1`,
		[uporabnik_id]
	);
	return result.rows[0]?.id ?? null;
}

// Zaključi vse nedokončane treninge uporabnika na podlagi shranjenih GPS točk.
async function finishInterruptedWorkouts(uporabnik_id)
{
	const active = await db.query(`SELECT id FROM treningi WHERE uporabnik_id = $1 AND status_treninga = 'v_teku'`, [uporabnik_id]);
	for (const { id } of active.rows) { await stopWorkout({ trening_id: id, uporabnik_id, prekinjen: true }); }
}

// Vrne vse treninge uporabnika, najnovejše najprej.
async function getUserWorkouts(uporabnikId)
{
	const result = await db.query(
		`SELECT
		id,
		uporabnik_id,
		vrsta_workouta,
		status_treninga,
		skupne_tocke,
		razdalja_km,
		vremenski_bonus,
		zacetek_vadbe,
		konec_vadbe
		FROM treningi
		WHERE uporabnik_id = $1
		ORDER BY zacetek_vadbe DESC`,
		[uporabnikId]
	);

	return result.rows;
}

// Izbriše trening uporabnika in odšteje njegov XP.
async function deleteWorkout(id, uporabnik_id)
{
	return db.withTransaction(async (client) =>
	{
		const deleted = await client.query('DELETE FROM treningi WHERE id = $1 AND uporabnik_id = $2 RETURNING skupne_tocke', [id, uporabnik_id]);
		if (deleted.rows.length === 0) { throw createError('Trening ne obstaja', 404); }

		await client.query('UPDATE uporabniki SET skupni_xp = GREATEST(0, skupni_xp - $1) WHERE id = $2', [deleted.rows[0].skupne_tocke || 0, uporabnik_id]);
		return { success: true };
	});
}

// Vrne GPS točke treninga po vrsti; trening mora pripadati uporabniku.
async function getWorkoutCoordinates(treningId, uporabnik_id)
{
	const owned = await db.query('SELECT id FROM treningi WHERE id = $1 AND uporabnik_id = $2', [treningId, uporabnik_id]);
	if (owned.rows.length === 0) { throw createError('Trening ne obstaja', 404); }

	const result = await db.query(
		`SELECT latitude, longitude, cas_zapisa
		FROM lokacije_treninga
		WHERE trening_id = $1
		ORDER BY id ASC`,
		[treningId]
	);

	return result.rows;
}

module.exports = {
	startWorkout,
	stopWorkout,
	getActiveWorkoutId,
	finishInterruptedWorkouts,
	getUserWorkouts,
	deleteWorkout,
	getWorkoutCoordinates,
};
