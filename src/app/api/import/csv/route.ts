import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { csvPinRowSchema } from '@/lib/validations';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { logError } from '@/lib/log';

const MAX_ROWS = 500;

interface CsvRow {
  row: number;
  data: any;
  valid: boolean;
  errors?: string[];
}

// POST /api/import/csv - Import pins from CSV data
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 10 imports (including dry runs) per hour per user
    const limited = await rateLimit('import-user', session.user.id, 10, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const body = await req.json();
    const { rows, dryRun = false } = body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json(
        { error: 'No rows provided' },
        { status: 400 }
      );
    }

    if (rows.length > MAX_ROWS) {
      return NextResponse.json(
        { error: `Too many rows: the limit is ${MAX_ROWS} per import` },
        { status: 400 }
      );
    }

    const isAdmin = session.user.role === 'ADMIN';

    const validatedRows: CsvRow[] = [];
    const results = {
      total: rows.length,
      valid: 0,
      invalid: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      errors: [] as string[],
    };

    // Validate all rows
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const validated = csvPinRowSchema.safeParse(row);

      // A photo URL must point at this user's own Cloudinary uploads
      if (
        validated.success &&
        validated.data.photoUrl &&
        !isOwnCloudinaryUrl(validated.data.photoUrl, session.user.id)
      ) {
        validatedRows.push({
          row: i + 1,
          data: row,
          valid: false,
          errors: ['photoUrl: must be a photo uploaded to this app'],
        });
        results.invalid++;
        results.errors.push(`Row ${i + 1}: photoUrl must be a photo uploaded to this app`);
        continue;
      }

      if (validated.success) {
        validatedRows.push({
          row: i + 1,
          data: validated.data,
          valid: true,
        });
        results.valid++;
      } else {
        validatedRows.push({
          row: i + 1,
          data: row,
          valid: false,
          errors: validated.error.issues.map(e => `${e.path.join('.')}: ${e.message}`),
        });
        results.invalid++;
        results.errors.push(`Row ${i + 1}: ${validated.error.issues.map(e => e.message).join(', ')}`);
      }
    }

    // If dry run, return validation results
    if (dryRun) {
      return NextResponse.json({
        dryRun: true,
        results,
        rows: validatedRows,
      });
    }

    // Process valid rows
    for (const validRow of validatedRows) {
      if (!validRow.valid) continue;

      const data = validRow.data;

      try {
        // Find or create lookups
        const franchise = data.franchise
          ? await prisma.franchise.upsert({
              where: { name: data.franchise },
              create: { name: data.franchise },
              update: {},
            })
          : null;

        const sets = data.sets
          ? await Promise.all(
              data.sets.split(',').map((name: string) =>
                prisma.set.upsert({
                  where: { name: name.trim() },
                  create: { name: name.trim() },
                  update: {},
                })
              )
            )
          : [];

        const characters = data.characters
          ? await Promise.all(
              data.characters.split(',').map((name: string) =>
                prisma.character.upsert({
                  where: { name: name.trim() },
                  create: { name: name.trim() },
                  update: {},
                })
              )
            )
          : [];

        const tags = data.tags
          ? await Promise.all(
              data.tags.split(',').map((name: string) =>
                prisma.tag.upsert({
                  where: { name: name.trim() },
                  create: { name: name.trim() },
                  update: {},
                })
              )
            )
          : [];

        // Check if pin exists (by UPC/SKU)
        const existingPin = data.upcSku
          ? await prisma.pin.findUnique({ where: { upcSku: data.upcSku } })
          : null;

        const pinData: any = {
          title: data.title,
          description: data.description || null,
          releaseYear: data.releaseYear || null,
          manufacturer: data.manufacturer || null,
          backstampText: data.backstampText || null,
          isLimitedEdition: data.isLimitedEdition || false,
          editionSize: data.editionSize || null,
          priceOriginal: data.priceOriginal || null,
          finish: data.finish || null,
          colorway: data.colorway || null,
          dimensions: data.dimensions || null,
          weight: data.weight || null,
          upcSku: data.upcSku || null,
          franchiseId: franchise?.id || null,
        };

        if (existingPin && existingPin.createdById !== session.user.id && !isAdmin) {
          // The catalog is shared: a row may only update a pin its importer
          // created. Anything else is left untouched.
          results.skipped++;
          results.errors.push(`Row ${validRow.row}: a pin with this UPC/SKU is already in the catalog; skipped`);
        } else if (existingPin) {
          // Update existing pin (own pin, or admin). Status is unchanged.
          await prisma.pin.update({
            where: { id: existingPin.id },
            data: {
              ...pinData,
              sets: {
                deleteMany: {},
                create: sets.map(set => ({ setId: set.id })),
              },
              characters: {
                deleteMany: {},
                create: characters.map(char => ({ characterId: char.id })),
              },
              tags: {
                deleteMany: {},
                create: tags.map(tag => ({ tagId: tag.id })),
              },
            },
          });
          results.updated++;
        } else {
          // Create new pin (status defaults to PENDING for moderation)
          await prisma.pin.create({
            data: {
              ...pinData,
              createdById: session.user.id,

              // Create acquisition if data provided
              ...(data.source || data.acquiredAt || data.pricePaid
                ? {
                    acquisition: {
                      create: {
                        source: data.source || null,
                        date: data.acquiredAt ? new Date(data.acquiredAt) : null,
                        pricePaid: data.pricePaid || null,
                      },
                    },
                  }
                : {}),

              sets: {
                create: sets.map(set => ({ setId: set.id })),
              },
              characters: {
                create: characters.map(char => ({ characterId: char.id })),
              },
              tags: {
                create: tags.map(tag => ({ tagId: tag.id })),
              },

              // Add photo if URL provided
              ...(data.photoUrl
                ? {
                    photos: {
                      create: { url: data.photoUrl },
                    },
                  }
                : {}),
            },
          });
          results.created++;
        }
      } catch (error) {
        logError(`Error processing row ${validRow.row}`, error);
        results.errors.push(`Row ${validRow.row}: Failed to create/update pin`);
      }
    }

    return NextResponse.json({
      dryRun: false,
      results,
      message: `Import complete: ${results.created} created, ${results.updated} updated, ${results.skipped} skipped, ${results.invalid} failed`,
    });
  } catch (error) {
    logError('Error importing CSV', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
