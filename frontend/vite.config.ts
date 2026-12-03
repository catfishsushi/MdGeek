import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// "npm run build" makes the files the desktop app embeds (dist/).
// "npm run build:web" makes the browser version: one self-contained HTML file in dist-web/, plus the
// files from public-web/ (manifest, service worker, icons) that let it be installed as an app.

/**
 * Links the manifest and writes the build's version into dist-web/sw.js. The browser re-installs the
 * service worker only when sw.js changes, so a hash of index.html makes every release change it.
 */
function installable(): Plugin {
  return {
    name: 'mdgeek-installable',
    apply: 'build',
    // Only the browser build links the manifest, so the desktop app doesn't ask for a missing file.
    transformIndexHtml: () => [
      // "Check for updates" reads this from the website to see whether it has a newer version.
      { tag: 'meta', attrs: { name: 'mdgeek-version', content: VERSION }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'theme-color', content: '#EEEFF1' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'icon', href: './icon.svg', type: 'image/svg+xml' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'icon', href: './icon-192.png' }, injectTo: 'head' },
    ],
    closeBundle() {
      const out = resolve(__dirname, 'dist-web');
      writeFileSync(resolve(out, 'version.txt'), VERSION + '\n');
      const htmlPath = resolve(out, 'index.html');
      writeFileSync(htmlPath, addContentSecurityPolicy(readFileSync(htmlPath, 'utf8')));
      const html = readFileSync(htmlPath);
      const version = createHash('sha256').update(html).digest('hex').slice(0, 8);
      const swPath = resolve(out, 'sw.js');
      const sw = readFileSync(swPath, 'utf8');
      if (!sw.includes('__VERSION__')) throw new Error('dist-web/sw.js has no __VERSION__ to replace');
      writeFileSync(swPath, sw.replaceAll('__VERSION__', version));
    },
  };
}

/**
 * Adds a Content-Security-Policy to the page, so a script slipped into a document can't run. GitHub
 * Pages can't send it as a header, so it goes in a <meta> tag. The app's one inline script is allowed
 * by its hash; inline styles are allowed because the editors set them; fonts come as data: URLs.
 * blob: stylesheets are the ones an HTML file links to, which the HTML view loads from the file's folder.
 */
function addContentSecurityPolicy(html: string): string {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script/gi)].map((m) => m[1]);
  if (scripts.length !== 1) throw new Error(`expected one inline script in index.html, found ${scripts.length}`);
  const hash = createHash('sha256').update(scripts[0]).digest('base64');
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'sha256-${hash}'`,
    "style-src 'self' 'unsafe-inline' blob:",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return html.replace('<head>', `<head>\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

/**
 * The version shown when hovering over the logo: the date and short ID of the commit it was built
 * from, like "2026-10-19 (e2a80dd)", so it can be matched against the GitHub history.
 */
function appVersion(): string {
  try {
    return execSync('git log -1 --format="%cs (%h)"', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown (built outside git)';
  }
}

const VERSION = appVersion();

export default defineConfig(({ mode }) => {
  const define = { __APP_VERSION__: JSON.stringify(VERSION) };
  return mode === 'web'
    ? {
        define,
        plugins: [viteSingleFile(), installable()],
        publicDir: 'public-web',
        build: { outDir: 'dist-web' },
      }
    : { define, publicDir: false };
});
