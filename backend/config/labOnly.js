// Enforce explicit opt-in before loading dotenv or constructing any clients.
if (process.env.LOAD_TEST !== 'true' || process.env.NODE_ENV !== 'test' || process.env.VERCEL)
    throw Error('Isolated lab entry point requires NODE_ENV=test and LOAD_TEST=true');
