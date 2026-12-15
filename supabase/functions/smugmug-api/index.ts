import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.87.1";
import { crypto as stdCrypto } from "jsr:@std/crypto@1.0.3";

const SMUGMUG_API_KEY = Deno.env.get('SMUGMUG_API_KEY')!;
const SMUGMUG_API_SECRET = Deno.env.get('SMUGMUG_API_SECRET')!;
const SMUGMUG_API_BASE = "https://api.smugmug.com/api/v2";
const SMUGMUG_UPLOAD_BASE = "https://upload.smugmug.com/";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const API_TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 25000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

function generateNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number = API_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}

function generateTimestamp(): string {
  return Math.floor(Date.now() / 1000).toString();
}

function percentEncode(str: string): string {
  return encodeURIComponent(str)
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A');
}

function createUrlName(name: string, maxLength: number = 60): string {
  const timestamp = Date.now().toString().slice(-6);
  const maxNameLength = maxLength - 7;
  const urlName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').substring(0, maxNameLength);
  const cleanName = urlName.charAt(0).toUpperCase() + urlName.slice(1);
  return `${cleanName}-${timestamp}`;
}

async function generateSignature(
  method: string,
  url: string,
  params: Record<string, string>,
  consumerSecret: string,
  tokenSecret: string = ""
): Promise<string> {
  const sortedParams = Object.keys(params)
    .sort()
    .map(key => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&');

  const signatureBaseString = [
    method.toUpperCase(),
    percentEncode(url),
    percentEncode(sortedParams)
  ].join('&');

  const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`;

  const encoder = new TextEncoder();
  const keyData = encoder.encode(signingKey);
  const messageData = encoder.encode(signatureBaseString);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', cryptoKey, messageData);
  const signatureArray = new Uint8Array(signature);

  return btoa(String.fromCharCode(...signatureArray));
}

async function makeSmugMugRequest(
  method: string,
  endpoint: string,
  accessToken: string,
  accessTokenSecret: string,
  body?: any
): Promise<any> {
  const url = endpoint.startsWith('http') ? endpoint : endpoint.startsWith('/api/v2') ? `https://api.smugmug.com${endpoint}` : `${SMUGMUG_API_BASE}${endpoint}`;
  const nonce = generateNonce();
  const timestamp = generateTimestamp();

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: SMUGMUG_API_KEY,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: timestamp,
    oauth_token: accessToken,
    oauth_version: '1.0',
  };

  const signature = await generateSignature(
    method,
    url,
    oauthParams,
    SMUGMUG_API_SECRET,
    accessTokenSecret
  );

  oauthParams.oauth_signature = signature;

  const authHeader = 'OAuth ' + Object.keys(oauthParams)
    .sort()
    .map(key => `${key}=\"${percentEncode(oauthParams[key])}\"`)    .join(', ');

  console.log(`Making ${method} request to ${url}`);
  console.log('Authorization header:', authHeader.substring(0, 100) + '...');

  const headers: HeadersInit = {
    'Authorization': authHeader,
    'Accept': 'application/json',
  };

  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetchWithTimeout(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`SmugMug API error: ${response.status} - ${errorText}`);
  }

  return await response.json();
}

