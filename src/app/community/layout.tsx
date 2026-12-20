import { Navbar } from '@/components/navigation/navbar';
import { PublicHeader } from '@/components/community/public-header';

// Public pages: open to everyone, signed in or not (src/proxy.ts doesn't
// cover /community)
export default function CommunityLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen" style={{ backgroundColor: '#d4e4f7' }}>
      <Navbar />
      <PublicHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
