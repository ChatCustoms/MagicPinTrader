/**
 * PIN MODERATION PAGE
 * ===================
 * This page allows Moderators and Admins to review pin submissions
 * from the community. It provides a queue-based workflow for approving
 * or rejecting pins before they become visible to regular users.
 *
 * ACCESS CONTROL:
 * - Only MODERATOR and ADMIN roles can access this page
 * - Regular users are redirected to dashboard with an error toast
 *
 * FEATURES:
 * - Tab-based navigation: Pending, Approved, Rejected
 * - View detailed pin information including photos, metadata, and relationships
 * - Approve or reject pending pins with optional notes
 * - Select several (or all) pending pins and approve or reject them together
 * - Secondary review for rejected pins (restore or permanently delete)
 *
 * WORKFLOW:
 * 1. New pins start with status='PENDING'
 * 2. Moderator reviews and approves/rejects
 * 3. Approved pins become visible to all users
 * 4. Rejected pins can be restored or permanently deleted
 */

'use client'; // Required for React hooks and interactivity

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ReportsQueue } from '@/components/moderation/reports-queue';
import { PhotoContributionsQueue } from '@/components/moderation/photo-contributions-queue';
import { SetsQueue } from '@/components/moderation/sets-queue';
import { ResearchTab } from '@/components/research/research-tab';
import { AnalyticsTab } from '@/components/moderation/analytics-tab';
import { BulkBar } from '@/components/moderation/bulk-bar';
import { PossibleDuplicates } from '@/components/moderation/possible-duplicates';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { isUnnamedPin } from '@/lib/unnamed-pin';
import { CheckCircle, XCircle, Clock, User, Calendar, Flag, Layers, FlaskConical, BarChart3, Image as ImageIcon } from 'lucide-react';

// ============================================
// TYPE DEFINITIONS
// ============================================

/**
 * Pin interface for moderation view
 * Contains all fields needed to review and display pin information
 */
interface Pin {
  id: string;
  title: string;
  description?: string;
  manufacturer?: string;
  releaseYear?: number;
  upcSku?: string;
  isLimitedEdition: boolean;
  editionSize?: number;
  finish?: string;
  colorway?: string;
  dimensions?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  moderatedAt?: string;
  moderationNotes?: string;
  photos: { url: string; alt?: string }[];
  franchise?: { id: string; name: string };
  characters: { character: { id: string; name: string } }[];
  sets: { set: { id: string; name: string } }[];
  tags: { tag: { id: string; name: string } }[];
  createdBy: { id: string; name: string; email: string };  // Who submitted this pin
  moderatedBy?: { id: string; name: string };              // Who moderated this pin
}

const PAGE_SIZE = 50;
const BULK_MAX = 100; // most pins the bulk API takes per request

// ============================================
// MODERATION PAGE COMPONENT
// ============================================

