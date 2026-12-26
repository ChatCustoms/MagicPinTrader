import { afterEach, describe, expect, it, vi } from 'vitest';

// Fake, test-only Cloudinary settings. src/lib/cloudinary reads them when it
// is first imported, so each test stubs them and imports a fresh copy.
async function load() {
  vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'test-cloud');
  vi.stubEnv('CLOUDINARY_API_KEY', 'test-key');
  vi.stubEnv('CLOUDINARY_API_SECRET', 'test-secret');
  vi.resetModules();
  return import('@/lib/cloudinary');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

const userId = 'user_abc123';

describe('signUpload', () => {
  it('signs one random file name in the user\'s folder, with overwriting off', async () => {
    const { signUpload } = await load();
    const sig = signUpload(userId);

    expect(sig.public_id).toMatch(/^magicpintrader\/users\/user_abc123\/[A-Za-z0-9_-]{22}$/);
    expect(sig.overwrite).toBe('false');
    expect(sig).not.toHaveProperty('folder');
  });

  it('gives every signature a different file name', async () => {
    const { signUpload } = await load();
    const names = new Set(Array.from({ length: 200 }, () => signUpload(userId).public_id));
    expect(names.size).toBe(200);
  });

  it('signs exactly the parameters the browser sends', async () => {
    const { default: cloudinary, signUpload } = await load();
    const { signature, apiKey, cloudName, ...sent } = signUpload(userId);

    expect(apiKey).toBe('test-key');
    expect(cloudName).toBe('test-cloud');
    expect(Object.keys(sent).sort()).toEqual(
      ['allowed_formats', 'overwrite', 'public_id', 'timestamp', 'transformation']
    );
    expect(signature).toBe(cloudinary.utils.api_sign_request(sent, 'test-secret'));
    // Changing the file name, or dropping overwrite=false, breaks the signature
    expect(cloudinary.utils.api_sign_request({ ...sent, public_id: `${sent.public_id}x` }, 'test-secret')).not.toBe(signature);
    const withoutOverwrite: Record<string, unknown> = { ...sent };
    delete withoutOverwrite.overwrite;
    expect(cloudinary.utils.api_sign_request(withoutOverwrite, 'test-secret')).not.toBe(signature);
  });

  it('produces a photo URL the app accepts for that user only', async () => {
    const { isOwnCloudinaryUrl, signUpload } = await load();
    const { public_id } = signUpload(userId);
    const url = `https://res.cloudinary.com/test-cloud/image/upload/v1700000000/${public_id}.jpg`;

    expect(isOwnCloudinaryUrl(url, userId)).toBe(true);
    expect(isOwnCloudinaryUrl(url)).toBe(true);
    expect(isOwnCloudinaryUrl(url, 'someone_else')).toBe(false);
  });
});
