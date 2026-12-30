const { execFile } = require('child_process');
const path = require('path');
const db = require('../db');
const { scraper_token } = require('../middleware/auth');

const SCRAPER_PATH = path.join(__dirname, '..', '..', 'scraper', 'scraper.py');
const PYTHON_BIN   = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'py' : 'python3');

// Zažene scraper in vrne njegov izpis; zavrne, če se scraper konča z napako.
function pokliciScraper()
{
	const env = {
		...process.env,
		SCRAPER_TOKEN: scraper_token,
		SCRAPER_API_URL: `http://localhost:${process.env.PORT || 3000}/api/zunanji-viri/bulk`,
	};

	return new Promise((resolve, reject) =>
	{
		execFile(PYTHON_BIN, [SCRAPER_PATH], { env, timeout: 60000 }, (error, stdout, stderr) =>
		{
			if (error) { return reject(new Error(`${error.message}\n${stdout}${stderr}`.trim())); }
			resolve(stdout);
		});
	});
}

// Vrne vse shranjene zunanje vire.
async function getZunanjiViri()
{
	const result = await db.query(`SELECT id, viri_ime, tip_vira, lat, lng, kraj, ekstremno_vreme, podatki_json FROM zunanji_viri`);
	return result.rows;
}

// Zamenja vse zunanje vire v eni transakciji, da ob napaki ostanejo stari podatki.
async function posodobiVseVire(podatki)
{
	await db.withTransaction(async (client) =>
	{
		await client.query('TRUNCATE TABLE zunanji_viri RESTART IDENTITY');

		for (const p of podatki)
		{
			await client.query(
				'INSERT INTO zunanji_viri (viri_ime, tip_vira, podatki_json, lat, lng, kraj, ekstremno_vreme) VALUES ($1, $2, $3, $4, $5, $6, $7)',
				[p.viri_ime, p.tip_vira, JSON.stringify(p.podatki_json), p.lat, p.lng, p.kraj, p.ekstremno_vreme ?? false]
			);
		}
	});
	console.log(`Baza posodobljena: vstavljenih ${podatki.length} lokacij z vremenskimi bonusi.`);
}

module.exports = { pokliciScraper, getZunanjiViri, posodobiVseVire };
