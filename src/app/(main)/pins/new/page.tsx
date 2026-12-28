'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Save, Sparkles, Image as ImageIcon, Search, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { PhotoUpload } from '@/components/pins/photo-upload';
import { takePendingPhoto } from '@/lib/pending-photo';
import { uploadPhoto, PhotoUploadError } from '@/lib/upload-photo';

interface PinSuggestion {
  id: string;
  title: string;
  manufacturer?: string;
  releaseYear?: number;
  upcSku?: string;
  isLimitedEdition: boolean;
  editionSize?: number;
  finish?: string;
  colorway?: string;
  dimensions?: string;
  photos: { url: string }[];
  franchise?: { id: string; name: string };
}

export default function NewPinPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [addingIdentifyPhoto, setAddingIdentifyPhoto] = useState(false);

  // Coming from "Add a new pin" on /identify: add the photo taken there
  useEffect(() => {
    const file = takePendingPhoto();
    if (!file) return;
    setAddingIdentifyPhoto(true);
    uploadPhoto(file)
      .then((url) => setPhotos((current) => [url, ...current].slice(0, 5)))
      .catch((error) =>
        toast.error(error instanceof PhotoUploadError ? error.message : 'Could not add your photo. Add it again below.')
      )
      .finally(() => setAddingIdentifyPhoto(false));
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<PinSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [similarPins, setSimilarPins] = useState<any[]>([]);
  // Whether the submitter owns this pin, only wants it, or is only adding it
  // to the catalog (CATALOG: no copy goes to their collection or wishlist)
  const [kind, setKind] = useState<'OWNED' | 'WISHLIST' | 'CATALOG'>('OWNED');
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    releaseYear: '',
    isLimitedEdition: false,
    editionSize: '',
    manufacturer: '',
  });

  // Search for existing pins as user types in title
  useEffect(() => {
    const debounce = setTimeout(() => {
      if (searchQuery.length >= 2) {
        searchPins(searchQuery);
      } else {
        setSuggestions([]);
        setShowSuggestions(false);
      }
    }, 300);

    return () => clearTimeout(debounce);
  }, [searchQuery]);

  const searchPins = async (query: string) => {
    setSearching(true);
    try {
      const res = await fetch(`/api/pins/search?q=${encodeURIComponent(query)}&limit=5`);
      if (!res.ok) throw new Error('Search failed');

      const data = await res.json();
      setSuggestions(data.suggestions || []);
      setShowSuggestions(data.suggestions.length > 0);
    } catch (error) {
      console.error('Error searching pins:', error);
    } finally {
      setSearching(false);
    }
  };

  // The pin is already in the shared catalog: open it, where it can be
  // added to the collection, instead of creating a duplicate
  const openExistingPin = (pin: PinSuggestion) => {
    setShowSuggestions(false);
    toast.info('That pin is already in the catalog. Add it to your collection from its page.');
    router.push(`/pins/${pin.id}`);
  };

  const submit = async (confirmNotDuplicate: boolean) => {
    setLoading(true);
    setSimilarPins([]);

    try {
      const payload = {
        title: formData.title,
        description: formData.description || undefined,
        releaseYear: formData.releaseYear ? parseInt(formData.releaseYear) : undefined,
        isLimitedEdition: formData.isLimitedEdition,
        editionSize: formData.editionSize ? parseInt(formData.editionSize) : undefined,
        manufacturer: formData.manufacturer || undefined,
        photoUrls: photos.length > 0 ? photos : undefined,
        ...(kind === 'CATALOG' ? { catalogOnly: true } : { item: { kind } }),
        confirmNotDuplicate: confirmNotDuplicate || undefined,
      };

      const res = await fetch('/api/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.status === 409) {
        // Duplicate found
        toast.error(data.error);
        if (data.existingPin) {
          toast.info('This pin already exists in the database.');
        }
        setLoading(false);
        return;
      }

      if (res.status === 200 && data.warning) {
        // Similar pins found - show warning
        setSimilarPins(data.similarPins || []);
        toast.warning(data.message);
        setLoading(false);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Failed to create pin');
      }

      toast.success(data.message || 'Pin submitted for moderation!');
      // Its page is where the copy's details (condition, price paid...) go
      // With photos, the pin's page prepares them for photo matching on arrival
      router.push(data.pin?.id ? `/pins/${data.pin.id}${photos.length > 0 ? '?fingerprint=1' : ''}` : '/pins');
    } catch (error: any) {
      toast.error(error.message || 'Failed to create pin');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit(false);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Button variant="ghost" asChild className="mb-4 -ml-4">
          <Link href="/pins">
            <ArrowLeft className="mr-2 h-4 w-4" />
            My Collection
          </Link>
        </Button>
        <h1 className="font-heading text-4xl font-bold text-primary">Add New Pin</h1>
        <p className="text-muted-foreground mt-2">
          Search the catalog first: if the pin is already there, add it to your collection from its page. New pins are reviewed by moderators.
        </p>
      </div>

      {/* Similar Pins Warning */}
      {similarPins.length > 0 && (
        <Card className="border-magic-gold bg-magic-gold/10">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-magic-gold">
              <AlertCircle className="h-5 w-5" />
              Similar Pins Found
            </CardTitle>
            <CardDescription>
              If one of these is your pin, open it and add it to your collection. Lookalikes (glitter, colorway, edition) count as different pins.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {similarPins.map((pin: any) => (
              <div key={pin.id} className="flex items-center justify-between p-3 bg-background rounded-md">
                <div>
                  <p className="font-semibold">{pin.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {pin.manufacturer} {pin.releaseYear && `• ${pin.releaseYear}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {pin.status !== 'APPROVED' && <Badge variant="outline">Pending</Badge>}
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/pins/${pin.id}`}>View</Link>
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => setSimilarPins([])}
                className="flex-1"
              >
                Go Back
              </Button>
              <Button
                onClick={() => submit(true)}
                disabled={loading}
                className="flex-1 bg-secondary text-secondary-foreground hover:bg-accent"
              >
                It&apos;s a different pin — add it
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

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
              <PhotoUpload photos={photos} onPhotosChange={setPhotos} busy={addingIdentifyPhoto} />
            </div>

            {/* Title with Autocomplete */}
            <div className="space-y-2 relative">
              <Label htmlFor="title" className="text-card-foreground font-semibold">
                Title <span className="text-magic-red">*</span>
              </Label>
              <div className="relative">
                <Input
                  id="title"
                  required
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setFormData({ ...formData, title: e.target.value });
                  }}
                  placeholder="Start typing pin name to search..."
                  className="border-border focus:border-primary focus:ring-primary pr-10"
                />
                {searching && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary"></div>
                  </div>
                )}
                {!searching && searchQuery.length >= 2 && (
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                )}
              </div>

              {/* Autocomplete Suggestions */}
              {showSuggestions && suggestions.length > 0 && (
                <Card className="absolute z-10 w-full mt-1 max-h-64 overflow-y-auto shadow-lg">
                  <CardContent className="p-2 space-y-1">
                    <p className="text-xs text-muted-foreground px-2 py-1">
                      Already in the catalog - click to open it:
                    </p>
                    {suggestions.map((pin) => (
                      <button
                        key={pin.id}
                        type="button"
                        onClick={() => openExistingPin(pin)}
                        className="w-full text-left p-3 hover:bg-accent rounded-md transition-colors"
                      >
                        <div className="font-semibold">{pin.title}</div>
                        <div className="text-sm text-muted-foreground">
                          {pin.manufacturer} {pin.releaseYear && `• ${pin.releaseYear}`}
                          {pin.isLimitedEdition && ' • Limited Edition'}
                        </div>
                      </button>
                    ))}
                  </CardContent>
                </Card>
              )}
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

            {/* Own it or want it */}
            <div className="space-y-2">
              <Label className="text-card-foreground font-semibold">This pin is</Label>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="kind" checked={kind === 'OWNED'} onChange={() => setKind('OWNED')} />
                  In my collection
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="kind" checked={kind === 'WISHLIST'} onChange={() => setKind('WISHLIST')} />
                  On my wishlist
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="kind" checked={kind === 'CATALOG'} onChange={() => setKind('CATALOG')} />
                  Catalog only
                </label>
              </div>
              {kind === 'CATALOG' && (
                <p className="text-xs text-muted-foreground">
                  The pin is submitted to the catalog without adding it to your collection or wishlist. You can add it later from its page.
                </p>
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
          <p>After saving, the pin&apos;s page lets you:</p>
          <ul className="list-disc list-inside space-y-1 ml-2">
            <li>Add your copy&apos;s details: condition, price paid, where, notes (private to you)</li>
            <li>Add it to sets, while it is pending review</li>
            <li>List it for trade, once it is approved</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
