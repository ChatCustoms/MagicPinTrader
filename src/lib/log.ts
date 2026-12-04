// Server-side error logging. Logs only the error's type and message (trimmed),
// never whole error objects or request data, so emails, tokens and other user
// data don't end up in Vercel's logs.
//
// Prisma errors are a special case: their messages can quote the query's
// arguments (even with errorFormat 'minimal'), so for those only the error
// type, the Prisma error code (e.g. P2002) and the field names involved are
// logged, never the message.
export function logError(context: string, error: unknown): void {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const codePart = typeof code === 'string' ? ` [${code}]` : '';
    if (error.name.startsWith('PrismaClient')) {
      const target = (error as { meta?: { target?: unknown } }).meta?.target;
      const fields = Array.isArray(target) ? ` fields: ${target.join(',')}` : '';
      console.error(`${context}: ${error.name}${codePart}${fields}`);
      return;
    }
    console.error(`${context}: ${error.name}${codePart}: ${error.message.slice(0, 300)}`);
  } else if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    // e.g. Resend returns plain { name, message } objects
    const { name, message } = error as { name?: unknown; message: string };
    console.error(`${context}: ${typeof name === 'string' ? name : 'Error'}: ${message.slice(0, 300)}`);
  } else {
    console.error(`${context}: non-Error value thrown`);
  }
}
