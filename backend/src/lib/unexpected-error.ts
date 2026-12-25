// What a caller is told when the server fails in a way no code planned for. The
// real error can hold query text and values, so it goes only to the logs and
// Sentry.
export const UNEXPECTED_ERROR_MESSAGE = 'Something went wrong. Try again.';
