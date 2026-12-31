/** What a log says of a failure: a status or a code, never the message, which can name a person */
export const reasonOf = (error) => [error?.status, error?.rawData?.code ?? error?.code ?? error?.cause?.name].filter(Boolean).join(' ') || error?.name || 'unknown';
