import { lab } from '../config/runtime.js';
import { setTimeout as wait } from 'node:timers/promises';
import OpenAI from 'openai';

const ai = lab ? null : new OpenAI({
    apiKey: process.env.GEMINI_API_KEY,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    timeout: 60000, maxRetries: 0, logLevel: 'off'
});

export async function getAiText(prompt) {
    if (lab) {
        await wait(Number(process.env.FAKE_AI_DELAY_MS ?? 800));
        if (Math.random() < Number(process.env.FAKE_AI_FAIL_RATE || 0)) throw Error('Simulation failed');
        return 'This is a simulated AI response used for load testing. '.repeat(80);
    }
    const response = await ai.chat.completions.create({
        model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        messages: [{ role: 'user', content: prompt }], temperature: 0.7
    });
    const result = response.choices[0]?.message?.content;
    if (!result?.trim()) throw Error('No text returned');
    return result;
}
