const express = require('express');
const router = express.Router();
const zunanjiViriService = require('../services/zunanjiViriService');
const { requireScraper } = require('../middleware/auth');

router.get('/', async (req, res) => {
    const lokacije = await zunanjiViriService.getZunanjiViri();
    res.json(lokacije);
});

router.post('/bulk', requireScraper, async (req, res) => {
	if (!Array.isArray(req.body)) { return res.status(400).json({ error: 'Pričakovan je seznam virov.' }); }

    try {
        await zunanjiViriService.posodobiVseVire(req.body);
        res.status(200).json({ status: 'uspeh' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;