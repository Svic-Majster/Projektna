const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { requireAuth, requireSelf } = require('../middleware/auth');

router.use(requireAuth);

// Profil uporabnika
router.get('/profile/:id', requireSelf('id'), userController.getProfile);
router.put('/profile/:id', requireSelf('id'), userController.updateProfile);
router.post('/profile/:id/avatar', requireSelf('id'), userController.uploadProfilePictureMiddleware.single('profilePicture'), userController.uploadProfilePicture);
router.get('/dashboard/:id', requireSelf('id'), userController.getDashboardStats);

// Skupine
router.get('/uporabnik/:uporabnikId/skupine', requireSelf('uporabnikId'), userController.getUserGroups);
router.get('/skupina/:skupinaId/leaderboard', userController.getGroupLeaderboard);
router.post('/skupina/pridruzi-se', userController.joinGroup);
router.post('/skupina/ustvari', userController.createGroup);
router.delete('/skupina/:skupinaId/zapusti', userController.leaveGroup);
router.delete('/skupina/:skupinaId/izbrisi', userController.deleteGroup);

module.exports = router;
