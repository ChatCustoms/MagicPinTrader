import NextAuth, { CredentialsSignin, NextAuthConfig } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { compare } from 'bcryptjs';
import { prisma } from './prisma';
import { loginSchema } from './validations';
import { getClientIp, rateLimit } from './rate-limit';

// Thrown from authorize() so the sign-in page can tell "too many attempts"
// apart from "wrong password" (it arrives as result.code).
class RateLimitedSignin extends CredentialsSignin {
  code = 'rate_limited';
}

// Right password, but the sign-up email hasn't been confirmed yet. Only
// thrown after the password checks out, so it reveals nothing to others.
class UnverifiedSignin extends CredentialsSignin {
  code = 'email_unverified';
}

// The session lives in a cookie, so it can only carry a short image URL.
// Profile images saved as base64 data URLs (megabytes) would make the
// sign-in response too large for the browser, so they are left out.
function cookieSafeImage(image: string | null | undefined): string | null {
  if (!image || image.length > 2048) return null;
  return /^https?:\/\//.test(image) ? image : null;
}

// Sessions: signed out after 14 days without a visit (each visit renews the
// cookie, so this is an idle limit), and 30 days after signing in whatever
// happens (checked in the jwt callback using our own signedInAt).
const SESSION_IDLE_SECONDS = 14 * 24 * 60 * 60;
export const SESSION_MAX_SECONDS = 30 * 24 * 60 * 60;

// A bcrypt hash (cost 12, like real passwords) of a random string nobody
// knows. An unknown email is checked against it, so it takes as long as a
// wrong password and the timing doesn't reveal which emails have accounts.
const DUMMY_HASH = '$2b$12$NZJxymuDP4PTYT7unANDAuigsARKQrZBc2lQr2YaWv3OB.2cj3/L6';

export async function authorizeCredentials(credentials: Partial<Record<string, unknown>>, request: Request) {
  const validated = loginSchema.safeParse(credentials);

  if (!validated.success) {
    return null;
  }

  const { email, password } = validated.data;

  // Normalize email to lowercase for case-insensitive matching
  const normalizedEmail = email.toLowerCase().trim();

  // Every attempt counts, successful or not: 10 per 15 minutes from one
  // IP, and 5 per 15 minutes against one account.
  const byIp = await rateLimit('signin-ip', getClientIp(request.headers), 10, 15 * 60);
  const byEmail = await rateLimit('signin-email', normalizedEmail, 5, 15 * 60);
  if (!byIp.ok || !byEmail.ok) {
    throw new RateLimitedSignin();
  }

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    await compare(password, DUMMY_HASH);
    return null;
  }

  const isValidPassword = await compare(password, user.hashedPassword);

  if (!isValidPassword) {
    return null;
  }

  if (!user.emailVerifiedAt) {
    throw new UnverifiedSignin();
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    image: cookieSafeImage(user.profileImage),
  };
}

export const authConfig: NextAuthConfig = {
  trustHost: true,
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: authorizeCredentials,
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.picture = user.image;
        // Our own sign-in time. The built-in `iat` is reset whenever the
        // token is refreshed, so it can't be used to detect old sessions.
        token.signedInAt = Math.floor(Date.now() / 1000);
      } else if (token.id) {
        // Re-check the account on every session read: this picks up role
        // changes immediately and rejects sessions that predate a password
        // reset or "Sign out everywhere" (both set passwordChangedAt), belong
        // to a deleted user, or began more than SESSION_MAX_SECONDS ago.
        const dbUser = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: { role: true, passwordChangedAt: true },
        });
        const changedAt = dbUser?.passwordChangedAt
          ? Math.floor(dbUser.passwordChangedAt.getTime() / 1000)
          : 0;
        const signedInAt = (token.signedInAt as number | undefined) ?? 0;
        const tooOld = Math.floor(Date.now() / 1000) - signedInAt > SESSION_MAX_SECONDS;
        if (!dbUser || signedInAt < changedAt || tooOld) {
          // Returning null makes NextAuth delete the session cookie, so the
          // browser and every server-side auth() call see "signed out".
          return null;
        }
        token.role = dbUser.role;
      }
      // Handle session update from profile page
      if (trigger === 'update' && session) {
        token.name = session.user.name;
        token.picture = cookieSafeImage(session.user.image);
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as 'USER' | 'MODERATOR' | 'ADMIN';
        session.user.image = token.picture as string | null;
      }
      return session;
    },
  },
  pages: {
    signIn: '/auth/signin',
  },
  session: {
    strategy: 'jwt',
    maxAge: SESSION_IDLE_SECONDS,
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
