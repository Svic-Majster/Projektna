const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const TOKEN_TTL     = '30d';
const API_AUDIENCE  = 'api';
const MQTT_AUDIENCE = 'mqtt';

if (!process.env.JWT_SECRET) { console.warn('[AUTH] JWT_SECRET ni nastavljen: uporabljen je naključen ključ, zato prijave ne preživijo ponovnega zagona.'); }

const jwt_secret    = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const scraper_token = process.env.SCRAPER_TOKEN || crypto.randomBytes(32).toString('hex');

/*
 * Ustvari žetona za uporabnika.
 * MQTT žeton je ločen, ker potuje v sporočilih in ne sme odpirati REST API-ja.
 */
function createTokens(user_id)
{
	const subject = String(user_id);
	return {
		token: jwt.sign({}, jwt_secret, { subject, audience: API_AUDIENCE, expiresIn: TOKEN_TTL }),
		mqtt_token: jwt.sign({}, jwt_secret, { subject, audience: MQTT_AUDIENCE, expiresIn: TOKEN_TTL }),
	};
}

// Preveri žeton in vrne ID uporabnika ali null, če žeton ni veljaven.
function verifyToken(token, audience)
{
	try
	{
		const payload = jwt.verify(token, jwt_secret, { audience, algorithms: ['HS256'] });
		return Number(payload.sub);
	}
	catch
	{
		return null;
	}
}

// Zahteva veljaven Bearer žeton in nastavi req.user_id.
function requireAuth(req, res, next)
{
	const [scheme, token] = (req.headers.authorization || '').split(' ');
	const user_id         = scheme === 'Bearer' ? verifyToken(token, API_AUDIENCE) : null;

	if (!user_id) { return res.status(401).json({ error: 'Prijava je potrebna.' }); }

	req.user_id = user_id;
	next();
}

// Vrne middleware, ki dovoli dostop samo, če je parameter v poti ID prijavljenega uporabnika.
function requireSelf(param_name)
{
	return (req, res, next) =>
	{
		if (req.params[param_name] !== String(req.user_id)) { return res.status(403).json({ error: 'Dostop do podatkov drugega uporabnika ni dovoljen.' }); }
		next();
	};
}

// Dovoli dostop samo scraperju, ki pozna skupni žeton.
function requireScraper(req, res, next)
{
	const received = Buffer.from(req.headers['x-scraper-token'] || '');
	const expected = Buffer.from(scraper_token);

	if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) { return res.status(401).json({ error: 'Neveljaven žeton scraperja.' }); }
	next();
}

module.exports = {
	API_AUDIENCE,
	MQTT_AUDIENCE,
	scraper_token,
	createTokens,
	verifyToken,
	requireAuth,
	requireSelf,
	requireScraper,
};
