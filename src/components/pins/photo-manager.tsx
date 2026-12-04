'use client';

import { useState, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { X, Upload, Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { uploadPhoto, PhotoUploadError } from '@/lib/upload-photo';

interface ExistingPhoto {
  id: string;
  url: string;
  alt?: string | null;
}

interface PhotoManagerProps {
  pinId: string;
  existingPhotos: ExistingPhoto[];
  onPhotosUpdated: (photos: ExistingPhoto[]) => void;
}

export function PhotoManager({ pinId, existingPhotos, onPhotosUpdated }: PhotoManagerProps) {
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    // Check if adding these files would exceed max photos
    if (existingPhotos.length + files.length > 5) {
      toast.error('You can only have up to 5 photos per pin');
      return;
    }

    setUploading(true);

    try {
      // Resize to 1024px JPEG in the browser and upload straight to
      // Cloudinary; only the resulting URLs are sent to our API.
      const photoUrls: string[] = [];
      for (const file of files) {
        try {
          photoUrls.push(await uploadPhoto(file));
        } catch (error) {
          toast.error(error instanceof PhotoUploadError ? error.message : `Failed to upload ${file.name}`);
        }
      }

      if (photoUrls.length === 0) {
        return;
      }

      const res = await fetch(`/api/pins/${pinId}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoUrls }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to save photos');
      }

      const updatedPin = await res.json();
      onPhotosUpdated(updatedPin.photos || []);
      toast.success(`${photoUrls.length} photo(s) uploaded successfully`);
    } catch (error) {
      console.error('Error uploading photos:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to upload photos');
    } finally {
      setUploading(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDeletePhoto = async (photoId: string) => {
    if (!confirm('Are you sure you want to delete this photo?')) {
      return;
    }

    setDeleting(photoId);

    try {
      const res = await fetch(`/api/pins/${pinId}/photos`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoIds: [photoId] }),
      });

      if (!res.ok) {
        throw new Error('Failed to delete photo');
      }

      const updatedPin = await res.json();
      onPhotosUpdated(updatedPin.photos || []);
      toast.success('Photo deleted successfully');
    } catch (error) {
      console.error('Error deleting photo:', error);
      toast.error('Failed to delete photo');
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Photo Grid */}
      {existingPhotos.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
          {existingPhotos.map((photo, index) => (
            <div key={photo.id} className="relative group aspect-square">
              <img
                src={photo.url}
                alt={photo.alt || `Photo ${index + 1}`}
                className="w-full h-full object-cover rounded-lg border-2 border-border"
              />
              <button
                type="button"
                onClick={() => handleDeletePhoto(photo.id)}
                disabled={deleting === photo.id}
                aria-label="Delete photo"
                className="absolute top-1.5 right-1.5 p-2 bg-red-600 text-white rounded-full shadow-md ring-2 ring-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting === photo.id ? (
                  <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <X className="h-4 w-4" />
                )}
              </button>
              {index === 0 && (
                <div className="absolute bottom-2 left-2 px-2 py-1 bg-magic-gold text-primary text-xs font-semibold rounded">
                  Primary
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Upload Area */}
      {existingPhotos.length < 5 && (
        <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary transition-colors">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleFileSelect}
            className="hidden"
          />

          {uploading ? (
            <div className="space-y-4">
              <div className="animate-spin mx-auto h-12 w-12 border-4 border-primary border-t-transparent rounded-full"></div>
              <p className="text-sm text-muted-foreground">Uploading photos...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <ImageIcon className="mx-auto h-12 w-12 text-muted-foreground" />
              <div>
                <p className="text-lg font-medium text-card-foreground">
                  {existingPhotos.length > 0 ? 'Add more photos' : 'Add pin photos'}
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  {existingPhotos.length} of 5 photos
                </p>
              </div>
              <Button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                variant="outline"
                className="border-primary text-primary hover:bg-primary hover:text-primary-foreground"
              >
                <Upload className="mr-2 h-4 w-4" />
                Choose Photos
              </Button>
              <p className="text-xs text-muted-foreground">
                Photos are resized and saved as JPEG
              </p>
            </div>
          )}
        </div>
      )}

      {existingPhotos.length === 0 && (
        <p className="text-xs text-muted-foreground italic">
          The first photo will be used as the primary image in listings
        </p>
      )}
    </div>
  );
}
