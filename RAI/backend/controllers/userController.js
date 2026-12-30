const db = require('../db');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const groupLeaderboardService = require('../services/groupLeaderboardService');

// dovoljene vrste slik; končnico določi strežnik, ne odjemalec
const IMAGE_EXTENSIONS = {
	'image/jpeg': '.jpg',
	'image/png': '.png',
	'image/webp': '.webp',
	'image/gif': '.gif',
};

const uploadDir = path.join(__dirname, '../uploads/profile-pictures');

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
		const ext = IMAGE_EXTENSIONS[file.mimetype];
        cb(null, `${req.params.id}-${Date.now()}${ext}`);
    },
});

exports.uploadProfilePictureMiddleware = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
		if (!Object.hasOwn(IMAGE_EXTENSIONS, file.mimetype))
		{
			const error      = new Error('Dovoljene so samo slike JPG, PNG, WebP in GIF.');
			error.statusCode = 400;
			return cb(error);
		}

        cb(null, true);
    },
});
// Profil uporabnika
exports.getProfile = async (req, res) => {
    try {
        const { id } = req.params;

        const result = await db.query(
            `SELECT 
                id,
                ime,
                priimek,
                username,
                email,
                skupni_xp,
                datum_registracije,
				profilna_slika
             FROM uporabniki
             WHERE id = $1`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Uporabnik ne obstaja' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Napaka na strežniku' });
    }
};

// Lestvica uporabnikov za vsako skupino
exports.getGroupLeaderboard = async (req, res) => {
    try {
        const { skupinaId } = req.params;

        const skupinaRes = await db.query(
            'SELECT ime_skupine, koda_za_pridruzitev, owner_id FROM skupine WHERE id = $1',
            [skupinaId]
        );

        if (skupinaRes.rows.length === 0) {
            return res.status(404).json({ error: 'Skupina ne obstaja.' });
        }

        const skupina = skupinaRes.rows[0];
		const clani   = await groupLeaderboardService.getLeaderboard(skupinaId);

		// koda za pridružitev je vidna samo članom
		if (!clani.some((clan) => clan.id === req.user_id)) { return res.status(403).json({ error: 'Niste član te skupine.' }); }

        res.json({
            ime_skupine: skupina.ime_skupine,
            koda_za_pridruzitev: skupina.koda_za_pridruzitev,
            owner_id: skupina.owner_id,
            clani
        });

    } catch (err) {
        console.error("Napaka pri pridobivanju skupinske lestvice:", err);
        res.status(500).json({ error: 'Napaka na strežniku pri nalaganju lestvice.' });
    }
};

