import express from 'express';
import { auth } from '../middleware/auth.js';
import { getUsage, changeCreation, getUserCreations, getCreationById } from '../controller/userController.js';

const userRouter = express.Router();

userRouter.get('/get-user-creations', auth, getUserCreations);
userRouter.get('/get-creation/:id', auth, getCreationById);

userRouter.get('/usage', auth, getUsage);
userRouter.patch('/creations/:id', auth, changeCreation);
userRouter.delete('/creations/:id', auth, changeCreation);

export default userRouter;
