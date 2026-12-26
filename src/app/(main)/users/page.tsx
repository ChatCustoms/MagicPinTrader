/**
 * USER MANAGEMENT PAGE
 * ====================
 * This page displays a list of all users in the system and allows
 * administrators to manage user roles. It provides different views
 * based on the current user's permissions.
 *
 * ACCESS CONTROL:
 * - ADMIN: Full access - can view all users (with emails) and change roles
 * - MODERATOR: Read-only access - names, roles and counts, never emails
 * - USER: No access - redirected to dashboard
 *
 * FEATURES:
 * - View registered users in a table, 50 per page, with a search box
 * - See user profile images, names and roles (emails: admins only)
 * - View pin count for each user
 * - Admins can change user roles via dropdown
 * - Responsive design with horizontal scroll on mobile
 *
 * SECURITY:
 * - Admins cannot change their own role (prevents lockout)
 * - Role changes are validated on the server side
 */

'use client'; // Required for React hooks and interactivity

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ConfirmDeleteDialog } from '@/components/account/confirm-delete-dialog';
import { CleanupPhotosButton } from '@/components/account/cleanup-photos-button';

// ============================================
// TYPE DEFINITIONS
// ============================================

/**
 * User type definition
 * Represents a user record with computed counts from relations
 */
type Pagination = { page: number; limit: number; total: number; totalPages: number };

type User = {
  id: string;
  name: string;
  email?: string; // admins only
  role: 'USER' | 'MODERATOR' | 'ADMIN';
  profileImage: string | null;
  emailVerifiedAt?: string | null; // admins only; null: sign-up email not confirmed yet
  createdAt: string;
  _count: {
    pinsCreated: number;    // Number of pins this user has submitted
    collectionItems: number;  // Number of pins in this user's collection or wishlist
  };
};

// ============================================
// USER MANAGEMENT PAGE COMPONENT
// ============================================

