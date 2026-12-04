import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Production: no 'error' log. Prisma's own error log prints full messages,
    // which can quote query arguments (emails, user data). Every error is
    // still thrown to the route, which logs it safely with logError.
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['warn'],
    // Shorter error messages; logError (src/lib/log.ts) still never logs
    // Prisma messages, since validation errors can quote query arguments
    errorFormat: 'minimal',
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
