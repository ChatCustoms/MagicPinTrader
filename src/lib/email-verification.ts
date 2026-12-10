// Sign-up email confirmation. Links are random 32-byte tokens; only their
// SHA-256 hash is stored (as with password reset links). One live link per
// account: issuing a new one invalidates the old.

import { randomBytes } from 'crypto';
import { prisma } from '@/lib/prisma';
import { hashToken } from '@/lib/tokens';
import { rateLimit } from '@/lib/rate-limit';
import { logError } from '@/lib/log';
import { sendAlreadyRegisteredEmail, sendVerificationEmail } from '@/lib/email';

const LINK_HOURS = 24;

// At most 3 sign-up emails an hour to one address, whatever triggers them,
// so the forms can't be used to flood someone's inbox
async function mayEmail(email: string) {
  return (await rateLimit('signup-email-to', email, 3, 60 * 60)).ok;
}

export async function sendNewVerificationLink(userId: string, email: string) {
  if (!(await mayEmail(email))) return;
  const token = randomBytes(32).toString('hex');
  await prisma.$transaction([
    prisma.emailVerificationToken.deleteMany({ where: { userId } }),
    prisma.emailVerificationToken.create({
      data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LINK_HOURS * 60 * 60 * 1000) },
    }),
  ]);
  try {
    await sendVerificationEmail(email, token);
  } catch (error) {
    logError('Failed to send verification email', error);
  }
}

export async function sendAlreadyRegistered(email: string) {
  if (!(await mayEmail(email))) return;
  try {
    await sendAlreadyRegisteredEmail(email);
  } catch (error) {
    logError('Failed to send already-registered email', error);
  }
}

// Confirms the address behind a link. Returns false for unknown or expired links.
export async function confirmEmail(token: string): Promise<boolean> {
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { userId: true, expiresAt: true },
  });
  if (!record) return false;
  if (record.expiresAt < new Date()) {
    await prisma.emailVerificationToken.deleteMany({ where: { tokenHash: hashToken(token) } });
    return false;
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } }),
    prisma.emailVerificationToken.deleteMany({ where: { userId: record.userId } }),
  ]);
  return true;
}