async function createGallery(
  accessToken: string,
  accessTokenSecret: string,
  galleryName: string,
  visibility: string,
  supabase: any,
  cachedUsername?: string
): Promise<{ galleryId: string; galleryUrl: string }> {
  try {
    console.log(`Creating SmugMug gallery: ${galleryName}`);

    let username = cachedUsername;

    if (!username) {
      console.log('Fetching SmugMug username...');
      const userResponse = await makeSmugMugRequest('GET', '/api/v2!authuser', accessToken, accessTokenSecret);
      username = userResponse.Response.User.NickName;
      console.log(`Got username: ${username}`);

      await supabase
        .from('global_settings')
        .update({ smugmug_username: username })
        .limit(1);
    } else {
      console.log(`Using cached username: ${username}`);
    }

    const FOLDER_PATH = `/api/v2/folder/user/${username}/Photo-Booth-Galleries/AI-photo-booth`;
    console.log('Using folder path:', FOLDER_PATH);

    const privacyLevel = visibility === 'public' ? 'Public' : 'Unlisted';

    const albumsResponse = await makeSmugMugRequest('GET', `${FOLDER_PATH}!albums`, accessToken, accessTokenSecret);
    const albums = albumsResponse.Response.Album || [];

    for (const album of albums) {
      if (album.Name === galleryName) {
        console.log(`Found existing album: ${galleryName}`);
        const albumUri = album.Uri || `/api/v2/album/${album.AlbumKey}`;
        const webUrl = album.WebUri || album.UrlPath || '';
        const fullUrl = webUrl.startsWith('http') ? webUrl : `https://www.smugmug.com${webUrl}`;

        console.log(`Returning album URI: ${albumUri}, AlbumKey: ${album.AlbumKey}`);

        return {
          galleryId: albumUri,
          galleryUrl: fullUrl,
        };
      }
    }

    const urlName = createUrlName(galleryName, 60);
    const albumData = {
      Name: galleryName,
      UrlName: urlName,
      Privacy: privacyLevel,
      SortMethod: 'Date Uploaded',
      SortDirection: 'Descending',
      Description: 'AI Photo Booth Gallery',
    };

    console.log('Creating album with data:', albumData);

    let response;
    try {
      response = await makeSmugMugRequest(
        'POST',
        `${FOLDER_PATH}!albums`,
        accessToken,
        accessTokenSecret,
        albumData
      );
    } catch (createError: any) {
      if (createError.message.includes('409')) {
        console.log('Album creation returned 409, searching again...');
        const retryResponse = await makeSmugMugRequest('GET', `${FOLDER_PATH}!albums`, accessToken, accessTokenSecret);
        const retryAlbums = retryResponse.Response.Album || [];
        for (const album of retryAlbums) {
          if (album.Name === galleryName || album.UrlName === urlName) {
            console.log(`Found album after 409: ${galleryName}`);
            const albumUri = album.Uri || `/api/v2/album/${album.AlbumKey}`;
            const webUrl = album.WebUri || album.UrlPath || '';
            const fullUrl = webUrl.startsWith('http') ? webUrl : `https://www.smugmug.com${webUrl}`;

            console.log(`Returning album URI: ${albumUri}, AlbumKey: ${album.AlbumKey}`);

            return {
              galleryId: albumUri,
              galleryUrl: fullUrl,
            };
          }
        }
      }
      throw createError;
    }

    console.log('Album creation response:', JSON.stringify(response, null, 2));

    const album = response.Response.Album;
    if (!album) {
      throw new Error('Album creation failed: No Album object returned');
    }

    const albumUri = album.Uri || `/api/v2/album/${album.AlbumKey}`;
    const albumKey = album.AlbumKey;

    let webUrl = album.WebUri || '';

    if (!webUrl && album.Uris?.AlbumShareUris) {
      const shareUris = Array.isArray(album.Uris.AlbumShareUris)
        ? album.Uris.AlbumShareUris
        : [album.Uris.AlbumShareUris];

      for (const shareUri of shareUris) {
        if (shareUri?.Uri) {
          webUrl = shareUri.Uri;
          break;
        }
      }    }

    const fullUrl = webUrl.startsWith('http') ? webUrl : `https://www.smugmug.com${webUrl}`;

    console.log('Gallery created successfully:', { albumUri, albumKey, fullUrl });

    return {
      galleryId: albumUri,
      galleryUrl: fullUrl,
    };
  } catch (error) {
    console.error('Error creating gallery:', error);
    throw error;
  }
}

