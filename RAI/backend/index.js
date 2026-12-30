require('dotenv').config({ path: require('path').resolve(__dirname, '.env') });

const http = require('http');
const cron = require('node-cron');
const { Server } = require('socket.io');
const app = require('./app');
const { startMqttClient } = require('./mqtt/client');
const { API_AUDIENCE, verifyToken } = require('./middleware/auth');
const zunanjiViriService = require('./services/zunanjiViriService');

const PORT   = process.env.PORT || 3000;
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

// Zažene scraper in zabeleži rezultat; napaka ne ustavi strežnika.
async function runScraper()
{
	console.log('--- Avtomatski zagon scraperja (vsakih 10 min) ---');
	try
	{
		await zunanjiViriService.pokliciScraper();
		console.log('Avtomatski scraper uspešno zaključen.');
	}
	catch (err)
	{
		console.error('Napaka pri avtomatskem zagonu scraperja:', err.message);
	}
}

cron.schedule('*/10 * * * *', runScraper);

// WebSocket povezava zahteva isti žeton kot REST API
io.use((socket, next) =>
{
	const user_id = verifyToken(socket.handshake.auth?.token, API_AUDIENCE);
	if (!user_id) { return next(new Error('Prijava je potrebna.')); }

	socket.data.user_id = user_id;
	next();
});

io.on('connection', (socket) =>
{
	console.log(`WebSocket odjemalec povezan: ${socket.id}`);
	socket.join(`user_${socket.data.user_id}`);
});

startMqttClient(io);

server.listen(PORT, '0.0.0.0', () =>
{
	console.log(`Server deluje na vseh vmesnikih na portu: ${PORT}`);
	console.log(`Lokalno dostopen na: http://localhost:${PORT}`);
	runScraper();
});
