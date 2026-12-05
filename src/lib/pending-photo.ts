// Hands the photo taken on /identify to the add-a-pin page when the pin
// isn't in the catalog. Kept in memory only (lost on reload), and taken
// once: reading it clears it.

let pending: File | null = null;

export function setPendingPhoto(file: File | null) {
  pending = file;
}

export function takePendingPhoto(): File | null {
  const file = pending;
  pending = null;
  return file;
}