async function uploadImage(
  accessToken: string,
  accessTokenSecret: string,
  galleryUri: string,
  imageData: string,
  fileName: string
): Promise<string> {
  try {
    console.log(`Uploading image to gallery ${galleryUri}: ${fileName}`);

    const base64Data = imageData.includes(',') ? imageData.split(',')[1] : imageData;
    const imageBuffer = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));

    console.log(`Image buffer size: ${imageBuffer.length} bytes`);

    const md5Hash = await stdCrypto.subtle.digest('MD5', imageBuffer);
    const md5Base64 = btoa(String.fromCharCode(...new Uint8Array(md5Hash)));
    console.log(`MD5 hash (base64): ${md5Base64}`);

    const nonce = generateNonce();
    const timestamp = generateTimestamp();

    const oauthParams: Record<string, string> = {
      oauth_consumer_key: SMUGMUG_API_KEY,
      oauth_nonce: nonce,
      oauth_signature_method: 'HMAC-SHA1',
      oauth_timestamp: timestamp,
      oauth_token: accessToken,
      oauth_version: '1.0',
    };

    const signature = await generateSignature(
      'POST',
      SMUGMUG_UPLOAD_BASE,
      oauthParams,
      SMUGMUG_API_SECRET,
      accessTokenSecret
    );

    console.log(`Generated signature using base URL: ${SMUGMUG_UPLOAD_BASE}`);

    oauthParams.oauth_signature = signature;

    const authHeader = 'OAuth ' + Object.keys(oauthParams)
      .sort()
      .map(key => `${key}=\"${percentEncode(oauthParams[key])}\"`)      .join(', ');

    console.log(`Uploading to album URI: ${galleryUri}`);
    console.log(`Upload URL: ${SMUGMUG_UPLOAD_BASE}`);
    console.log(`OAuth params used:`, {
      consumer_key: SMUGMUG_API_KEY?.substring(0, 10) + '...',
      token: accessToken?.substring(0, 10) + '...',
      timestamp,
      nonce: nonce.substring(0, 10) + '...',
    });
    console.log(`Auth header (first 150 chars): ${authHeader.substring(0, 150)}...`);

    const response = await fetchWithTimeout(SMUGMUG_UPLOAD_BASE, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-MD5': md5Base64,
        'Content-Type': 'application/octet-stream',
        'Content-Length': imageBuffer.length.toString(),
        'X-Smug-AlbumUri': galleryUri,
        'X-Smug-FileName': fileName,
        'X-Smug-ResponseType': 'JSON',
        'X-Smug-Version': 'v2',
      },
      body: imageBuffer,
    }, UPLOAD_TIMEOUT_MS);

    console.log(`Upload response status: ${response.status}`);

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Upload failed with status ${response.status}`);
      console.error(`Response headers:`, Object.fromEntries(response.headers.entries()));
      console.error(`Error response body: ${errorText}`);
      throw new Error(`SmugMug upload error: ${response.status} - ${errorText || 'No error details provided'}`);
    }

    const result = await response.json();
    console.log('Upload response (full):', JSON.stringify(result, null, 2));
    console.log('Response keys:', Object.keys(result));

    if (result.stat !== 'ok') {
      console.error('Upload failed with stat:', result.stat);
      throw new Error(`SmugMug upload failed: ${result.message || 'Unknown error'}`);
    }

    if (!result.Image) {
      console.error('No Image object in response despite stat=ok');
      console.error('Full response:', JSON.stringify(result, null, 2));
      throw new Error('No Image object returned from SmugMug');
    }

    const image = result.Image;
    console.log('Image object:', JSON.stringify(image, null, 2));

    const imageUri = image.ImageUri || image.AlbumImageUri;
    const imageUrl = image.URL;

    if (!imageUri && !imageUrl) {
      console.error('No ImageUri or URL in Image object');
      console.error('Available fields:', Object.keys(image));
      throw new Error('No image URI or URL returned from SmugMug');
    }

    const apiUri = imageUri.startsWith('http') ? imageUri : `https://api.smugmug.com${imageUri}`;
    console.log(`Image uploaded successfully. API URI: ${apiUri}, page URL: ${imageUrl}`);

    return { apiUri, pageUrl: imageUrl || apiUri };
  } catch (error) {
    console.error('Error uploading image:', error);
    throw error;
  }
}

