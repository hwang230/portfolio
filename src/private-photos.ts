export interface PrivatePhotos {
  wallpaperUrl: string;
  portrait: ImageBitmap;
}

const SALT_BYTES = 16;
const IV_BYTES = 12;
const PBKDF2_ITERATIONS = 600_000;
const ENTRY_COMMAND_HASH = 'A72rFNbrJuGU1cwYxS06Y1pLdDdH79wDGzoag0OpkYw=';

export async function matchesPrivatePhotoCommand(command: string): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return false;

  const hash = await subtle.digest('SHA-256', new TextEncoder().encode(command));
  return btoa(String.fromCharCode(...new Uint8Array(hash))) === ENTRY_COMMAND_HASH;
}

export async function decryptPrivatePhotos(password: string): Promise<PrivatePhotos | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Open the portfolio over HTTPS to unlock photos.');

  const response = await fetch('./private-photos.bin');
  if (!response.ok) throw new Error('Could not load the encrypted photos. Try again.');
  const bundle = await response.arrayBuffer();
  const ciphertextOffset = SALT_BYTES + IV_BYTES;
  const passwordKey = await subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'],
  );
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bundle.slice(0, SALT_BYTES), iterations: PBKDF2_ITERATIONS },
    passwordKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );

  let images: ArrayBuffer;
  try {
    images = await subtle.decrypt(
      { name: 'AES-GCM', iv: bundle.slice(SALT_BYTES, ciphertextOffset) },
      key,
      bundle.slice(ciphertextOffset),
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OperationError') return null;
    throw error;
  }

  // Plaintext starts with the wallpaper's byte length, followed by both PNGs.
  const wallpaperEnd = 4 + new DataView(images).getUint32(0);
  const wallpaper = new Blob([images.slice(4, wallpaperEnd)], { type: 'image/png' });
  const portrait = await createImageBitmap(new Blob([images.slice(wallpaperEnd)], { type: 'image/png' }));
  return { wallpaperUrl: URL.createObjectURL(wallpaper), portrait };
}

export function releasePrivatePhotos(photos: PrivatePhotos): void {
  URL.revokeObjectURL(photos.wallpaperUrl);
  photos.portrait.close();
}
