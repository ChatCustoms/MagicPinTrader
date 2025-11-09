'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Save, Sparkles, Image as ImageIcon } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { PhotoUpload } from '@/components/pins/photo-upload';

export default function NewPinPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    releaseYear: '',
    isLimitedEdition: false,
    editionSize: '',
    manufacturer: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const payload = {
        title: formData.title,
        description: formData.description || undefined,
        releaseYear: formData.releaseYear ? parseInt(formData.releaseYear) : undefined,
        isLimitedEdition: formData.isLimitedEdition,
        editionSize: formData.editionSize ? parseInt(formData.editionSize) : undefined,
        manufacturer: formData.manufacturer || undefined,
        photoUrls: photos.length > 0 ? photos : undefined,
      };

      const res = await fetch('/api/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || 'Failed to create pin');
      }

      const newPin = await res.json();
      toast.success('Pin created successfully!');
      router.push(`/pins/${newPin.id}`);
    } catch (error: any) {
      toast.error(error.message || 'Failed to create pin');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Button variant="ghost" asChild className="mb-4 -ml-4">
          <Link href="/pins">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Pins
          </Link>
        </Button>
        <h1 className="font-heading text-4xl font-bold text-primary">Add New Pin</h1>
        <p className="text-muted-foreground mt-2">
          Add a new pin to your collection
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
            <CardDescription>Enter the details of your pin</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Photos */}
            <div className="space-y-2">
              <Label className="text-card-foreground font-semibold flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-magic-gold" />
                Pin Photos
              </Label>
              <PhotoUpload photos={photos} onPhotosChange={setPhotos} />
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
                disabled={loading || !formData.title}
                className="bg-secondary text-secondary-foreground hover:bg-accent"
              >
                <Save className="mr-2 h-4 w-4" />
                {loading ? 'Creating...' : 'Create Pin'}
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

      {/* Help Card */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-sm text-card-foreground">Need to add more details?</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>You can add additional information after creating the pin:</p>
          <ul className="list-disc list-inside space-y-1 ml-2">
            <li>Characters and franchises</li>
            <li>Sets and collections</li>
            <li>Tags and categories</li>
            <li>Purchase information</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
