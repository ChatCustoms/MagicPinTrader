import { createHash } from 'crypto';

// Reset tokens are stored as a SHA-256 hash so a database read does not
// expose working reset links. The raw token only ever exists in the email.
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