export default function UsersPage() {
  // ============================================
  // HOOKS & STATE
  // ============================================

  const { data: session, status } = useSession();
  const router = useRouter();

  /**
   * STATE VARIABLES
   * - users: Array of all users in the system
   * - loading: API loading state
   * - updatingUserId: Tracks which user is currently being updated (for loading state)
   */
  const [users, setUsers] = useState<User[]>([]);
  const [deleting, setDeleting] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState(''); // the search in effect
  const [search, setSearch] = useState(''); // what's typed in the box
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const allowed = status === 'authenticated' && (session?.user?.role === 'ADMIN' || session?.user?.role === 'MODERATOR');

  // ============================================
  // AUTHORIZATION & DATA FETCHING
  // ============================================

  /**
   * EFFECT: Handle authorization and initial data fetch
   * - Redirects unauthenticated users to sign-in
   * - Redirects regular users to dashboard
   * - Fetches users list for admins/moderators
   */
  useEffect(() => {
    // Redirect to sign-in if not authenticated
    if (status === 'unauthenticated') {
      router.push('/auth/signin');
      return;
    }

    // Once authenticated, check permissions and fetch data
    if (status === 'authenticated') {
      // Only ADMIN and MODERATOR can access this page
      if (session?.user?.role !== 'ADMIN' && session?.user?.role !== 'MODERATOR') {
        router.push('/dashboard');
        toast.error('Access denied - Admin or Moderator only');
        return;
      }

    }
  }, [status, session, router]);

  // Fetch the current page (again when the page or search changes)
  useEffect(() => {
    if (allowed) fetchUsers(page, query);
  }, [allowed, page, query]);

  // ============================================
  // API FUNCTIONS
  // ============================================

  /**
   * Fetches one page of users from the API
   */
  const fetchUsers = async (pageNumber: number, q: string) => {
    try {
      const params = new URLSearchParams({ page: String(pageNumber) });
      if (q) params.set('q', q);
      const res = await fetch(`/api/users?${params}`);
      if (!res.ok) throw new Error('Failed to fetch users');

      const data = await res.json();
      setUsers(data.users);
      setPagination(data.pagination);
    } catch (error) {
      console.error('Error fetching users:', error);
      toast.error('Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Updates a user's role
   * Only ADMINs can call this function (checked on both client and server)
   *
   * @param userId - The ID of the user to update
   * @param newRole - The new role to assign (USER, MODERATOR, or ADMIN)
   */
  const updateUserRole = async (userId: string, newRole: 'USER' | 'MODERATOR' | 'ADMIN') => {
    setUpdatingUserId(userId); // Set loading state for this specific user

    try {
      const res = await fetch(`/api/users/${userId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to update role');
      }

      await res.json(); // Consume response body
      toast.success(`User role updated to ${newRole}`);

      // Update the user in the local state (optimistic update)
      setUsers(users.map(user =>
        user.id === userId ? { ...user, role: newRole } : user
      ));
    } catch (error) {
      console.error('Error updating role:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update role');
    } finally {
      setUpdatingUserId(null);
    }
  };

  // ============================================
  // HELPER FUNCTIONS
  // ============================================

  /**
   * Returns Tailwind CSS classes for role badge styling
   * Different colors help visually distinguish user roles at a glance
   *
   * @param role - The user's role
   * @returns Tailwind CSS class string for the badge
   */
  const getRoleBadgeColor = (role: string) => {
    switch (role) {
      case 'ADMIN':
        return 'bg-red-100 text-red-800';      // Red for highest privilege
      case 'MODERATOR':
        return 'bg-blue-100 text-blue-800';    // Blue for moderator
      default:
        return 'bg-gray-100 text-gray-800';    // Gray for regular users
    }
  };

  // ============================================
  // LOADING STATE
  // ============================================

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mx-auto"></div>
          <p className="mt-4 text-muted-foreground">Loading users...</p>
        </div>
      </div>
    );
  }

  // ============================================
  // COMPUTED VALUES
  // ============================================

  /**
   * Check if current user is an admin
   * Used to conditionally show/hide role management controls
   */
  const isAdmin = session?.user?.role === 'ADMIN';

  // ============================================
  // MAIN RENDER
  // ============================================

  return (
    <div className="container mx-auto px-4 py-6 md:py-8">

      {/* ==========================================
          PAGE HEADER
          Shows different description based on user role
          ========================================== */}
      <div className="mb-6 md:mb-8">
        <h1 className="text-2xl md:text-3xl font-bold">User Management</h1>
        <p className="text-muted-foreground mt-2 text-sm md:text-base">
          {isAdmin
            ? 'Manage user accounts and roles'
            : 'View user accounts (Moderator view - read only)'}
        </p>
        {isAdmin && (
          <div className="mt-3">
            <CleanupPhotosButton />
          </div>
        )}
        <form
          className="mt-4 flex max-w-md gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQuery(search.trim());
          }}
        >
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={100}
            placeholder={isAdmin ? 'Search by name or email' : 'Search by name'}
            aria-label="Search users"
            className="flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
          <button type="submit" className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            Search
          </button>
        </form>
      </div>

      {/* ==========================================
          USERS TABLE
          Responsive table with horizontal scroll on mobile
          ========================================== */}
      <div className="bg-card rounded-lg border shadow-sm overflow-hidden">
        {/* Horizontal scroll wrapper for mobile responsiveness */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">

            {/* TABLE HEADER */}
            <thead className="bg-muted/50 border-b">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  User
                </th>
                {isAdmin && (
                  <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    Email
                  </th>
                )}
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Role
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Pins
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Joined
                </th>
                {/* Actions column only visible for admins */}
                {isAdmin && (
                  <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    Actions
                  </th>
                )}
              </tr>
            </thead>

            {/* TABLE BODY */}
            <tbody className="divide-y divide-border">
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-muted/30">

                  {/* USER COLUMN - Avatar and name */}
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      {/* Avatar - show image or initial */}
                      <div className="h-10 w-10 flex-shrink-0">
                        {user.profileImage ? (
                          <img
                            className="h-10 w-10 rounded-full object-cover"
                            src={user.profileImage}
                            alt={user.name}
                          />
                        ) : (
                          /* Fallback avatar with initial */
                          <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                            <span className="text-lg font-medium text-primary">
                              {user.name.charAt(0).toUpperCase()}
                            </span>
                          </div>
                        )}
                      </div>
                      {/* Name */}
                      <div className="ml-4">
                        <div className="text-sm font-medium">{user.name}</div>
                        {isAdmin && !user.emailVerifiedAt && (
                          <span className="mt-0.5 inline-flex rounded-full bg-amber-100 px-2 text-xs font-semibold leading-5 text-amber-800">
                            Unverified
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* EMAIL COLUMN (admins only) */}
                  {isAdmin && (
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm text-muted-foreground">{user.email}</div>
                    </td>
                  )}

                  {/* ROLE COLUMN - Color-coded badge */}
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getRoleBadgeColor(user.role)}`}>
                      {user.role}
                    </span>
                  </td>

                  {/* PINS COUNT COLUMN */}
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                    {user._count.pinsCreated}
                  </td>

                  {/* JOINED DATE COLUMN */}
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                    {new Date(user.createdAt).toLocaleDateString()}
                  </td>

                  {/* ACTIONS COLUMN - Role selector (admin only) */}
                  {isAdmin && (
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      {/* Don't allow admins to change their own role */}
                      {user.id !== session?.user?.id ? (
                        <div className="flex items-center gap-2">
                        <select
                          value={user.role}
                          onChange={(e) => updateUserRole(user.id, e.target.value as any)}
                          disabled={updatingUserId === user.id}
                          className="block w-full rounded-md border-input bg-background px-3 py-1.5 text-sm shadow-sm focus:border-primary focus:ring-primary disabled:opacity-50"
                        >
                          <option value="USER">User</option>
                          <option value="MODERATOR">Moderator</option>
                          <option value="ADMIN">Admin</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setDeleting(user)}
                          className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                        >
                          Delete
                        </button>
                        </div>
                      ) : (
                        /* Show "(You)" for current user to explain why dropdown is hidden */
                        <span className="text-muted-foreground text-xs">(You)</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* EMPTY STATE - No users found */}
        {users.length === 0 && (
          <div className="text-center py-12">
            <p className="text-muted-foreground">No users found</p>
          </div>
        )}
      </div>

      {/* ==========================================
          FOOTER - User count summary
          ========================================== */}
      <div className="mt-4 md:mt-6 flex flex-wrap items-center gap-3 text-sm text-muted-foreground px-2 md:px-0">
        <p>{query ? `Matching users: ${pagination?.total ?? 0}` : `Total users: ${pagination?.total ?? 0}`}</p>
        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => p - 1)}
              disabled={page <= 1}
              className="rounded-md border px-3 py-1 hover:bg-muted disabled:opacity-50"
            >
              Previous
            </button>
            <span>
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={page >= pagination.totalPages}
              className="rounded-md border px-3 py-1 hover:bg-muted disabled:opacity-50"
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* Delete a user (admin only): confirm by typing their email */}
      {deleting && deleting.email && (
        <ConfirmDeleteDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={`Delete ${deleting.name}?`}
          description={
            <>
              <p>This cannot be undone. Their collection, wishlist and trade listings are deleted.
                Their pending pins nobody else owns are deleted too.</p>
              <p>Catalog pins they submitted stay, with you as the submitter.</p>
            </>
          }
          inputLabel={`Type their email (${deleting.email}) to confirm`}
          inputType="email"
          mustMatch={deleting.email}
          onConfirm={async (confirmEmail) => {
            const res = await fetch(`/api/users/${deleting.id}`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ confirmEmail }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not delete the user');
            toast.success(`${deleting.name} was deleted`);
            setDeleting(null);
            fetchUsers(page, query);
          }}
        />
      )}
    </div>
  );
}
