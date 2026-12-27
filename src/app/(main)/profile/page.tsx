'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { TradingSettings } from '@/components/account/trading-settings';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ArrowLeft, Save, User as UserIcon, Mail, Calendar, Upload, X } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { uploadPhoto, PhotoUploadError } from '@/lib/upload-photo';
import { useSession, signOut } from 'next-auth/react';
import { ConfirmDeleteDialog } from '@/components/account/confirm-delete-dialog';

export default function ProfilePage() {
  const router = useRouter();
  const { data: session, update } = useSession();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [profileData, setProfileData] = useState({
    name: '',
    email: '',
    profileImage: '',
    role: '',
    createdAt: '',
  });
  const [formData, setFormData] = useState({
    name: '',
  });
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  useEffect(() => {
    const fetchProfile = async () => {
      try {

        if (!session?.user) {
          throw new Error('Not authenticated');
        }

        const res = await fetch('/api/profile');

        if (!res.ok) {
          const errorData = await res.json();
          throw new Error(errorData.error || 'Failed to load profile');
        }

        const data = await res.json();

        setProfileData({
          name: data.name || '',
          email: data.email || '',
          profileImage: data.profileImage || '',
          role: data.role || '',
          createdAt: data.createdAt || '',
        });
        setFormData({ name: data.name || '' });
        setPreviewImage(data.profileImage || null);
      } catch (error: any) {
        console.error('Failed to fetch profile:', error);
        toast.error(error.message || 'Failed to load profile');
      } finally {
        setLoading(false);
      }
    };


    if (session?.user) {
      fetchProfile();
    } else if (session === null) {
      // Session is explicitly null (not authenticated)
      setLoading(false);
      router.push('/auth/signin');
    }
    // If session is undefined, we're still loading - do nothing
  }, [session, router]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);

    try {
      // Resized to 1024px JPEG in the browser and uploaded to Cloudinary;
      // the profile stores only the URL.
      setPreviewImage(await uploadPhoto(file));
    } catch (error) {
      toast.error(error instanceof PhotoUploadError ? error.message : 'Failed to upload image');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRemoveImage = () => {
    setPreviewImage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          profileImage: previewImage || null,
        }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to update profile');
      }

      const updatedUser = await res.json();

      // Update session
      await update({
        ...session,
        user: {
          ...session?.user,
          name: updatedUser.name,
          image: updatedUser.profileImage,
        },
      });

      toast.success('Profile updated successfully!');
      router.push('/dashboard');
    } catch (error: any) {
      toast.error(error.message || 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const initials = profileData.name
    ?.split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase() || 'U';

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="h-8 w-48 bg-muted animate-pulse rounded" />
        <div className="h-96 bg-muted animate-pulse rounded" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6 px-4 sm:px-0">
      {/* Header */}
      <div>
        <Button variant="ghost" asChild className="mb-4 -ml-4">
          <Link href="/dashboard">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Dashboard
          </Link>
        </Button>
        <h1 className="font-heading text-2xl md:text-4xl font-bold text-primary">Profile</h1>
        <p className="text-muted-foreground mt-2 text-sm md:text-base">
          Manage your account settings
        </p>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit}>
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-card-foreground">Profile Information</CardTitle>
            <CardDescription>Update your personal information and profile picture</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Profile Picture */}
            <div className="space-y-4">
              <Label className="text-card-foreground font-semibold">Profile Picture</Label>
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-6">
                <Avatar className="h-24 w-24 border-4 border-magic-gold flex-shrink-0">
                  {previewImage ? (
                    <AvatarImage src={previewImage} alt={profileData.name} />
                  ) : (
                    <AvatarFallback className="bg-magic-gold text-primary text-2xl font-bold">
                      {initials}
                    </AvatarFallback>
                  )}
                </Avatar>

                <div className="flex flex-col gap-2 w-full sm:w-auto">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="border-primary text-primary hover:bg-primary hover:text-primary-foreground"
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    {uploading ? 'Uploading...' : 'Upload Photo'}
                  </Button>
                  {previewImage && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleRemoveImage}
                      className="border-magic-red text-magic-red hover:bg-magic-red hover:text-white"
                    >
                      <X className="mr-2 h-4 w-4" />
                      Remove Photo
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Resized and saved as JPEG
                  </p>
                </div>
              </div>
            </div>

            {/* Name */}
            <div className="space-y-2">
              <Label htmlFor="name" className="text-card-foreground font-semibold">
                Name <span className="text-magic-red">*</span>
              </Label>
              <Input
                id="name"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="Your name"
                className="border-border focus:border-primary focus:ring-primary"
              />
            </div>

            {/* Email (Read-only) */}
            <div className="space-y-2">
              <Label htmlFor="email" className="text-card-foreground font-semibold">
                Email
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  value={profileData.email}
                  disabled
                  className="pl-10 border-border bg-muted cursor-not-allowed"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Email cannot be changed
              </p>
            </div>

            {/* Role (Read-only) */}
            <div className="space-y-2">
              <Label htmlFor="role" className="text-card-foreground font-semibold">
                Account Type
              </Label>
              <div className="relative">
                <UserIcon className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="role"
                  value={profileData.role}
                  disabled
                  className="pl-10 border-border bg-muted cursor-not-allowed"
                />
              </div>
            </div>

            {/* Member Since */}
            <div className="space-y-2">
              <Label htmlFor="createdAt" className="text-card-foreground font-semibold">
                Member Since
              </Label>
              <div className="relative">
                <Calendar className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="createdAt"
                  value={new Date(profileData.createdAt).toLocaleDateString()}
                  disabled
                  className="pl-10 border-border bg-muted cursor-not-allowed"
                />
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-border">
              <Button
                type="submit"
                disabled={saving || !formData.name}
                className="bg-secondary text-secondary-foreground hover:bg-accent w-full sm:w-auto"
              >
                <Save className="mr-2 h-4 w-4" />
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => router.back()}
                className="border-border hover:bg-card w-full sm:w-auto"
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      <TradingSettings />

      {/* End every session, on every device */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Sign out everywhere</CardTitle>
          <CardDescription>
            Signs you out on every phone, tablet and computer, this one included. Use it if you signed in
            on a device you no longer use or think someone else has access. Otherwise you are signed out
            after 14 days without a visit, and 30 days after signing in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            variant="outline"
            disabled={signingOutAll}
            className="w-full sm:w-auto"
            onClick={async () => {
              if (!window.confirm('Sign out on every device, including this one?')) return;
              setSigningOutAll(true);
              try {
                const res = await fetch('/api/profile/sign-out-everywhere', { method: 'POST' });
                if (res.status === 429) throw new Error('Too many attempts. Try again later.');
                if (!res.ok) throw new Error('Could not sign out everywhere');
                await signOut({ redirectTo: '/auth/signin' });
              } catch (error) {
                toast.error(error instanceof Error ? error.message : 'Could not sign out everywhere');
                setSigningOutAll(false);
              }
            }}
          >
            {signingOutAll ? 'Signing out...' : 'Sign out everywhere'}
          </Button>
        </CardContent>
      </Card>

      {/* Delete your own account */}
      <Card className="border-red-300 bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Delete account</CardTitle>
          <CardDescription>
            Permanently deletes your account, collection, wishlist and trade listings.
            Catalog pins you submitted stay in the catalog.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" onClick={() => setDeleteOpen(true)}
            className="bg-red-600 text-white hover:bg-red-700 w-full sm:w-auto">
            Delete my account
          </Button>
        </CardContent>
      </Card>

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete your account?"
        description={
          <>
            <p>This cannot be undone. Your collection, wishlist and trade listings are deleted,
              along with your pending pins that nobody else owns.</p>
            <p>Catalog pins you submitted stay in the catalog.</p>
          </>
        }
        inputLabel="Enter your password to confirm"
        inputType="password"
        onConfirm={async (password) => {
          const res = await fetch('/api/profile', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 429) throw new Error('Too many attempts. Try again later.');
          if (!res.ok) throw new Error(data.error || 'Could not delete your account');
          await signOut({ redirect: false });
          toast.success('Your account has been deleted');
          window.location.href = '/';
        }}
      />
    </div>
  );
}