export default function ModerationPage() {
  // ============================================
  // HOOKS & STATE
  // ============================================

  const { data: session, status } = useSession();
  const router = useRouter();

  /**
   * STATE VARIABLES
   * - pins: Array of pins for current tab
   * - loading: API loading state
   * - activeTab: Current selected tab (pending/approved/rejected)
   * - moderationNotes: Object mapping pinId to notes input
   * - deletingPinId: Tracks which pin is being deleted (for loading state)
   */
  const [pins, setPins] = useState<Pin[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'rejected' | 'reports' | 'photos' | 'sets' | 'research' | 'analytics'>('pending');
  const [moderationNotes, setModerationNotes] = useState<{ [key: string]: string }>({});
  // Names typed for "Unnamed pin" submissions, sent along when approving
  const [names, setNames] = useState<{ [key: string]: string }>({});
  const nameFor = (pinId: string) => names[pinId]?.trim() || undefined;
  // An unnamed pin can't be approved until a real name is typed
  const stillUnnamed = (pin: { id: string; title: string }) => {
    const typed = nameFor(pin.id);
    return isUnnamedPin(pin.title) && (!typed || isUnnamedPin(typed));
  };
  const [deletingPinId, setDeletingPinId] = useState<string | null>(null);
  const [total, setTotal] = useState(0); // pins in this tab, loaded or not
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const pendingPins = activeTab === 'pending' ? pins.filter((p) => p.status === 'PENDING') : [];
  const selectedPins = pendingPins.filter((p) => selected.has(p.id));
  const role = session?.user?.role;

  // ============================================
  // AUTHORIZATION CHECK
  // ============================================

  /**
   * EFFECT: Check user authorization
   * Only MODERATOR and ADMIN roles can access this page.
   * Redirects unauthorized users to appropriate pages.
   */
  useEffect(() => {
    // Wait for session to load
    if (status === 'loading') return;

    // Redirect to sign-in if not authenticated
    if (!session?.user) {
      router.push('/auth/signin');
      return;
    }

    // Redirect to dashboard if not a moderator/admin
    if (session.user.role !== 'MODERATOR' && session.user.role !== 'ADMIN') {
      toast.error('You do not have permission to access this page');
      router.push('/dashboard');
      return;
    }
  }, [session, status, router]);

  // ============================================
  // DATA FETCHING
  // ============================================

  /**
   * EFFECT: Fetch pins when tab changes
   * Loads pins based on the currently selected status tab.
   */
  useEffect(() => {
    if (status === 'loading') return;
    if (role !== 'MODERATOR' && role !== 'ADMIN') return;

    // Fetch pins for the active tab (convert to uppercase for API)
    if (activeTab !== 'reports' && activeTab !== 'photos' && activeTab !== 'sets' && activeTab !== 'research' && activeTab !== 'analytics') fetchPins(activeTab.toUpperCase());
    // Depends on the role, not the session object: that is replaced whenever
    // the window regains focus, which would reload the list and lose the selection
  }, [activeTab, role, status]);

  /**
   * Fetches pins from the moderation API endpoint.
   * @param pinStatus - The status to filter by (PENDING, APPROVED, REJECTED)
   */
  const fetchPins = async (pinStatus: string) => {
    setLoading(true);
    setSelected(new Set());
    try {
      const res = await fetch(`/api/pins/moderate?status=${pinStatus}&limit=${PAGE_SIZE}`);
      if (!res.ok) throw new Error('Failed to fetch pins');

      const data = await res.json();
      setPins(data.pins || []);
      setTotal(data.total ?? 0);
    } catch (error) {
      console.error('Error fetching pins:', error);
      toast.error('Failed to load pins');
    } finally {
      setLoading(false);
    }
  };

  // Adds the next pins to the list. Handled pins have left the queue, so the
  // number still shown is where the next page starts.
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/pins/moderate?status=${activeTab.toUpperCase()}&limit=${PAGE_SIZE}&offset=${pins.length}`
      );
      if (!res.ok) throw new Error('Failed to fetch pins');
      const data: { pins: Pin[]; total: number } = await res.json();
      setPins((prev) => {
        const have = new Set(prev.map((p) => p.id));
        return [...prev, ...data.pins.filter((p) => !have.has(p.id))];
      });
      setTotal(data.total);
    } catch (error) {
      console.error('Error fetching more pins:', error);
      toast.error('Failed to load more pins');
    } finally {
      setLoadingMore(false);
    }
  };

  // Takes handled pins off the list; loads the next ones if it is now empty
  const removePins = (ids: string[]) => {
    const gone = new Set(ids);
    const left = pins.filter((p) => !gone.has(p.id));
    setPins((prev) => prev.filter((p) => !gone.has(p.id)));
    setTotal((prev) => Math.max(0, prev - gone.size));
    setSelected((prev) => new Set([...prev].filter((id) => !gone.has(id))));
    if (left.length === 0 && total > gone.size) fetchPins(activeTab.toUpperCase());
  };

  const toggleSelected = (pinId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(pinId)) next.add(pinId);
      return next;
    });

  // ============================================
  // MODERATION ACTIONS
  // ============================================

  /**
   * Handles the approval or rejection of a pin.
   * Updates the pin status and removes it from the current list.
   *
   * @param pinId - The ID of the pin to moderate
   * @param action - 'APPROVE' or 'REJECT'
   */
  const handleModerate = async (pinId: string, action: 'APPROVE' | 'REJECT') => {
    try {
      const res = await fetch('/api/pins/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pinId,
          action,
          notes: moderationNotes[pinId] || undefined, // Include notes if provided
          title: action === 'APPROVE' ? nameFor(pinId) : undefined,
        }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to moderate pin');
      }

      const data = await res.json();
      toast.success(data.message);

      // Remove moderated pin from current list (it moves to different tab)
      removePins([pinId]);

      // Clear notes for this pin
      setModerationNotes((prev) => {
        const newNotes = { ...prev };
        delete newNotes[pinId];
        return newNotes;
      });
    } catch (error: any) {
      console.error('Error moderating pin:', error);
      toast.error(error.message || 'Failed to moderate pin');
    }
  };

  // Approves or rejects the selected pins. Pins that still need a name are
  // left in the queue, still selected.
  const handleBulk = async (action: 'APPROVE' | 'REJECT') => {
    const batch = action === 'APPROVE' ? selectedPins.filter((p) => !stillUnnamed(p)) : selectedPins;
    const done: string[] = [];
    const notPending: string[] = [];
    let failed = '';

    setBulkBusy(true);
    try {
      for (let i = 0; i < batch.length; i += BULK_MAX) {
        const res = await fetch('/api/pins/moderate/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            pins: batch.slice(i, i + BULK_MAX).map((p) => ({
              pinId: p.id,
              notes: moderationNotes[p.id] || undefined,
              title: action === 'APPROVE' ? nameFor(p.id) : undefined,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to moderate pins');
        done.push(...data.done);
        notPending.push(...data.notPending);
      }
    } catch (error) {
      console.error('Error moderating pins:', error);
      failed = error instanceof Error ? error.message : 'Failed to moderate pins';
    } finally {
      setBulkBusy(false);
    }

    // Pins handled before a failure are done, so they leave the list either way
    if (done.length > 0) {
      toast.success(
        `${done.length} ${done.length === 1 ? 'pin' : 'pins'} ${action === 'APPROVE' ? 'approved' : 'rejected'}`
      );
    }
    if (notPending.length > 0) toast.info(`${notPending.length} had already been handled`);
    if (failed) toast.error(failed);
    removePins([...done, ...notPending]);
  };

  /**
   * Permanently deletes a rejected pin from the database.
   * Requires confirmation before proceeding.
   *
   * @param pinId - The ID of the pin to delete
   */
  const handlePermanentDelete = async (pinId: string) => {
    // Confirmation dialog to prevent accidental deletion
    if (!confirm('Are you sure you want to permanently delete this pin? This action cannot be undone.')) {
      return;
    }

    setDeletingPinId(pinId);
    try {
      const res = await fetch(`/api/pins/${pinId}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to delete pin');
      }

      toast.success('Pin permanently deleted');
      removePins([pinId]);
    } catch (error: any) {
      console.error('Error deleting pin:', error);
      toast.error(error.message || 'Failed to delete pin');
    } finally {
      setDeletingPinId(null);
    }
  };

  /**
   * Restores a rejected pin back to approved status.
   * Allows recovery of pins that were mistakenly rejected.
   *
   * @param pinId - The ID of the pin to restore
   */
  const handleRestorePin = async (pinId: string) => {
    try {
      const res = await fetch('/api/pins/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pinId,
          action: 'RESTORE', // rejected -> approved (plain APPROVE is for pending pins)
          notes: 'Restored from rejected status',
          title: nameFor(pinId),
        }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to restore pin');
      }

      toast.success('Pin restored and approved');
      removePins([pinId]);
    } catch (error: any) {
      console.error('Error restoring pin:', error);
      toast.error(error.message || 'Failed to restore pin');
    }
  };

  // ============================================
  // LOADING STATE
  // ============================================

  if (status === 'loading' || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4 text-muted-foreground">Loading moderation queue...</p>
        </div>
      </div>
    );
  }

  // ============================================
  // AUTHORIZATION GUARD
  // ============================================

  // Return null while redirect is happening for unauthorized users
  if (!session?.user || (session.user.role !== 'MODERATOR' && session.user.role !== 'ADMIN')) {
    return null;
  }

  // ============================================
  // MAIN RENDER
  // ============================================

  return (
    <div className="space-y-6">

      {/* ==========================================
          PAGE HEADER
          ========================================== */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold text-foreground">Pin Moderation</h1>
        <p className="text-muted-foreground mt-2 text-sm md:text-base">
          Review and approve pin submissions from the community
        </p>
      </div>

      {/* ==========================================
          TABS: Pending / Approved / Rejected
          Allows moderators to switch between different queues
          ========================================== */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)}>
        {/* wraps to a second row on phones instead of running off the screen */}
        <TabsList className="h-auto flex-wrap justify-start">
          {/* PENDING TAB - Pins awaiting review */}
          <TabsTrigger value="pending" className="flex items-center gap-2">
            <Clock className="h-4 w-4" />
            Pending
          </TabsTrigger>
          {/* APPROVED TAB - Pins that have been approved */}
          <TabsTrigger value="approved" className="flex items-center gap-2">
            <CheckCircle className="h-4 w-4" />
            Approved
          </TabsTrigger>
          {/* REJECTED TAB - Pins that have been rejected */}
          <TabsTrigger value="rejected" className="flex items-center gap-2">
            <XCircle className="h-4 w-4" />
            Rejected
          </TabsTrigger>
          {/* REPORTS TAB - Pins users reported */}
          <TabsTrigger value="reports" className="flex items-center gap-2">
            <Flag className="h-4 w-4" />
            Reports
          </TabsTrigger>
          {/* PHOTOS TAB - Photos collectors offered for approved pins */}
          <TabsTrigger value="photos" className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4" />
            Photos
          </TabsTrigger>
          {/* SETS TAB - Submitted pin sets */}
          <TabsTrigger value="sets" className="flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Sets
          </TabsTrigger>
          {/* RESEARCH TAB - Catalog enrichment proposals (admins only; the API checks too) */}
          {role === 'ADMIN' && (
            <TabsTrigger value="research" className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4" />
              Research
            </TabsTrigger>
          )}
          {/* ANALYTICS TAB - Where sign-ups come from (admins only; the API checks too) */}
          {role === 'ADMIN' && (
            <TabsTrigger value="analytics" className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4" />
              Analytics
            </TabsTrigger>
          )}
        </TabsList>

        {activeTab === 'research' && role === 'ADMIN' && (
          <TabsContent value="research" className="mt-6">
            <ResearchTab />
          </TabsContent>
        )}

        {activeTab === 'analytics' && role === 'ADMIN' && (
          <TabsContent value="analytics" className="mt-6">
            <AnalyticsTab />
          </TabsContent>
        )}

        {activeTab === 'sets' && (
          <TabsContent value="sets" className="mt-6">
            <SetsQueue />
          </TabsContent>
        )}

        {activeTab === 'photos' && (
          <TabsContent value="photos" className="mt-6">
            <PhotoContributionsQueue />
          </TabsContent>
        )}

        {activeTab === 'reports' && (
          <TabsContent value="reports" className="mt-6">
            <ReportsQueue />
          </TabsContent>
        )}

        {/* ==========================================
            TAB CONTENT - Pin Cards
            ========================================== */}
        {activeTab !== 'reports' && activeTab !== 'photos' && activeTab !== 'sets' && activeTab !== 'research' && activeTab !== 'analytics' && (
        <TabsContent value={activeTab} className="space-y-4 mt-6">

          {pendingPins.length > 0 && (
            <BulkBar
              shown={pendingPins.length}
              total={total}
              selected={selectedPins.length}
              needName={selectedPins.filter(stillUnnamed).length}
              busy={bulkBusy}
              onSelectAll={() => setSelected(new Set(pendingPins.map((p) => p.id)))}
              onClear={() => setSelected(new Set())}
              onConfirm={handleBulk}
            />
          )}

          {/* EMPTY STATE - No pins in this queue */}
          {pins.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <p className="text-muted-foreground">
                  No {activeTab} pins found
                </p>
              </CardContent>
            </Card>
          ) : (

            /* PIN CARDS - Loop through pins and display cards */
            pins.map((pin) => (
              <Card
                key={pin.id}
                className={`overflow-hidden ${selected.has(pin.id) ? 'ring-2 ring-primary' : ''}`}
              >

                {/* ==========================================
                    PIN CARD HEADER
                    Title, badges, and status indicator
                    ========================================== */}
                <CardHeader>
                  <div className="flex items-start justify-between">
                    {pin.status === 'PENDING' && (
                      <label className="-m-2 mr-1 cursor-pointer p-2">
                        <input
                          type="checkbox"
                          className="h-5 w-5"
                          aria-label={`Select ${pin.title}`}
                          checked={selected.has(pin.id)}
                          disabled={bulkBusy}
                          onChange={() => toggleSelected(pin.id)}
                        />
                      </label>
                    )}
                    <div className="flex-1">
                      <CardTitle className="text-xl">{pin.title}</CardTitle>
                      {/* Metadata badges */}
                      <CardDescription className="mt-2 flex flex-wrap gap-2">
                        {pin.manufacturer && (
                          <Badge variant="outline">{pin.manufacturer}</Badge>
                        )}
                        {pin.releaseYear && (
                          <Badge variant="outline">{pin.releaseYear}</Badge>
                        )}
                        {pin.isLimitedEdition && (
                          <Badge variant="secondary">Limited Edition</Badge>
                        )}
                        {pin.franchise && (
                          <Badge variant="outline">{pin.franchise.name}</Badge>
                        )}
                      </CardDescription>
                    </div>
                    {/* Status badge - color coded by status */}
                    <Badge
                      variant={
                        pin.status === 'APPROVED'
                          ? 'default'
                          : pin.status === 'REJECTED'
                          ? 'destructive'
                          : 'secondary'
                      }
                    >
                      {pin.status}
                    </Badge>
                  </div>
                </CardHeader>

                {/* ==========================================
                    PIN CARD CONTENT
                    ========================================== */}
                <CardContent className="space-y-4">

                  {/* PHOTOS - Horizontal scrollable gallery */}
                  {pin.photos && pin.photos.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto pb-2">
                      {pin.photos.map((photo, idx) => (
                        <img
                          key={idx}
                          src={photo.url}
                          alt={photo.alt || pin.title}
                          className="h-24 w-24 sm:h-32 sm:w-32 object-cover rounded-md border flex-shrink-0"
                        />
                      ))}
                    </div>
                  )}

                  {/* POSSIBLE DUPLICATES - pending pins only */}
                  {pin.status === 'PENDING' && (
                    <PossibleDuplicates pinId={pin.id} pinTitle={pin.title} onMerged={() => removePins([pin.id])} />
                  )}

                  {/* DESCRIPTION */}
                  {pin.description && (
                    <div>
                      <h4 className="font-semibold text-sm mb-1">Description</h4>
                      <p className="text-sm text-muted-foreground">{pin.description}</p>
                    </div>
                  )}

                  {/* DETAILS GRID - Technical specifications */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    {pin.upcSku && (
                      <div>
                        <p className="font-semibold">UPC/SKU</p>
                        <p className="text-muted-foreground">{pin.upcSku}</p>
                      </div>
                    )}
                    {pin.editionSize && (
                      <div>
                        <p className="font-semibold">Edition Size</p>
                        <p className="text-muted-foreground">{pin.editionSize}</p>
                      </div>
                    )}
                    {pin.finish && (
                      <div>
                        <p className="font-semibold">Finish</p>
                        <p className="text-muted-foreground">{pin.finish}</p>
                      </div>
                    )}
                    {pin.colorway && (
                      <div>
                        <p className="font-semibold">Colorway</p>
                        <p className="text-muted-foreground">{pin.colorway}</p>
                      </div>
                    )}
                    {pin.dimensions && (
                      <div>
                        <p className="font-semibold">Dimensions</p>
                        <p className="text-muted-foreground">{pin.dimensions}</p>
                      </div>
                    )}
                  </div>

                  {/* RELATIONSHIPS - Characters, Sets, Tags */}
                  {(pin.characters.length > 0 || pin.sets.length > 0 || pin.tags.length > 0) && (
                    <div className="space-y-2">
                      {/* Characters associated with this pin */}
                      {pin.characters.length > 0 && (
                        <div>
                          <p className="font-semibold text-sm mb-1">Characters</p>
                          <div className="flex flex-wrap gap-1">
                            {pin.characters.map((c) => (
                              <Badge key={c.character.id} variant="outline">
                                {c.character.name}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                      {/* Sets this pin belongs to */}
                      {pin.sets.length > 0 && (
                        <div>
                          <p className="font-semibold text-sm mb-1">Sets</p>
                          <div className="flex flex-wrap gap-1">
                            {pin.sets.map((s) => (
                              <Badge key={s.set.id} variant="outline">
                                {s.set.name}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                      {/* Tags applied to this pin */}
                      {pin.tags.length > 0 && (
                        <div>
                          <p className="font-semibold text-sm mb-1">Tags</p>
                          <div className="flex flex-wrap gap-1">
                            {pin.tags.map((t) => (
                              <Badge key={t.tag.id} variant="outline">
                                {t.tag.name}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* METADATA - Submission info */}
                  <div className="border-t pt-4 flex flex-wrap gap-4 text-sm text-muted-foreground">
                    {/* Who submitted the pin */}
                    <div className="flex items-center gap-2">
                      <User className="h-4 w-4" />
                      <span>Submitted by: {pin.createdBy.name}</span>
                    </div>
                    {/* When was it submitted */}
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4" />
                      <span>
                        {new Date(pin.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    {/* Who moderated it (if applicable). A pending pin that was
                        decided before was rejected and resubmitted */}
                    {pin.moderatedBy && (
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4" />
                        <span>
                          {pin.status === 'PENDING' ? 'Rejected earlier by' : 'Moderated by'}: {pin.moderatedBy.name}
                        </span>
                      </div>
                    )}
                    {pin.status === 'PENDING' && pin.moderatedAt && (
                      <Badge variant="outline">Resubmitted after rejection</Badge>
                    )}
                  </div>

                  {/* MODERATION NOTES - Display existing notes */}
                  {pin.moderationNotes && (
                    <div className="bg-muted p-3 rounded-md">
                      <p className="font-semibold text-sm mb-1">
                        {pin.status === 'PENDING' ? 'Note from the earlier rejection' : 'Moderation Notes'}
                      </p>
                      <p className="text-sm text-muted-foreground">{pin.moderationNotes}</p>
                    </div>
                  )}

                  {/* ==========================================
                      MODERATION ACTIONS - For PENDING pins
                      Allows approve/reject with optional notes
                      ========================================== */}
                  {/* Unnamed pin (from Add many): name it here to approve it */}
                  {pin.status !== 'APPROVED' && isUnnamedPin(pin.title) && (
                    <div className="space-y-1 border-t pt-4">
                      <Label htmlFor={`name-${pin.id}`}>Name this pin (needed to approve it)</Label>
                      <Input
                        id={`name-${pin.id}`}
                        placeholder="e.g. Mickey Sorcerer 2019"
                        maxLength={200}
                        value={names[pin.id] || ''}
                        onChange={(e) => setNames((prev) => ({ ...prev, [pin.id]: e.target.value }))}
                      />
                    </div>
                  )}

                  {pin.status === 'PENDING' && (
                    <div className="space-y-3 border-t pt-4">
                      {/* Notes input */}
                      <div>
                        <Label htmlFor={`notes-${pin.id}`}>Note (optional; shown to the submitter if you reject)</Label>
                        <Textarea
                          id={`notes-${pin.id}`}
                          placeholder="If rejecting: what should the submitter fix?"
                          value={moderationNotes[pin.id] || ''}
                          onChange={(e) =>
                            setModerationNotes((prev) => ({
                              ...prev,
                              [pin.id]: e.target.value,
                            }))
                          }
                          className="mt-1"
                        />
                      </div>
                      {/* Action buttons */}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Button
                          onClick={() => handleModerate(pin.id, 'APPROVE')}
                          disabled={stillUnnamed(pin)}
                          className="flex-1 font-bold"
                          variant="default"
                        >
                          <CheckCircle className="h-4 w-4 mr-2" />
                          Approve
                        </Button>
                        <Button
                          onClick={() => handleModerate(pin.id, 'REJECT')}
                          className="flex-1 font-bold"
                          variant="destructive"
                        >
                          <XCircle className="h-4 w-4 mr-2" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* ==========================================
                      SECONDARY REVIEW ACTIONS - For REJECTED pins
                      Allows restore or permanent deletion
                      ========================================== */}
                  {pin.status === 'REJECTED' && (
                    <div className="space-y-3 border-t pt-4 bg-red-50 dark:bg-red-950/20 p-4 rounded-md">
                      <p className="text-sm font-semibold text-red-800 dark:text-red-200">
                        Secondary Review Required
                      </p>
                      <p className="text-sm text-muted-foreground">
                        This pin has been rejected. You can restore it or permanently delete it from the database.
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        {/* Restore button - Moves pin back to approved */}
                        <Button
                          onClick={() => handleRestorePin(pin.id)}
                          disabled={stillUnnamed(pin)}
                          className="flex-1 font-bold"
                          variant="default"
                        >
                          <CheckCircle className="h-4 w-4 mr-2" />
                          Restore & Approve
                        </Button>
                        {/* Delete button - Permanently removes pin */}
                        <Button
                          onClick={() => handlePermanentDelete(pin.id)}
                          className="flex-1 font-bold text-white"
                          variant="destructive"
                          disabled={deletingPinId === pin.id}
                        >
                          <XCircle className="h-4 w-4 mr-2" />
                          {deletingPinId === pin.id ? 'Deleting...' : 'Permanently Delete'}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}

          {total > pins.length && (
            <Button variant="outline" className="w-full" disabled={loadingMore || bulkBusy} onClick={loadMore}>
              {loadingMore ? 'Loading...' : `Load more (${total - pins.length} left)`}
            </Button>
          )}
        </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
