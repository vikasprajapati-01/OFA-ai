const databaseErrors = {
    '42703': 'Missing column', '42883': 'Missing database function', '42P01': 'Missing table',
    '42501': 'Insufficient database privileges', '23502': 'Null constraint violation',
    '23505': 'Unique constraint violation', '23503': 'Foreign key violation',
    '57014': 'Database statement canceled', '40P01': 'Database deadlock'
};

export function databaseUnavailable(error) {
    return ['42703','42883','42P01','42501','57014'].includes(error.code) ||
        (error.name === 'NeonDbError' && !error.code);
}

// Never serialize arbitrary error messages, SQL detail, request config or provider payloads.
export function diagnostic(error, operation) {
    const code = /^(?:[0-9]{2}|[A-Z][0-9])[A-Z0-9]{3}$/.test(error.code) ? error.code : undefined;
    const exception = /^[A-Za-z]{1,48}(Error|Exception)$/.test(error.name) ? error.name : 'Error';
    const details = { operation, exception, code, reason: databaseErrors[code] };
    const status = error.response?.status ?? error.status ?? error.http_code;
    if (Number.isInteger(status)) details.upstreamStatus = status;
    if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
        const known = /^(?:column "(?:title|operation_id)" does not exist|relation "(?:operations|user_usage|creations)" does not exist|function (?:reserve_operation|expire_sync|save_operation|fail_operation)\([a-z, ]*\) does not exist)$/;
        if (known.test(error.message)) details.reason = error.message;
        details.stack = String(error.stack).split('\n').filter(line => /^ +at /.test(line))
            .map(line => line.match(/([\w.-]+\.[cm]?js:\d+:\d+)\)?$/)?.[1]).filter(Boolean).slice(0,12);
    }
    return details;
}
