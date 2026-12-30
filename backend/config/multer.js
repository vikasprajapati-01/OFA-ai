import multer from 'multer';

export const upload = field => multer({
    storage: multer.diskStorage({}),
    limits: { fileSize: (process.env.VERCEL || process.env.NODE_ENV === 'production' ? 4 : field === 'resume' ? 5 : 10) * 1024 * 1024,
        files: 1, fields: 1, fieldSize: 400, parts: 2 }
}).single(field);