// Guests share the direct image file, not the gallery page. The token segment in
// the file URL (photos.smugmug.com/photos/i-KEY/0/<token>/X2/i-KEY-X2.jpg) cannot
// be derived from the key alone — it must come from SmugMug's image API. Ask the
// album-image endpoint, then its largest-image endpoint, for the real file URL.
async function resolveDirectImageUrl(
  accessToken: string,
  accessTokenSecret: string,
  imageApiUri: string,
  pageUrl: string
): Promise<string> {
  // SmugMug occasionally cannot serve a freshly uploaded image's details for a
  // few seconds, so try a few times before settling for the page URL.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const albumImageResp = await makeSmugMugRequest('GET', imageApiUri, accessToken, accessTokenSecret);
      const albumImage = albumImageResp?.Response?.AlbumImage || albumImageResp?.Response?.Image;
      if (!albumImage) {
        console.error(`No AlbumImage in response for ${imageApiUri}`);
      } else {
        const largestUri = albumImage.Uris?.LargestImage?.Uri
          || albumImage.Uris?.X2LargeImage?.Uri
          || albumImage.Uris?.LargeImage?.Uri;
        if (typeof largestUri === 'string' && largestUri) {
          const largestResp = await makeSmugMugRequest('GET', largestUri, accessToken, accessTokenSecret);
          const direct = largestResp?.Response?.LargestImage?.Url
            ?? largestResp?.Response?.X2LargeImage?.Url
            ?? largestResp?.Response?.LargeImage?.Url;
          if (typeof direct === 'string' && direct) {
            console.log(`Resolved direct image URL: ${direct}`);
            return direct;
          }
          console.error(`No Url on size response for ${imageApiUri}:`, Object.keys(largestResp?.Response || {}));
        } else {
          console.error(`No LargestImage Uri on album image for ${imageApiUri}:`, Object.keys(albumImage.Uris || {}));
        }
      }
    } catch (resolveError: any) {
      console.error(`Failed to resolve direct image URL for ${imageApiUri} (attempt ${attempt}/3):`, resolveError?.message || resolveError);
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
  }

  // Last resort: the gallery page URL. It still shows the photo, unlike a guessed
  // file URL that 404s without the token segment.
  console.log(`Falling back to page URL: ${pageUrl}`);
  return pageUrl;
}

// Re-run the direct-URL lookup for a photo that was saved with only its gallery
// page link (for example when the lookup raced the upload). The image key is the
// last segment of the page URL; the album-image endpoint accepts album + key.
async function resolveForSavedPhoto(
  accessToken: string,
  accessTokenSecret: string,
  photoId: string,
  galleryUri: string,
  supabase: any
): Promise<{ imageUrl: string; linked: boolean }> {
  const { data: row, error } = await supabase
    .from('event_photos')
    .select('id, smugmug_url, public_url')
    .eq('id', photoId)
    .maybeSingle();
  if (error || !row) {
    throw new Error(`Photo ${photoId} not found`);
  }

  const currentUrl: string = row.smugmug_url || '';
  if (currentUrl.includes('photos.smugmug.com')) {
    return { imageUrl: currentUrl, linked: true };
  }
  if (!galleryUri) {
    throw new Error('galleryKey is required to re-resolve a saved photo');
  }

  const key = currentUrl.split('/').filter(Boolean).pop() || '';
  if (!key.startsWith('i-')) {
    throw new Error(`Cannot derive image key from saved URL: ${currentUrl}`);
  }
  // A saved page URL's key alone cannot address the album-image endpoint (it
  // needs a per-image sequence suffix), so find the image in the album's list
  // instead and use the entry's own Uri.
  const albumImagesResp = await makeSmugMugRequest('GET', `${galleryUri}!images`, accessToken, accessTokenSecret);
  const albumImages = albumImagesResp?.Response?.AlbumImage || [];
  const imageList = Array.isArray(albumImages) ? albumImages : [albumImages];
  const match = imageList.find((img: any) => {
    const imgUri: string = img?.Uri || '';
    return imgUri.endsWith(`/image/${key}`) || img?.ImageKey === key.replace(/^i-/, '');
  });
  if (!match?.Uri) {
    throw new Error(`Image ${key} not found in album ${galleryUri}`);
  }
  const albumImageUri = match.Uri.startsWith('http') ? match.Uri : `https://api.smugmug.com${match.Uri}`;
  console.log(`Re-resolving saved photo ${photoId} via ${albumImageUri}`);

  const imageUrl = await resolveDirectImageUrl(accessToken, accessTokenSecret, albumImageUri, currentUrl);
  if (imageUrl === currentUrl) {
    return { imageUrl, linked: true };
  }
  const { error: updateError } = await supabase
    .from('event_photos')
    .update({ smugmug_url: imageUrl })
    .eq('id', photoId);
  return { imageUrl, linked: !updateError };
}

