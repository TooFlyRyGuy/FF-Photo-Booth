import { supabase } from '../lib/supabase';
import {
  EVENT_ASSETS_BUCKET,
  EventAssetField,
  EventAssetUploader,
  HostEventImageResult,
  buildEventAssetPath,
  hostEventImage,
  sha256Hex12,
  sniffAssetType,
} from '../lib/eventAssets';

const ONE_YEAR_SECONDS = 31536000;

const isAlreadyExists = (error: { message?: string; statusCode?: string | number } | null): boolean =>
  Boolean(error) && (String(error?.statusCode) === '409' || /already exists|duplicate/i.test(error?.message || ''));

/**
 * Upload bytes to the public `event-assets` bucket and return the public URL.
 * File names are content hashes, so an identical file that is already there counts as success, and
 * the file never changes, which is why it can be cached for a year. Throws on any other failure
 * (bucket missing, no permission, offline); callers fall back to inline storage.
 */
export const uploadEventAssetBytes: EventAssetUploader = async (path, bytes, mime) => {
  const body = new Blob([bytes as unknown as BlobPart], { type: mime });
  const { error } = await supabase.storage
    .from(EVENT_ASSETS_BUCKET)
    .upload(path, body, { contentType: mime, cacheControl: String(ONE_YEAR_SECONDS), upsert: false });
  if (error && !isAlreadyExists(error)) throw error;
  const { data } = supabase.storage.from(EVENT_ASSETS_BUCKET).getPublicUrl(path);
  if (!data?.publicUrl) throw new Error('No public URL returned for event asset');
  return data.publicUrl;
};

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * Upload any event asset file (image or video: png, jpeg, webp, gif, avif, mp4, webm, mov) to Storage.
 * The real type comes from the file's bytes, never from its name or the browser's guess, and sets the
 * extension and Content-Type. The File itself is uploaded (not copied), so large videos are not
 * re-encoded. Throws if the type is not recognised or the upload fails. No inline fallback here.
 */
export const uploadEventAssetFile = async (
  file: File,
  eventId: string,
  field: EventAssetField,
  kind: 'image' | 'any' = 'any',
): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffAssetType(bytes);
  if (!type || (kind === 'image' && type.mime.startsWith('video/'))) {
    throw new Error('Unsupported file type. Use PNG, JPEG, WebP, GIF, AVIF, MP4, WebM or MOV.');
  }
  const hash = await sha256Hex12(bytes);
  const path = buildEventAssetPath(eventId, field, hash, type.ext);
  const body = file.type === type.mime ? file : new Blob([file], { type: type.mime });
  const { error } = await supabase.storage
    .from(EVENT_ASSETS_BUCKET)
    .upload(path, body, { contentType: type.mime, cacheControl: String(ONE_YEAR_SECONDS), upsert: false });
  if (error && !isAlreadyExists(error)) throw error;
  const { data } = supabase.storage.from(EVENT_ASSETS_BUCKET).getPublicUrl(path);
  if (!data?.publicUrl) throw new Error('No public URL returned for event asset');
  return data.publicUrl;
};

/**
 * Editor image upload: a picked image goes straight to Storage and returns its URL. If the upload fails
 * (for example the bucket does not exist yet) or the file is not a type the bucket accepts (such as SVG),
 * it returns an inline data URL, exactly as the editor always did.
 */
export const uploadEventImageFile = async (
  file: File,
  eventId: string,
  field: EventAssetField,
): Promise<{ value: string; hosted: boolean }> => {
  try {
    return { value: await uploadEventAssetFile(file, eventId, field, 'image'), hosted: true };
  } catch (error) {
    console.warn(`Event ${field} upload to Storage failed, keeping it inline instead:`, error);
  }
  return { value: await readAsDataUrl(file), hosted: false };
};

/** Save-time pass: host a leftover inline base64 image. Anything else is returned untouched. */
export const hostInlineEventImage = (
  value: string | null | undefined,
  eventId: string,
  field: EventAssetField,
): Promise<HostEventImageResult> =>
  hostEventImage({
    value,
    eventId,
    field,
    upload: uploadEventAssetBytes,
    onError: (error) => console.warn(`Event ${field} upload to Storage failed, keeping it inline instead:`, error),
  });
