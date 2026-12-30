/**
 * Draws apps/web/public/brand/og-shared.png, the picture a chat app shows for a share
 * link (see apps/web/shared/index.html).
 *
 * The same picture for every link, on purpose. A preview is fetched and kept by whatever
 * the link is pasted into, so nothing from the glade itself may be in it.
 *
 * Everything that matters sits in the middle square: Teams and WhatsApp crop the
 * picture to a small square beside the text.
 *
 * Usage: node scripts/share-card.mjs
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'

const web = fileURLToPath(new URL('../apps/web/public/', import.meta.url))
const data = (path, type) => `data:${type};base64,${readFileSync(web + path).toString('base64')}`

/** A wanderer: the pointer outline and name plate of canvas/overlay/wandererLayer.ts. */
const OUTLINE = [[0, 0], [0, 0.932], [0.237, 0.712], [0.373, 1], [0.508, 0.938], [0.373, 0.661], [0.655, 0.661]]
const cursor = (name, color, x, y, width) => `<g transform="translate(${x} ${y})" fill="${color}" stroke="none">
    <path d="M${OUTLINE.map(([px, py]) => `${px * 32} ${py * 44}`).join(' L')} Z" stroke="#fff" stroke-width="2.5" />
    <rect x="20" y="44" width="${width}" height="42" rx="21" />
    <text x="${20 + width / 2}" y="73" text-anchor="middle" fill="#fff" font-size="25">${name}</text>
  </g>`

const html = `<!doctype html>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'Comic Neue';
    font-weight: 700;
    src: url('${data('fonts/comic-neue-700-latin.woff2', 'font/woff2')}');
  }
  * { margin: 0; box-sizing: border-box; }
  body {
    width: 1200px; height: 630px; position: relative; overflow: hidden;
    background: radial-gradient(circle, #3b424b 2px, transparent 2.8px) 0 0 / 40px 40px, #0f1318;
    font: 700 46px 'Comic Neue'; color: #e8ecf1;
  }
  svg { position: absolute; inset: 0; }
  main {
    position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 44px;
  }
  img { width: 520px; }
</style>
<svg width="1200" height="630" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
  <defs>
    <linearGradient id="flap" gradientUnits="userSpaceOnUse" x1="207" y1="561" x2="190" y2="544">
      <stop stop-color="#2a6a9e" />
      <stop offset="1" stop-color="#3f8fcb" />
    </linearGradient>
  </defs>
  <g stroke="#5b6878" fill="#1d242d">
    <rect x="190" y="48" width="170" height="78" rx="8" />
    <ellipse cx="120" cy="256" rx="84" ry="46" />
    <path d="M1010 132 L1100 190 L1010 248 L920 190 Z" />
    <rect x="1000" y="480" width="170" height="78" rx="8" />
  </g>
  <g stroke="#5b6878">
    <path d="M190 87 C130 87 120 130 120 200 M108 186 L120 202 L132 186" />
    <path d="M1010 248 C1010 370 1085 350 1085 472 M1073 458 L1085 474 L1097 458" />
    <path d="M360 87 C660 87 610 190 912 190 M898 178 L914 190 L898 202" />
    <path d="M1010 248 C890 272 985 417 900 417 M914 405 L898 417 L914 429" />
  </g>
  <!-- The note, with its corner turned over the way the app draws one. -->
  <g transform="translate(66 14)">
    <path d="M92 442 H218 Q224 442 224 448 V544 L190 578 H92 Q86 578 86 572 V448 Q86 442 92 442 Z" fill="#1f4f78" stroke="#2f76b0" />
    <path d="M196 544 H224 L190 578 V550 Q190 544 196 544 Z" fill="url(#flap)" stroke="#2f76b0" stroke-width="2" />
    <path d="M108 476 H200 M108 502 H184 M108 528 H170" stroke="#7fb4df" />
  </g>
  ${cursor('Snowy', '#2f80ed', 800, 476, 104)}
  ${cursor('Candy', '#ec4899', 164, 336, 108)}
</svg>
<main>
  <img src="${data('brand/meadow-wordmark.png', 'image/png')}" />
  <p>Think beyond the horizon...</p>
</main>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(html)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: `${web}brand/og-shared.png` })
await browser.close()
