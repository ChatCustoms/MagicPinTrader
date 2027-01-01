// Privacy notice: what the site collects, why, and how long it is kept.
// Public (src/proxy.ts doesn't cover /privacy); linked from the register page.
// Keep it in step with the code: sign-up attribution (src/lib/attribution.ts),
// account deletion (src/lib/delete-user.ts), rate limiting
// (src/lib/rate-limit.ts) and the outside services in next.config.ts.
import type { Metadata } from 'next';
import Link from 'next/link';
import { GENERAL_EMAIL, PRIVACY_EMAIL, SUPPORT_EMAIL } from '@/lib/contact';

export const metadata: Metadata = {
  title: 'Privacy notice - MagicPinTrader',
  description: 'What MagicPinTrader collects, why, and how long it is kept.',
};

const LAST_UPDATED = '31 December 2026';

// Privacy questions go to their own address (src/lib/contact.ts)
const CONTACT_EMAIL = PRIVACY_EMAIL;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      <div className="space-y-2 text-sm leading-6 text-muted-foreground">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <article className="mx-auto max-w-2xl space-y-6 rounded-lg border border-border bg-card p-6 sm:p-8">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold text-foreground">Privacy notice</h1>
          <p className="text-sm text-muted-foreground">Last updated {LAST_UPDATED}</p>
          <p className="text-sm leading-6 text-muted-foreground">
            MagicPinTrader is a site for cataloguing and trading Disney pins. This page explains, in plain terms, what
            we collect, why, and how long we keep it.
          </p>
        </header>

        <Section title="What we collect and why">
          <p>
            <strong className="text-foreground">Your account.</strong> Your name, email address, password (stored
            only as a one-way hash, never readable), an optional profile picture and your email settings. We use these
            to run your account and to send the emails you need: the sign-up link, password resets, a notice if someone
            tries to sign up again with your address, trade alerts if you keep them switched on, and the daily matches
            email if you turn it on.
          </p>
          <p>
            <strong className="text-foreground">What you add.</strong> Your collection and wishlist, notes, photos, sets,
            trade listings, offers, messages and reports. We use these to provide the site. Photos are resized and
            re-encoded on your device before upload, which removes location and camera details.
          </p>
          <p>
            <strong className="text-foreground">How you found us (at sign-up only).</strong> Nothing is recorded
            while you browse. When you send the sign-up form, we save with your new account:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              campaign tags on the link that brought you to the sign-up page, if it had any: utm_source, utm_medium,
              utm_campaign and utm_content (for example “utm_source=reddit”);
            </li>
            <li>the name of the website that sent you, if your browser tells us (for example “reddit.com”; never the page address);</li>
            <li>
              your answer to the optional “How did you hear about MagicPinTrader?” question, picked from a fixed list
              (there is no free-text box).
            </li>
          </ul>
          <p>
            If there is nothing to record, or you skip the question, we save an empty record, so we can tell new
            accounts apart from those made before we started asking. We use this only to count, in total, which places
            bring new collectors, so we know where to spend our effort. The site shows administrators totals only; it
            has no page showing where one person came from. It is not used for advertising and not shared. You can skip
            the question.
          </p>
          <p>
            <strong className="text-foreground">Protection against abuse.</strong> To limit repeated sign-in and sign-up
            attempts and other heavy use, we count requests per network address (IP address), per email address or per
            account. Each counter stores only a scrambled (hashed) form of these, a number and an end time; counters
            last at most a day and are deleted within about a day after they end.
          </p>
        </Section>

        <Section title="What we don't do">
          <ul className="list-disc space-y-1 pl-5">
            <li>No advertising, no selling or renting of your information.</li>
            <li>No analytics services, tracking cookies, visitor IDs or browser fingerprinting.</li>
            <li>
              We don&apos;t record where visitors who don&apos;t create an account came from or what they look at. (Their
              requests can still be counted for abuse protection, as described above.)
            </li>
          </ul>
          <p>
            The only cookies are the ones signing in needs: one keeps you signed in, and the sign-in form sets a
            security token and remembers which page to return to. The set editor also saves unfinished work in your
            browser so you don&apos;t lose it, and your browser keeps a copy of the photo-matching model after its first
            download; both stay on your device.
          </p>
        </Section>

        <Section title="Who can see your information">
          <p>
            Your collection is private. Other collectors see your name and what you choose to share: pins you list for
            trade, your wishlist only if you turn on sharing, offers and messages you exchange with them, and pins,
            photos or sets you contribute to the catalog. Approved sets are public, so anyone, including visitors who
            aren&apos;t signed in, can see the name of the person who contributed them. Moderators and administrators
            see what they need to review submissions and reports; administrators can also see account email
            addresses, to manage accounts.
          </p>
        </Section>

        <Section title="Services that handle data for us">
          <p>
            Vercel (hosting), Supabase (database), Cloudinary (photo storage) and Resend (email). Like any website,
            your requests pass through our hosting provider, which sees your network address. The photo-matching
            feature runs on your device and downloads its model files from Hugging Face; your photos are not sent for
            matching.
          </p>
        </Section>

        <Section title="How long we keep it">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Your account, collection, listings and how-you-found-us record: until you delete your account, which you
              can do yourself on your <Link href="/profile" className="font-medium text-primary hover:underline">Profile</Link>{' '}
              page.
            </li>
            <li>
              Deleting your account removes your collection, wishlist, trade listings, offers and messages (for both
              sides of a trade), reports you filed, your profile picture, the how-you-found-us record, sets you submitted
              that were still waiting or were turned down, and suggested fixes still waiting for review. Pins you submitted that were
              never approved are removed too, unless another collector already has them in their collection. Pins,
              photos and sets in the shared catalog stay there without your name.
            </li>
            <li>
              Password reset links expire after 1 hour and sign-up links after 24 hours; expired links are deleted
              daily.
            </li>
            <li>
              We make copies (backups) of the database for safety, for example before maintenance, and our database
              provider may keep its own. Deleting your account doesn&apos;t remove it from copies already made; they are
              kept privately and used only to recover the site if something goes wrong.
            </li>
          </ul>
        </Section>

        <Section title="Children">
          <p>
            MagicPinTrader is for people aged 13 and older. We don&apos;t knowingly collect information from children
            under 13. If you believe a child under 13 has an account, email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="break-all font-medium text-primary hover:underline">
              {CONTACT_EMAIL}
            </a>{' '}
            and we&apos;ll delete it.
          </p>
        </Section>

        <Section title="Why we're allowed to use it">
          <p>
            Account details and what you add are needed to provide the service you signed up for. The how-you-found-us
            record and abuse protection rely on our legitimate interest in running and improving the site, kept to the
            minimum described above.
          </p>
        </Section>

        <Section title="Questions and your rights">
          <p>
            You can see and change your details on your Profile page, and delete your account there at any time. To
            ask for a copy of your data, a correction, or anything else about your privacy, email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="break-all font-medium text-primary hover:underline">
              {CONTACT_EMAIL}
            </a>
            .
          </p>
          <p>
            For help using the site, email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="break-all font-medium text-primary hover:underline">
              {SUPPORT_EMAIL}
            </a>
            ; for anything else, email{' '}
            <a href={`mailto:${GENERAL_EMAIL}`} className="break-all font-medium text-primary hover:underline">
              {GENERAL_EMAIL}
            </a>
            .
          </p>
        </Section>

        <p className="text-sm">
          <Link href="/" className="font-medium text-primary hover:underline">
            Back to MagicPinTrader
          </Link>
        </p>
      </article>
    </div>
  );
}
