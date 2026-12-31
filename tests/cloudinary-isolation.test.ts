// Cloudinary environment isolation: Production and Preview share one
// Cloudinary account, each in its own folder root, and neither can upload
// into, accept, list or delete the other's files.
//
// Cloudinary is never called: every API used is mocked. Runs on the local
// mpt_test database (tests/setup.ts) only for the "still used" lookups and
// the routes' rate limits.
import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// isOwnCloudinaryUrl reads the account name when the module loads
vi.hoisted(() => {
  process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key';
  process.env.CLOUDINARY_API_SECRET = 'test-secret';
});

// deleteFilesLater schedules its work with after(): collect it to run here
const afterWork = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => {
    afterWork.push(fn);
  },
}));

import { prisma } from '@/lib/prisma';
import cloudinary, {
  assertOwnedPublicId, folderRoot, isOwnCloudinaryUrl, isOwnedPublicId, resolveFolderRoot, signUpload, userUploadFolder,
} from '@/lib/cloudinary';
import {
  deleteFilesLater, deleteUnusedFiles, publicIdOf, SWEEP_LIMITS, sweepRefusal, sweepUnusedFiles,
} from '@/lib/cloudinary-cleanup';
import { POST as signatureRoute } from '@/app/api/upload/signature/route';
import { GET as sweepDryRunRoute, POST as sweepRoute } from '@/app/api/admin/cleanup-photos/route';
import { makeUser, signInAs } from './helpers';

const PROD = 'magicpintrader';
const PREVIEW = 'magicpintrader-preview';

const destroy = vi.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' } as never);
const deleteResources = vi.spyOn(cloudinary.api, 'delete_resources').mockImplementation(
  (async (ids: string[]) => ({ deleted: Object.fromEntries(ids.map((id) => [id, 'deleted'])) })) as never
);
const listResources = vi.spyOn(cloudinary.api, 'resources');

// Which environment the code thinks it runs in
function asProduction(root?: string) {
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('CLOUDINARY_FOLDER_ROOT', root ?? '');
}
function asPreview(root: string | undefined = PREVIEW) {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('CLOUDINARY_FOLDER_ROOT', root ?? '');
}
function asLocal(root?: string) {
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('CLOUDINARY_FOLDER_ROOT', root ?? '');
}

// A random, never-used file name in a root
const fileId = (root: string) => `${root}/users/u${randomUUID().slice(0, 8)}/${randomUUID().replace(/-/g, '')}`;
const urlOf = (id: string, cloud = 'test-cloud') => `https://res.cloudinary.com/${cloud}/image/upload/v1/${id}.jpg`;
const DAY_AGO = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

// The listing Cloudinary would return for a prefix (one page)
function listing(ids: string[], createdAt = DAY_AGO) {
  listResources.mockResolvedValue({
    resources: ids.map((public_id) => ({ public_id, bytes: 1000, created_at: createdAt })),
  } as never);
}

