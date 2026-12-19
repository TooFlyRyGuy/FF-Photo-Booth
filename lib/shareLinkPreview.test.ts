import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  escapeHtml,
  isPreviewCrawler,
  renderSharePreviewHtml,
  shareOgTitle,
  wantsShareHtmlPreview,
} from '../supabase/functions/share-link/preview.ts';

const params = (query = '') => new URLSearchParams(query);

test('browsers and preview crawlers get the HTML page unless raw or download is requested', () => {
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: 'text/html,application/xhtml+xml',
    userAgent: 'Mozilla/5.0',
  }), true);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: '*/*',
    userAgent: 'facebookexternalhit/1.1',
  }), true);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: '*/*',
    userAgent: 'Slackbot-LinkExpanding 1.0',
  }), true);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: '*/*',
    userAgent: 'WhatsApp/2.23',
  }), true);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: '*/*',
    userAgent: 'Twitterbot/1.0',
  }), true);
});

test('raw image fetches, curl, img embeds, ?raw=1, and ?dl=1 skip the HTML page', () => {
  assert.equal(wantsShareHtmlPreview({
    searchParams: params('raw=1'),
    accept: 'text/html',
    userAgent: 'Mozilla/5.0',
  }), false);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params('dl=1'),
    accept: 'text/html',
    userAgent: 'facebookexternalhit/1.1',
  }), false);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
    userAgent: 'Mozilla/5.0',
  }), false);
  assert.equal(wantsShareHtmlPreview({
    searchParams: params(),
    accept: '*/*',
    userAgent: 'curl/8.5.0',
  }), false);
});

test('preview crawler detection covers the requested bots', () => {
  for (const ua of [
    'facebookexternalhit/1.1',
    'Twitterbot/1.0',
    'Slackbot-LinkExpanding 1.0',
    'WhatsApp/2.0',
    'LinkedInBot/1.0',
    'Discordbot/2.0',
    'Applebot/0.1',
  ]) {
    assert.equal(isPreviewCrawler(ua), true, ua);
  }
  assert.equal(isPreviewCrawler('curl/8.5.0'), false);
});

test('OG title uses the event name and padded sequence, with a seq-less fallback', () => {
  assert.equal(shareOgTitle('Sonoma County Alano Club Holiday', 2), 'Sonoma County Alano Club Holiday – Photo 002');
  assert.equal(shareOgTitle('Sonoma County Alano Club Holiday', null), 'Sonoma County Alano Club Holiday Photo');
});

test('HTML preview is XSS-safe and keeps image URLs on photo.funframephoto.com', () => {
  const html = renderSharePreviewHtml({
    code: 'a1b2c3d4e5',
    eventName: `Sonoma "Club" & <Holiday>`,
    photoSeq: 2,
    filename: 'Sonoma-Club-Holiday-002.jpg',
  });

  assert.match(html, /<meta property="og:title" content="Sonoma &quot;Club&quot; &amp; &lt;Holiday&gt; – Photo 002">/);
  assert.match(html, /<meta property="og:site_name" content="Fun Frame Photo">/);
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/photo\.funframephoto\.com\/a1b2c3d4e5">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/photo\.funframephoto\.com\/a1b2c3d4e5\?raw=1">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<img src="\/a1b2c3d4e5\?raw=1"/);
  assert.match(html, /href="\/a1b2c3d4e5\?dl=1"/);
  assert.match(html, /download="Sonoma-Club-Holiday-002.jpg"/);
  assert.match(html, /Download \/ Save Photo/);
  assert.match(html, /Share \/ Copy Link/);
  assert.match(html, /Powered by Fun Frame Photo/);
  assert.equal(html.includes('supabase.co'), false);
  assert.equal(html.includes('<Holiday>'), false);
  assert.equal(html.includes(`Sonoma "Club"`), false);
  assert.equal(escapeHtml(`"&<>'`), '&quot;&amp;&lt;&gt;&#39;');
});

test('share-link function streams direct image bytes and parses pretty filename paths', () => {
  const shareLink = readFileSync(new URL('../supabase/functions/share-link/index.ts', import.meta.url), 'utf8');
  assert.equal(shareLink.includes('wantsShareHtmlPreview('), false);
  assert.equal(shareLink.includes('renderSharePreviewHtml('), false);
  assert.equal(shareLink.includes('text/html; charset=utf-8'), false);
  assert.match(shareLink, /parseShareLinkCode\(/);
  assert.match(shareLink, /dl.*=== '1' \? 'attachment' : 'inline'/);
  assert.match(shareLink, /Content-Disposition/);
  assert.match(shareLink, /image\/jpeg|image\/\$\{/);
});
