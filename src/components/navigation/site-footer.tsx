// Small footer with the contact addresses and the privacy notice. Plain
// links only (no state), so it works in server and client pages alike.
import Link from 'next/link';
import { GENERAL_EMAIL, PRIVACY_EMAIL, SUPPORT_EMAIL } from '@/lib/contact';

const CONTACTS = [
  { label: 'Help and support', email: SUPPORT_EMAIL },
  { label: 'General and business enquiries', email: GENERAL_EMAIL },
  { label: 'Privacy', email: PRIVACY_EMAIL },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-7xl px-4 py-6 text-sm text-muted-foreground sm:px-6 lg:px-8">
        <h2 className="sr-only">Contact</h2>
        <ul className="flex flex-col gap-x-6 gap-y-2 sm:flex-row sm:flex-wrap">
          {CONTACTS.map(({ label, email }) => (
            <li key={email}>
              {label}:{' '}
              <a href={`mailto:${email}`} className="break-all font-medium text-primary hover:underline">
                {email}
              </a>
            </li>
          ))}
          <li>
            <Link href="/privacy" className="font-medium text-primary hover:underline">
              Privacy notice
            </Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
