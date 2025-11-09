'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Save, Sparkles, Image as ImageIcon } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { PhotoManager } from '@/components/pins/photo-manager';

interface EditPinPageProps {
  params: Promise<{
    id: string;
  }>;
}

interface Photo {
  id: string;
  url: string;
  alt?: string | null;
}

export default function EditPinPage({ params }: EditPinPageProps) {
  const { id } = use(params);
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    releaseYear: '',
    isLimitedEdition: false,
    editionSize: '',
    manufacturer: '',
    upcSku: '',
  });

  useEffect(() => {
    const fetchPin = async () => {
      try {
        const res = await fetch(`/api/pins/${id}`);
        if (!res.ok) {
          throw new Error('Pin not found');
        }
        const data = await res.json();

        setFormData({
          title: data.title || '',
          description: data.description || '',
          releaseYear: data.releaseYear?.toString() || '',
          isLimitedEdition: data.isLimitedEdition || false,
          editionSize: data.editionSize?.toString() || '',
          manufacturer: data.manufacturer || '',
          upcSku: data.upcSku || '',
        });
        setPhotos(data.photos || []);
      } catch (error: any) {
        toast.error(error.message || 'Failed to load pin');
        router.push('/pins');
      } finally {
        setLoading(false);
      }
    };

    fetchPin();
  }, [id, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      const payload = {
        title: formData.title,
        description: formData.description || undefined,
        releaseYear: formData.releaseYear ? parseInt(formData.releaseYear) : undefined,
        isLimitedEdition: formData.isLimitedEdition,
        editionSize: formData.editionSize ? parseInt(formData.editionSize) : undefined,
        manufacturer: formData.manufacturer || undefined,
        upcSku: formData.upcSku || undefined,
      };

      const res = await fetch(`/api/pins/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to update pin');
      }

      toast.success('Pin updated successfully!');
      router.push(`/pins/${id}`);
    } catch (error: any) {
      toast.error(error.message || 'Failed to update pin');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="h-8 w-48 bg-muted animate-pulse rounded" />
        <div className="h-96 bg-muted animate-pulse rounded" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Button variant="ghost" asChild className="mb-4 -ml-4">
          <Link href={`/pins/${id}`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Pin
          </Link>
        </Button>
        <h1 className="font-heading text-4xl font-bold text-primary">Edit Pin</h1>
        <p className="text-muted-foreground mt-2">
          Update the details of your pin
        </p>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit}>
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-card-foreground flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-magic-gold" />
              Pin Details
            </CardTitle>
            <CardDescription>Update the information about your pin</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Photos */}
            <div className="space-y-2">
              <Label className="text-card-foreground font-semibold flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-magic-gold" />
                Pin Photos
              </Label>
              <PhotoManager pinId={id} existingPhotos={photos} onPhotosUpdated={setPhotos} />
            </div>

            {/* Title */}
            <div className="space-y-2">
              <Label htmlFor="title" className="text-card-foreground font-semibold">
                Title <span className="text-magic-red">*</span>
              </Label>
              <Input
                id="title"
                required
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder="Mickey Mouse 50th Anniversary"
                className="border-border focus:border-primary focus:ring-primary"
              />
            </div>

            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="description" className="text-card-foreground font-semibold">
                Description
              </Label>
              <textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Describe your pin..."
                rows={4}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            {/* Release Year & Manufacturer */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="releaseYear" className="text-card-foreground font-semibold">
                  Release Year
                </Label>
                <Input
                  id="releaseYear"
                  type="number"
                  min="1900"
                  max={new Date().getFullYear()}
                  value={formData.releaseYear}
                  onChange={(e) => setFormData({ ...formData, releaseYear: e.target.value })}
                  placeholder="2021"
                  className="border-border focus:border-primary focus:ring-primary"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="manufacturer" className="text-card-foreground font-semibold">
                  Manufacturer
                </Label>
                <Input
                  id="manufacturer"
                  value={formData.manufacturer}
                  onChange={(e) => setFormData({ ...formData, manufacturer: e.target.value })}
                  placeholder="Disney, WDI, etc."
                  className="border-border focus:border-primary focus:ring-primary"
                />
              </div>
            </div>

            {/* UPC/SKU */}
            <div className="space-y-2">
              <Label htmlFor="upcSku" className="text-card-foreground font-semibold">
                UPC/SKU
              </Label>
              <Input
                id="upcSku"
                value={formData.upcSku}
                onChange={(e) => setFormData({ ...formData, upcSku: e.target.value })}
                placeholder="Enter UPC or SKU number"
                className="border-border focus:border-primary focus:ring-primary"
              />
            </div>

            {/* Limited Edition */}
            <div className="space-y-4">
              <div className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  id="isLimitedEdition"
                  checked={formData.isLimitedEdition}
                  onChange={(e) =>
                    setFormData({ ...formData, isLimitedEdition: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                <Label
                  htmlFor="isLimitedEdition"
                  className="text-card-foreground font-semibold cursor-pointer"
                >
                  Limited Edition
                </Label>
              </div>

              {formData.isLimitedEdition && (
                <div className="space-y-2 pl-6">
                  <Label htmlFor="editionSize" className="text-card-foreground font-semibold">
                    Edition Size
                  </Label>
                  <Input
                    id="editionSize"
                    type="number"
                    min="1"
                    value={formData.editionSize}
                    onChange={(e) => setFormData({ ...formData, editionSize: e.target.value })}
                    placeholder="500"
                    className="border-border focus:border-primary focus:ring-primary"
                  />
                  <p className="text-xs text-muted-foreground">
                    Total number of pins produced
                  </p>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-4 border-t border-border">
              <Button
                type="submit"
                disabled={saving || !formData.title}
                className="bg-secondary text-secondary-foreground hover:bg-accent"
              >
                <Save className="mr-2 h-4 w-4" />
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => router.back()}
                className="border-border hover:bg-card"
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Info Card */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-sm text-card-foreground">Additional Information</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>To add or edit additional details like photos, characters, sets, and tags, you can:</p>
          <ul className="list-disc list-inside space-y-1 ml-2">
            <li>Use the import feature to bulk update pins with CSV</li>
            <li>Use the API endpoints directly for advanced editing</li>
          </ul>
          <p className="pt-2 text-xs italic">
            Full editing interface for all fields coming soon!
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