Deno.serve(async (req: Request) => {
  try {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 200, headers: corsHeaders });
    }

    console.log('=== SMUGMUG API REQUEST ===');
    console.log('Environment check:', {
      hasApiKey: !!SMUGMUG_API_KEY,
      hasApiSecret: !!SMUGMUG_API_SECRET,
      hasSupabaseUrl: !!Deno.env.get('SUPABASE_URL'),
      hasServiceKey: !!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    });

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const { data: settings } = await supabase
      .from('global_settings')
      .select('id, smugmug_oauth_token, smugmug_oauth_token_secret, smugmug_connection_status, smugmug_username')
      .limit(1)
      .maybeSingle();

    if (!settings?.smugmug_oauth_token || !settings?.smugmug_oauth_token_secret) {
      throw new Error('SmugMug not connected. Please authorize SmugMug in Admin Settings.');
    }

    if (settings.smugmug_connection_status !== 'connected') {
      throw new Error('SmugMug connection not active.');
    }

    const { action, galleryName, visibility, galleryKey, imageData, fileName, photoId } = await req.json();
    console.log(`Action requested: ${action}`);

    if (action === 'create_gallery') {
      const result = await createGallery(
        settings.smugmug_oauth_token,
        settings.smugmug_oauth_token_secret,
        galleryName,
        visibility,
        supabase,
        settings.smugmug_username
      );

      return new Response(
        JSON.stringify(result),
        {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (action === 'resolve_photo_url') {
      if (typeof photoId !== 'string' || !UUID_RE.test(photoId)) {
        throw new Error('photoId is required for resolve_photo_url');
      }
      const result = await resolveForSavedPhoto(
        settings.smugmug_oauth_token,
        settings.smugmug_oauth_token_secret,
        photoId,
        galleryKey || '',
        supabase
      );
      return new Response(
        JSON.stringify(result),
        {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (action === 'upload_image') {
      console.log(`Upload request - Gallery Key: ${galleryKey}, File: ${fileName}`);

      if (!galleryKey || !imageData || !fileName) {
        console.error('Missing parameters:', {
          hasGalleryKey: !!galleryKey,
          hasImageData: !!imageData,
          hasFileName: !!fileName
        });
        throw new Error('Missing required parameters for upload');
      }

      const uploaded = await uploadImage(
        settings.smugmug_oauth_token,
        settings.smugmug_oauth_token_secret,
        galleryKey,
        imageData,
        fileName
      );

      const imageUrl = await resolveDirectImageUrl(
        settings.smugmug_oauth_token,
        settings.smugmug_oauth_token_secret,
        uploaded.apiUri,
        uploaded.pageUrl
      );

      // Best-effort: remember the SmugMug link on the event_photos row so the
      // display app can show the finished photo. Never fails the upload.
      let linked = false;
      if (typeof photoId === 'string' && UUID_RE.test(photoId) && imageUrl) {
        try {
          const { error: linkError } = await supabase
            .from('event_photos')
            .update({ smugmug_url: imageUrl })
            .eq('id', photoId);
          if (linkError) {
            console.error('Could not save smugmug_url on event_photos:', linkError.message);
          } else {
            linked = true;
          }
        } catch (linkErr) {
          console.error('Could not save smugmug_url on event_photos:', linkErr);
        }
      }

      return new Response(
        JSON.stringify({ imageUrl, linked }),
        {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    throw new Error('Invalid action');
  } catch (error: any) {
    console.error('SmugMug API error:', error);
    console.error('Error stack:', error.stack);

    try {
      if (error.message.includes('401') || error.message.includes('OAuth')) {
        const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
        const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        const { data: settings } = await supabase
          .from('global_settings')
          .select('id')
          .limit(1)
          .maybeSingle();

        if (settings) {
          await supabase
            .from('global_settings')
            .update({ smugmug_connection_status: 'needs_attention' })
            .eq('id', settings.id);
        }
      }
    } catch (dbError) {
      console.error('Failed to update connection status:', dbError);
    }

    return new Response(
      JSON.stringify({ error: error.message || 'SmugMug API request failed' }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      },
    );
  }
});
