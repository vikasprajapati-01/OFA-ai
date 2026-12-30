import { v2 as cloudinary } from 'cloudinary';
import { createReadStream } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import axios from 'axios';
import { lab, log } from '../config/runtime.js';
import { getAiText } from '../services/aiText.js';
import { generate, reject, validPrompt } from '../services/operations.js';

const FAKE_PNG_BASE64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function createImage(prompt, req) {
    if (lab) {
        await wait(Number(process.env.FAKE_IMAGE_DELAY_MS ?? 2000));
        await wait(Number(process.env.FAKE_UPLOAD_DELAY_MS ?? 500));
        return FAKE_PNG_BASE64;
    }
    const form = new FormData();
    form.append('prompt', prompt);
    req.stage = 'clipdrop';
    const { data, headers } = await axios.post('https://clipdrop-api.co/text-to-image/v1', form, {
        headers: { 'x-api-key': process.env.CLIPDROP_API_KEY },
        timeout: 60000, signal: AbortSignal.timeout(65000), maxRedirects: 0,
        responseType: 'arraybuffer', maxContentLength: 12 * 1024 * 1024
    });
    if (headers['content-type']?.split(';')[0] !== 'image/png' || !signatures['image/png'](data))
        throw Error('Expected PNG');
    req.stage = 'cloudinary_upload';
    return new Promise((resolve, rejectUpload) => {
        cloudinary.uploader.upload_stream({ timeout: 45000, disable_promises: true }, (err, image) =>
            err ? rejectUpload(err) : resolve(image?.secure_url)).on('error', rejectUpload).end(data);
    });
}

function fromPrompt(kind, provider) {
    return async (req, res) => {
        const prompt = req.body?.prompt;
        if (!validPrompt(prompt)) throw reject(400, 'Enter a prompt of 1 to 4000 characters.');
        if (kind === 'image' && prompt.length > 1000) throw reject(400, 'Use at most 1000 characters including style.');
        res.json(await generate(req, kind, prompt, () => provider(prompt, req)));
    };
}
export const generateArticle = fromPrompt('article', getAiText);
export const generateBlogTitle = fromPrompt('blog-title', getAiText);
export const generateImage = fromPrompt('image', createImage);

const signatures = {
    'image/png': b => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': b => b.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
    'application/pdf': b => b.toString('ascii', 0, 5) === '%PDF-'
};

async function review(path) {
    const { PDFParse } = await import('pdf-parse');
    const pdf = new PDFParse({ data: await readFile(path), verbosity: 0 });
    let text;
    try {
        text = (await pdf.getText({ first: 10, pageJoiner: '' })).text.trim().slice(0, 20000);
    } catch {
        throw reject(400, 'Unreadable PDF. Export a new PDF and try again.');
    } finally {
        await pdf.destroy();
    }
    if (!text) throw reject(400, 'Use a PDF with selectable text.');
    return getAiText('Review this resume for structure, skills, strengths and specific improvements.\n' + text);
}

async function edit(path, object) {
    if (lab) {
        await wait(Number(process.env.FAKE_UPLOAD_DELAY_MS ?? 500));
        return FAKE_PNG_BASE64;
    }
    // Wait for the derived asset so a failed transform cannot become a saved success.
    const effect = object ? 'gen_remove:prompt_' + object : 'background_removal';
    const image = await cloudinary.uploader.upload(path, {
        eager: [{ effect, format: 'png' }], eager_async: false, timeout: 45000
    });
    const output = image.eager?.[0];
    if (!output?.secure_url || output.error || (output.status && output.status !== 'complete'))
        throw Error('Image transformation unavailable');
    return output.secure_url;
}

function uploadTool(kind) {
    return async (req, res) => {
        if (!req.file) throw reject(400, 'Choose a file first.');
        const { path, mimetype } = req.file;
        let result;
        try {
            const resume = kind === 'resume-review';
            const hash = createHash('sha256');
            let header;
            for await (const chunk of createReadStream(path)) {
                header ??= chunk;
                hash.update(chunk);
            }
            if (!header || resume !== (mimetype === 'application/pdf') ||
                !Object.hasOwn(signatures, mimetype) || !signatures[mimetype](header))
                throw reject(400, resume ? 'Choose a valid PDF.' : 'Choose a PNG, JPEG or WebP image.');
            let object;
            if (kind === 'remove-object') {
                object = req.body.object;
                if (typeof object !== 'string' || !/^[\p{L}\p{N}-]{1,100}$/u.test(object))
                    throw reject(400, 'Describe one object in a single word.');
            }
            const prompt = resume ? 'Review the uploaded resume' :
                object ? `Removed ${object} from image` : 'Remove background from image';
            result = await generate(req, kind, prompt, () => resume ? review(path) : edit(path, object), hash.digest('hex'));
        } finally {
            // Serverless runtimes can suspend execution once the response is sent.
            await unlink(path).catch(() => log('cleanup_error', { requestId: req.id }));
        }
        res.json(result);
    };
}
export const removeImageBG = uploadTool('remove-background');
export const removeImageObject = uploadTool('remove-object');
export const reviewResume = uploadTool('resume-review');
