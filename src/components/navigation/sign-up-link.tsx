'use client';

// A link to the register page that carries the current page's UTM tags, so
// a tagged link to the home page or a set page still says where the sign-up
// came from (see src/lib/attribution.ts). The tags travel only in the link's
// address: nothing is stored in the browser.
import Link from 'next/link';
import { useSyncExternalStore, type ComponentProps } from 'react';
import { withUtm } from '@/lib/attribution';

const REGISTER = '/auth/register';

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  return () => window.removeEventListener('popstate', onChange);
}

export function SignUpLink(props: Omit<ComponentProps<typeof Link>, 'href'>) {
  // The plain link when rendered on the server, the tagged one in the browser
  const href = useSyncExternalStore(
    subscribe,
    () => withUtm(REGISTER, window.location.search),
    () => REGISTER
  );
  return <Link href={href} {...props} />;
}
