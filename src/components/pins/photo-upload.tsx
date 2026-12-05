'use client';

import { useState, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { X, Upload, Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { uploadPhoto, PhotoUploadError } from '@/lib/upload-photo';

interface PhotoUploadProps {
  photos: string[];
  onPhotosChange: (photos: string[]) => void;
  maxPhotos?: number;
  busy?: boolean; // a photo is being added from elsewhere
}

export function PhotoUpload({ photos, onPhotosChange, maxPhotos = 5, busy = false }: PhotoUploadProps) {
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    // Check if adding these files would exceed max photos
    if (photos.length + files.length > maxPhotos) {
      toast.error(`You can only upload up to ${maxPhotos} photos`);
      return;
    }

    setUploading(true);

    try {
      // Each photo is resized to 1024px JPEG in the browser and uploaded
      // straight to Cloudinary; only the resulting URL is kept.
      const uploaded: string[] = [];
      for (const file of files) {
        try {
          uploaded.push(await uploadPhoto(file));
        } catch (error) {
          toast.error(error instanceof PhotoUploadError ? error.message : `Failed to upload ${file.name}`);
        }
      }
      if (uploaded.length > 0) {
        onPhotosChange([...photos, ...uploaded]);
      }
    } finally {
      setUploading(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const removePhoto = (index: number) => {
    onPhotosChange(photos.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-4">
      {/* Photo Grid */}
      {photos.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
          {photos.map((photo, index) => (
            <div key={index} className="relative group aspect-square">
              <img
                src={photo}
                alt={`Photo ${index + 1}`}
                className="w-full h-full object-cover rounded-lg border-2 border-border"
              />
              <button
                type="button"
                onClick={() => removePhoto(index)}
                aria-label="Delete photo"
                className="absolute top-1.5 right-1.5 p-2 bg-red-600 text-white rounded-full shadow-md ring-2 ring-white hover:bg-red-700"
              >
                <X className="h-4 w-4" />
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
      {photos.length < maxPhotos && (
        <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary transition-colors">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleFileSelect}
            className="hidden"
          />

          {uploading || busy ? (
            <div className="space-y-4">
              <div className="animate-spin mx-auto h-12 w-12 border-4 border-primary border-t-transparent rounded-full"></div>
              <p className="text-sm text-muted-foreground">Uploading photos...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <ImageIcon className="mx-auto h-12 w-12 text-muted-foreground" />
              <div>
                <p className="text-lg font-medium text-card-foreground">
                  Add pin photos
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  {photos.length > 0
                    ? `${photos.length} of ${maxPhotos} photos added`
                    : `Upload up to ${maxPhotos} photos`}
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

      {photos.length === 0 && (
        <p className="text-xs text-muted-foreground italic">
          The first photo will be used as the primary image in listings
        </p>
      )}
    </div>
  );
}
