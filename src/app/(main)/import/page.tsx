'use client';

import { useState, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Upload, FileText, Download, CheckCircle, XCircle, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    success: boolean;
    created: number;
    updated: number;
    errors: string[];
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      if (selectedFile.type !== 'text/csv' && !selectedFile.name.endsWith('.csv')) {
        toast.error('Please select a CSV file');
        return;
      }
      setFile(selectedFile);
      setResult(null);
    }
  };

  const handleImport = async () => {
    if (!file) return;

    setImporting(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/import/csv', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();

      if (res.ok) {
        setResult(data);
        toast.success(`Successfully imported ${data.created + data.updated} pins!`);
      } else {
        toast.error(data.error || 'Import failed');
        setResult({ success: false, created: 0, updated: 0, errors: [data.error] });
      }
    } catch (error) {
      toast.error('Failed to import file');
      setResult({ success: false, created: 0, updated: 0, errors: ['Network error'] });
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    const template = `title,releaseYear,isLimitedEdition,editionSize,manufacturer,franchise,sets,characters,tags,source,pricePaid,photoUrl,upcSku
Mickey Mouse 50th,2021,true,500,Disney,Mickey & Friends,Anniversary Collection,Mickey Mouse,Vintage;Limited Edition,Disney Store,29.99,https://example.com/photo.jpg,123456789
Cinderella Castle,2020,false,,WDI,Disney Parks,Castle Series,Cinderella,Park Exclusive,WDW,15.00,,987654321`;

    const blob = new Blob([template], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pin-import-template.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-heading text-2xl md:text-4xl font-bold text-primary">Import Pins</h1>
        <p className="mt-2 text-muted-foreground text-sm md:text-base">
          Bulk import your pin collection from a CSV file
        </p>
      </div>

      {/* The importer is off while it is rebuilt for the collection model */}
      <Card className="border-amber-400 bg-amber-50">
        <CardContent className="py-4 text-sm text-amber-900">
          CSV import is temporarily unavailable while it is rebuilt to add pins straight to your collection.
          For now, add pins from the <a href="/catalog" className="underline font-medium">catalog</a> or with <a href="/pins/new" className="underline font-medium">Add Pin</a>.
        </CardContent>
      </Card>

      {/* Instructions */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-card-foreground">
            <FileText className="h-5 w-5 text-magic-gold" />
            CSV Format Instructions
          </CardTitle>
          <CardDescription>
            Follow these guidelines to prepare your CSV file
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-semibold text-card-foreground mb-2">Required Column:</h4>
            <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">title</code> - Pin name/title (required)
              </li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold text-card-foreground mb-2">Optional Columns:</h4>
            <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">releaseYear</code> - Year released
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">isLimitedEdition</code> - true/false
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">editionSize</code> - Number of pins made
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">manufacturer</code> - Disney, WDI, etc.
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">franchise</code> - Mickey & Friends, Princesses, etc.
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">sets</code> - Comma-separated set names
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">characters</code> - Comma-separated character names
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">tags</code> - Semicolon-separated tags
              </li>
              <li>
                <code className="bg-muted px-1.5 py-0.5 rounded text-primary">source, pricePaid, photoUrl, upcSku</code>
              </li>
            </ul>
          </div>

          <Button
            variant="outline"
            onClick={downloadTemplate}
            className="border-primary text-primary hover:bg-primary hover:text-primary-foreground"
          >
            <Download className="mr-2 h-4 w-4" />
            Download Template CSV
          </Button>
        </CardContent>
      </Card>

      {/* Upload Section */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-card-foreground">Upload CSV File</CardTitle>
          <CardDescription>Select your prepared CSV file to import pins</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary transition-colors">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileSelect}
              className="hidden"
            />

            {file ? (
              <div className="space-y-4">
                <div className="flex items-center justify-center gap-3">
                  <FileText className="h-8 w-8 text-magic-gold" />
                  <div className="text-left">
                    <p className="font-medium text-card-foreground">{file.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {(file.size / 1024).toFixed(2)} KB
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 justify-center">
                  <Button
                    onClick={() => fileInputRef.current?.click()}
                    variant="outline"
                    className="border-border w-full sm:w-auto"
                  >
                    Change File
                  </Button>
                  <Button
                    onClick={handleImport}
                    disabled={importing}
                    className="bg-secondary text-secondary-foreground hover:bg-accent w-full sm:w-auto"
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    {importing ? 'Importing...' : 'Import Pins'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <Upload className="mx-auto h-12 w-12 text-muted-foreground" />
                <div>
                  <p className="text-lg font-medium text-card-foreground">
                    Drop your CSV file here
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">or click to browse</p>
                </div>
                <Button
                  onClick={() => fileInputRef.current?.click()}
                  className="bg-secondary text-secondary-foreground hover:bg-accent"
                >
                  Select CSV File
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Results */}
      {result && (
        <Card className={`border-2 ${result.success ? 'border-green-500 bg-green-50 dark:bg-green-950' : 'border-magic-red bg-red-50 dark:bg-red-950'}`}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {result.success ? (
                <>
                  <CheckCircle className="h-5 w-5 text-green-600" />
                  <span className="text-green-900 dark:text-green-100">Import Successful!</span>
                </>
              ) : (
                <>
                  <XCircle className="h-5 w-5 text-magic-red" />
                  <span className="text-red-900 dark:text-red-100">Import Failed</span>
                </>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Created</p>
                <p className="text-2xl font-bold text-green-600">{result.created}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Updated</p>
                <p className="text-2xl font-bold text-blue-600">{result.updated}</p>
              </div>
            </div>

            {result.errors && result.errors.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center gap-2 mb-2">
                  <AlertCircle className="h-4 w-4 text-magic-red flex-shrink-0" />
                  <h4 className="font-semibold text-card-foreground">Errors:</h4>
                </div>
                <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground break-words">
                  {result.errors.map((error, i) => (
                    <li key={i} className="break-words">{error}</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Features */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-card-foreground">Import Features</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="flex gap-3">
              <CheckCircle className="h-5 w-5 text-magic-gold flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-card-foreground">Auto-create Lookups</h4>
                <p className="text-sm text-muted-foreground">
                  Sets, characters, franchises, and tags are automatically created if they don't exist
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <CheckCircle className="h-5 w-5 text-magic-gold flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-card-foreground">Idempotent Updates</h4>
                <p className="text-sm text-muted-foreground">
                  Re-importing the same file updates existing pins instead of creating duplicates
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <CheckCircle className="h-5 w-5 text-magic-gold flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-card-foreground">Batch Processing</h4>
                <p className="text-sm text-muted-foreground">
                  Import hundreds or thousands of pins at once
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <CheckCircle className="h-5 w-5 text-magic-gold flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-card-foreground">Error Handling</h4>
                <p className="text-sm text-muted-foreground">
                  Detailed error messages help you fix data issues
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