beforeEach(() => {
  destroy.mockClear();
  deleteResources.mockClear();
  listResources.mockReset();
  afterWork.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('folder root configuration', () => {
  it('production defaults to "magicpintrader" when unset', () => {
    expect(resolveFolderRoot({ VERCEL_ENV: 'production' })).toEqual({ ok: true, root: PROD });
    expect(resolveFolderRoot({ VERCEL_ENV: 'production', CLOUDINARY_FOLDER_ROOT: '' })).toEqual({ ok: true, root: PROD });
    expect(resolveFolderRoot({ VERCEL_ENV: 'production', CLOUDINARY_FOLDER_ROOT: PROD })).toEqual({ ok: true, root: PROD });
  });

  it('production rejects any other root', () => {
    for (const value of [PREVIEW, 'magicpintrader-prod', 'other']) {
      expect(resolveFolderRoot({ VERCEL_ENV: 'production', CLOUDINARY_FOLDER_ROOT: value }).ok).toBe(false);
    }
  });

  it('a preview needs an explicit root, and never the production one', () => {
    expect(resolveFolderRoot({ VERCEL_ENV: 'preview' }).ok).toBe(false);
    expect(resolveFolderRoot({ VERCEL_ENV: 'preview', CLOUDINARY_FOLDER_ROOT: '' }).ok).toBe(false);
    expect(resolveFolderRoot({ VERCEL_ENV: 'preview', CLOUDINARY_FOLDER_ROOT: PROD }).ok).toBe(false);
    expect(resolveFolderRoot({ VERCEL_ENV: 'preview', CLOUDINARY_FOLDER_ROOT: PREVIEW })).toEqual({ ok: true, root: PREVIEW });
  });

  it('local development needs an explicit root (no default)', () => {
    expect(resolveFolderRoot({}).ok).toBe(false);
    expect(resolveFolderRoot({ VERCEL_ENV: 'development' }).ok).toBe(false);
    expect(resolveFolderRoot({ CLOUDINARY_FOLDER_ROOT: 'magicpintrader-dev' })).toEqual({ ok: true, root: 'magicpintrader-dev' });
    expect(resolveFolderRoot({ CLOUDINARY_FOLDER_ROOT: PROD })).toEqual({ ok: true, root: PROD });
  });

  it('rejects nested paths, slashes and other characters, in every environment', () => {
    const bad = ['magicpintrader/users', 'magicpintrader/', '/magicpintrader', '../magicpintrader', 'MagicPinTrader',
      'magic pin', 'magicpintrader.preview', 'magicpintrader_preview', 'magicpintrader\n', 'mägic'];
    for (const value of bad) {
      for (const VERCEL_ENV of ['production', 'preview', undefined]) {
        expect(resolveFolderRoot({ VERCEL_ENV, CLOUDINARY_FOLDER_ROOT: value }).ok, `${VERCEL_ENV}: ${JSON.stringify(value)}`).toBe(false);
      }
    }
  });

  it('is read on every call, not once at start-up', () => {
    asPreview();
    expect(folderRoot()).toBe(PREVIEW);
    asPreview(PROD);
    expect(folderRoot()).toBeNull();
    asProduction();
    expect(folderRoot()).toBe(PROD);
  });

  it('with no valid root, nothing builds, accepts or signs a file name', () => {
    asLocal();
    const id = fileId(PROD);
    expect(folderRoot()).toBeNull();
    expect(() => userUploadFolder('u1')).toThrow();
    expect(() => signUpload('u1')).toThrow();
    expect(isOwnedPublicId(id)).toBe(false);
    expect(isOwnCloudinaryUrl(urlOf(id))).toBe(false);
    expect(publicIdOf(urlOf(id))).toBeNull();
  });
});

describe('ownership of file names', () => {
  it('production accepts its own files and refuses the preview\'s', () => {
    asProduction();
    expect(isOwnedPublicId(fileId(PROD))).toBe(true);
    expect(isOwnedPublicId(fileId(PREVIEW))).toBe(false);
    expect(publicIdOf(urlOf(fileId(PREVIEW)))).toBeNull();
    expect(isOwnCloudinaryUrl(urlOf(fileId(PREVIEW)))).toBe(false);
  });

  it('a preview accepts its own files and refuses production\'s', () => {
    asPreview();
    const own = fileId(PREVIEW);
    expect(isOwnedPublicId(own)).toBe(true);
    expect(publicIdOf(urlOf(own))).toBe(own);
    expect(isOwnedPublicId(fileId(PROD))).toBe(false);
    expect(publicIdOf(urlOf(fileId(PROD)))).toBeNull();
    expect(isOwnCloudinaryUrl(urlOf(fileId(PROD)))).toBe(false);
  });

  it('a preview signs uploads into its own root only', () => {
    asPreview();
    expect(signUpload('user_abc').public_id).toMatch(/^magicpintrader-preview\/users\/user_abc\/[A-Za-z0-9_-]{22}$/);
    asProduction();
    expect(signUpload('user_abc').public_id).toMatch(/^magicpintrader\/users\/user_abc\/[A-Za-z0-9_-]{22}$/);
  });

  it('refuses malformed names, traversal, nesting and extensions', () => {
    asProduction();
    const bad: unknown[] = [
      'magicpintrader/users/u1/../x', 'magicpintrader/users/../users/u1/x', 'magicpintrader/users/u1/abc.jpg',
      'magicpintrader/users/u1/abc/def', 'magicpintrader/users//abc', 'magicpintrader/users/u1/', 'magicpintrader/users/u1',
      '/magicpintrader/users/u1/abc', 'magicpintrader/users/u1/abc ', 'magicpintrader/users/u1/a%2e', 'magicpintrader/users/u1/a\nb',
      'magicpintrader/userss/u1/a', 'magicpintraderx/users/u1/a', 'magicpintrader-preview/users/u1/a', 'magicpintrader/u1/a',
      'other/magicpintrader/users/u1/a', `magicpintrader/users/u1/${'a'.repeat(400)}`, '', null, undefined, 42, {},
    ];
    for (const id of bad) expect(isOwnedPublicId(id), JSON.stringify(id)).toBe(false);
    expect(() => assertOwnedPublicId('magicpintrader-preview/users/u1/a')).toThrow();
    expect(() => assertOwnedPublicId('magicpintrader/users/u1/a')).not.toThrow();
  });

  it('URL checks still require Cloudinary\'s host, this account and no extras', () => {
    asProduction();
    const id = fileId(PROD);
    expect(isOwnCloudinaryUrl(urlOf(id))).toBe(true);
    expect(isOwnCloudinaryUrl(urlOf(id, 'other-cloud'))).toBe(false);
    expect(isOwnCloudinaryUrl(urlOf(id).replace('res.cloudinary.com', 'evil.example'))).toBe(false);
    expect(isOwnCloudinaryUrl(urlOf(id).replace('https:', 'http:'))).toBe(false);
    expect(isOwnCloudinaryUrl(`${urlOf(id)}?x=1`)).toBe(false);
    expect(isOwnCloudinaryUrl(urlOf(id).replace('.jpg', '.png'))).toBe(false);
    // "..": URL parsing resolves it before the check, and the check and
    // publicIdOf both use that resolved path, so it can never reach the
    // other environment's root
    expect(isOwnCloudinaryUrl(urlOf('magicpintrader/users/../../magicpintrader-preview/users/u1/abc'))).toBe(false);
    expect(publicIdOf(urlOf('magicpintrader/users/x/../u1/abc'))).toBe('magicpintrader/users/u1/abc');
    asPreview();
    expect(isOwnCloudinaryUrl(urlOf('magicpintrader-preview/users/../../magicpintrader/users/u1/abc'))).toBe(false);
    expect(isOwnCloudinaryUrl(urlOf('magicpintrader-preview/../magicpintrader/users/u1/abc'))).toBe(false);
  });
});

describe('targeted deletion', () => {
  it('a preview never deletes production files', async () => {
    asPreview();
    const own = fileId(PREVIEW);
    const prod = fileId(PROD);
    await deleteUnusedFiles([urlOf(prod), urlOf(own), 'not a url', null]);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledWith(own, { invalidate: true });
  });

  it('production never deletes preview files', async () => {
    asProduction();
    const own = fileId(PROD);
    await deleteUnusedFiles([urlOf(fileId(PREVIEW)), urlOf(own)]);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledWith(own, { invalidate: true });
  });

  it('deleteFilesLater (account deletion, rejections, edits) schedules nothing for the other environment\'s files', async () => {
    asPreview();
    deleteFilesLater([urlOf(fileId(PROD)), null]);
    expect(afterWork).toHaveLength(0);
    const own = fileId(PREVIEW);
    deleteFilesLater([urlOf(fileId(PROD)), urlOf(own)]);
    expect(afterWork).toHaveLength(1);
    await afterWork[0]();
    expect(destroy.mock.calls).toEqual([[own, { invalidate: true }]]);
  });

  it('checks ownership right before each call, after the database lookup', async () => {
    asPreview();
    const own = fileId(PREVIEW);
    // The root changes while the "still used" lookup runs: the file is no
    // longer this environment's by the time it would be deleted
    const original = prisma.photo.findMany.bind(prisma.photo);
    const lookup = vi.spyOn(prisma.photo, 'findMany').mockImplementation(((args: never) => {
      vi.stubEnv('CLOUDINARY_FOLDER_ROOT', 'magicpintrader-other');
      return original(args);
    }) as never);
    try {
      expect(await deleteUnusedFiles([urlOf(own)])).toBe(0);
      expect(destroy).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('does nothing at all without a valid root', async () => {
    const id = fileId(PROD);
    asLocal();
    expect(await deleteUnusedFiles([urlOf(id)])).toBe(0);
    deleteFilesLater([urlOf(id)]);
    asPreview(PROD);
    expect(await deleteUnusedFiles([urlOf(id)])).toBe(0);
    deleteFilesLater([urlOf(id)]);
    expect(afterWork).toHaveLength(0);
    expect(destroy).not.toHaveBeenCalled();
  });

  it('keeps a file a record still uses', async () => {
    asProduction();
    const used = fileId(PROD);
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { profileImage: urlOf(used) } });
    const unused = fileId(PROD);
    await deleteUnusedFiles([urlOf(used), urlOf(unused)]);
    expect(destroy.mock.calls).toEqual([[unused, { invalidate: true }]]);
  });
});

describe('cleanup sweep', () => {
  it('lists only this environment\'s root, with a trailing slash', async () => {
    asPreview();
    listing([]);
    await sweepUnusedFiles(true);
    expect(listResources).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'magicpintrader-preview/users/' }));

    asProduction();
    listing([]);
    await sweepUnusedFiles(true);
    expect(listResources).toHaveBeenLastCalledWith(expect.objectContaining({ prefix: 'magicpintrader/users/' }));
  });

  it('a preview sweep never deletes production files, even if the listing returned them', async () => {
    asPreview();
    const own = [fileId(PREVIEW), fileId(PREVIEW)];
    listing([...own, fileId(PROD), `${PREVIEW}/users/u1/a/b`, `${PREVIEW}/users/u1/a.jpg`]);
    const result = await sweepUnusedFiles(false);
    expect(result.totalFiles).toBe(2);
    expect(result.ignoredFiles).toBe(3);
    expect(result.refusal).toBeNull();
    expect(deleteResources).toHaveBeenCalledTimes(1);
    expect(deleteResources).toHaveBeenCalledWith(own, { invalidate: true });
  });

  it('a production sweep never deletes preview files', async () => {
    asProduction();
    const own = fileId(PROD);
    listing([own, fileId(PREVIEW)]);
    const result = await sweepUnusedFiles(false);
    expect(result.ignoredFiles).toBe(1);
    expect(deleteResources.mock.calls).toEqual([[[own], { invalidate: true }]]);
  });

  it('a dry run never deletes', async () => {
    asPreview();
    listing([fileId(PREVIEW), fileId(PREVIEW)]);
    const result = await sweepUnusedFiles(true);
    expect(result.unused).toHaveLength(2);
    expect(result.deleted).toBeUndefined();
    expect(deleteResources).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
  });

  it('keeps recent files', async () => {
    asPreview();
    listing([fileId(PREVIEW)], new Date().toISOString());
    const result = await sweepUnusedFiles(false);
    expect(result.recentUnused).toBe(1);
    expect(deleteResources).not.toHaveBeenCalled();
  });

  it('refuses when too many files look unused, and deletes nothing', async () => {
    asPreview();
    const limits = { maxUnusedFiles: 5, maxUnusedShare: 0.25, smallFolderAllowance: 2 };
    listing(Array.from({ length: 6 }, () => fileId(PREVIEW)));
    const result = await sweepUnusedFiles(false, limits);
    expect(result.refusal).toMatch(/safety limit/);
    expect(result.deleted).toBeUndefined();
    expect(deleteResources).not.toHaveBeenCalled();

    // The dry run reports the same refusal
    expect((await sweepUnusedFiles(true, limits)).refusal).toMatch(/safety limit/);
  });

  it('refuses when an unusual share of the folder looks unused (the wrong database)', async () => {
    asProduction();
    // 30 files nothing in mpt_test uses: 100% unused, past the allowance
    listing(Array.from({ length: 30 }, () => fileId(PROD)));
    const result = await sweepUnusedFiles(false);
    expect(result.refusal).toMatch(/30 of 30 files/);
    expect(deleteResources).not.toHaveBeenCalled();
  });

  it('documents its limits and applies them at the edges', () => {
    expect(SWEEP_LIMITS).toEqual({ maxUnusedFiles: 200, maxUnusedShare: 0.25, smallFolderAllowance: 20 });
    expect(sweepRefusal(0, 0)).toBeNull();
    expect(sweepRefusal(20, 20)).toBeNull(); // a small folder can be cleaned out
    expect(sweepRefusal(21, 21)).not.toBeNull();
    expect(sweepRefusal(25, 100)).toBeNull(); // exactly 25%
    expect(sweepRefusal(26, 100)).not.toBeNull();
    expect(sweepRefusal(200, 10_000)).toBeNull();
    expect(sweepRefusal(201, 10_000)).not.toBeNull();
  });

  it('checks ownership right before each batch delete', async () => {
    asPreview();
    listing([fileId(PREVIEW)]);
    // The root changes during the second "still used" lookup, just before deleting
    let lookups = 0;
    const original = prisma.photo.findMany.bind(prisma.photo);
    const lookup = vi.spyOn(prisma.photo, 'findMany').mockImplementation(((args: never) => {
      if (++lookups === 2) vi.stubEnv('CLOUDINARY_FOLDER_ROOT', 'magicpintrader-other');
      return original(args);
    }) as never);
    try {
      const result = await sweepUnusedFiles(false);
      expect(result.deleted).toBe(0);
      expect(deleteResources).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('refuses to run without a valid root, and lists nothing', async () => {
    asPreview(PROD);
    await expect(sweepUnusedFiles(true)).rejects.toThrow();
    asLocal();
    await expect(sweepUnusedFiles(false)).rejects.toThrow();
    expect(listResources).not.toHaveBeenCalled();
    expect(deleteResources).not.toHaveBeenCalled();
  });
});

describe('routes', () => {
  it('the upload signature route answers 503 without a valid root', async () => {
    signInAs(await makeUser());
    asLocal();
    expect((await signatureRoute()).status).toBe(503);
    asPreview(PROD);
    expect((await signatureRoute()).status).toBe(503);
    asPreview();
    const res = await signatureRoute();
    expect(res.status).toBe(200);
    expect((await res.json()).public_id).toMatch(/^magicpintrader-preview\/users\//);
  });

  it('the cleanup route answers 503 without a valid root, and lists nothing', async () => {
    signInAs(await makeUser('ADMIN'));
    asPreview(PROD);
    expect((await sweepDryRunRoute()).status).toBe(503);
    expect((await sweepRoute()).status).toBe(503);
    expect(listResources).not.toHaveBeenCalled();
  });

  it('the cleanup route answers 409 and deletes nothing when the safety limit refuses', async () => {
    signInAs(await makeUser('ADMIN'));
    asPreview();
    listing(Array.from({ length: SWEEP_LIMITS.maxUnusedFiles + 1 }, () => fileId(PREVIEW)));
    const dry = await sweepDryRunRoute();
    expect(dry.status).toBe(200);
    expect((await dry.json()).refusal).toMatch(/safety limit/);

    const res = await sweepRoute();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/Nothing was deleted/);
    expect(body.deleted).toBeUndefined();
    expect(deleteResources).not.toHaveBeenCalled();
  });
});