// Posodobitev profila
exports.updateProfile = async (req, res) => {
    try {
        const { id } = req.params;
        const { ime, priimek, username } = req.body;

		if (!ime || !priimek || !username) { return res.status(400).json({ error: 'Manjkajo podatki' }); }

        const result = await db.query(
            `UPDATE uporabniki
             SET ime = $1,
                 priimek = $2,
                 username = $3
             WHERE id = $4
             RETURNING id, ime, priimek, username, email, skupni_xp`,
            [ime, priimek, username, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Uporabnik ne obstaja' });
        }

        res.json(result.rows[0]);
    } catch (err) {
		if (err.code === '23505') { return res.status(409).json({ error: 'Uporabniško ime že obstaja' }); }
        console.error(err);
        res.status(500).json({ error: 'Napaka na strežniku' });
    }
};

// Nalaganje profilne slike
exports.uploadProfilePicture = async (req, res) => {
    try {
        const { id } = req.params;

        if (!req.file) {
            return res.status(400).json({ error: 'Profilna slika ni bila poslana.' });
        }

        const profilnaSlika = `/uploads/profile-pictures/${req.file.filename}`;

        const result = await db.query(
            `UPDATE uporabniki
             SET profilna_slika = $1
             WHERE id = $2
             RETURNING id, ime, priimek, username, email, skupni_xp, profilna_slika`,
            [profilnaSlika, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Uporabnik ne obstaja' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Napaka pri nalaganju profilne slike:', err);
        res.status(500).json({ error: 'Napaka na strežniku pri nalaganju profilne slike.' });
    }
};
// zapustitev skupine
exports.leaveGroup = async (req, res) => {
    try {
        const { skupinaId } = req.params;
		const uporabnikId   = req.user_id;

        const result = await db.query(
            'DELETE FROM clani_skupine WHERE skupina_id = $1 AND uporabnik_id = $2',
            [skupinaId, uporabnikId]
        );

        if (result.rowCount > 0) {
            res.json({ message: 'Uspešno ste zapustili skupino' });
        } else {
            res.status(404).json({ error: 'Članstvo ni bilo najdeno' });
        }
    } catch (err) {
        console.error("SQL Napaka pri zapuščanju skupine:", err);
        res.status(500).json({ error: 'Napaka na strežniku' });
    }
};

// Izbris skupine; dovoljen samo lastniku
exports.deleteGroup = async (req, res) =>
{
	const { skupinaId } = req.params;

	const group = await db.query('SELECT owner_id FROM skupine WHERE id = $1', [skupinaId]);
	if (group.rows.length === 0) { return res.status(404).json({ error: 'Skupina ne obstaja.' }); }
	if (group.rows[0].owner_id !== req.user_id) { return res.status(403).json({ error: 'Niste lastnik te skupine, zato je ne morete izbrisati.' }); }

	// članstva se izbrišejo prek ON DELETE CASCADE
	await db.query('DELETE FROM skupine WHERE id = $1', [skupinaId]);
	res.json({ message: 'Skupina je bila uspešno izbrisana.' });
};

exports.joinGroup = async (req, res) => {
    try {
		const { koda }    = req.body;
		const uporabnikId = req.user_id;

        if (!koda) {
            return res.status(400).json({ error: 'Manjka koda skupine.' });
        }

        const groupCheck = await db.query(
            'SELECT * FROM skupine WHERE UPPER(TRIM(koda_za_pridruzitev)) = UPPER(TRIM($1))',
            [koda]
        );

        if (groupCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Skupina s to kodo ne obstaja.' });
        }

        const skupina = groupCheck.rows[0];

        try {
            await db.query(
                'INSERT INTO clani_skupine (skupina_id, uporabnik_id) VALUES ($1, $2)',
                [skupina.id, uporabnikId]
            );
            
            res.json({ 
                message: `Uspešno ste se pridružili skupini ${skupina.ime_skupine}!`, 
                skupinaId: skupina.id 
            });
        } catch (insertErr) {
            if (insertErr.code === '23505') {
                return res.status(400).json({ error: 'V tej skupini ste že pridruženi.' });
            }
            throw insertErr;
        }

    } catch (err) {
        console.error("Napaka pri pridruževanju skupini:", err);
        res.status(500).json({ error: 'Napaka na strežniku.' });
    }
};

exports.createGroup = async (req, res) => {
    try {
		const { imeSkupine } = req.body;
		const uporabnikId    = req.user_id;

        if (typeof imeSkupine !== 'string' || !imeSkupine.trim()) {
            return res.status(400).json({ error: 'Ime skupine je obvezno.' });
        }

        let koda = '';
        let isUnique = false;
        const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

        while (!isUnique) {
            koda = '';
            for (let i = 0; i < 6; i++) {
                koda += characters.charAt(Math.floor(Math.random() * characters.length));
            }

            const checkCode = await db.query('SELECT id FROM skupine WHERE koda_za_pridruzitev = $1', [koda]);
            if (checkCode.rows.length === 0) {
                isUnique = true;
            }
        }

        const novaSkupina = await db.query(
            'INSERT INTO skupine (ime_skupine, koda_za_pridruzitev, owner_id) VALUES ($1, $2, $3) RETURNING *',
            [imeSkupine.trim(), koda, uporabnikId]
        );

        const skupinaId = novaSkupina.rows[0].id;

        await db.query(
            'INSERT INTO clani_skupine (skupina_id, uporabnik_id) VALUES ($1, $2)',
            [skupinaId, uporabnikId]
        );

        res.status(201).json({
            message: `Skupina "${imeSkupine}" je bila uspešno ustvarjena! Vi ste lastnik skupine.`,
            skupinaId: skupinaId,
            koda: koda
        });

    } catch (err) {
        console.error("Napaka pri ustvarjanju skupine:", err);
        res.status(500).json({ error: 'Napaka na strežniku pri ustvarjanju skupine.' });
    }
};

exports.getUserGroups = async (req, res) => {
    try {
        const { uporabnikId } = req.params;
        
        const result = await db.query(
            `SELECT s.id, s.ime_skupine, s.koda_za_pridruzitev, s.owner_id 
             FROM skupine s
             JOIN clani_skupine cs ON s.id = cs.skupina_id
             WHERE cs.uporabnik_id = $1`,
            [uporabnikId]
        );
        
        res.json(result.rows);
    } catch (err) {
        console.error("Napaka v userController (getUserGroups):", err);
        res.status(500).json({ error: 'Napaka na strežniku pri pridobivanju skupin.' });
    }
};

exports.getDashboardStats = async (req, res) => {
    try {
        const { id } = req.params;

        const result = await db.query(`
            SELECT
                COUNT(*)::int AS skupaj_treningov,
                COALESCE(SUM(razdalja_km), 0) AS skupaj_km,
                COALESCE(AVG(razdalja_km), 0) AS povprecna_razdalja,
                COALESCE(SUM(skupne_tocke), 0) AS skupaj_xp,
                COALESCE(AVG(skupne_tocke), 0) AS povprecen_xp,
                COALESCE(AVG(EXTRACT(EPOCH FROM (konec_vadbe - zacetek_vadbe)) / 60), 0) AS povprecna_dolzina_min,
                COUNT(*) FILTER (WHERE vrsta_workouta = 'tek')::int AS treningi_tek,
                COUNT(*) FILTER (WHERE vrsta_workouta = 'kolesarjenje')::int AS treningi_kolesarjenje,
                COUNT(*) FILTER (WHERE vrsta_workouta = 'hoja')::int AS treningi_hoja
            FROM treningi
            WHERE uporabnik_id = $1
        `, [id]);

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Napaka na strežniku' });
    }
};