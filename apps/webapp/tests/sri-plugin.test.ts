/**
 * @vitest-environment node
 */
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { injectSriIntoHtml } from '../vite.config.js';

describe('injectSriIntoHtml (built-in SHA-384 SRI)', () => {
  it('adds sha384 integrity to local JS/CSS/modulepreload assets and skips external, data:, manifest, data-src, and comments', () => {
    const jsCode = 'console.log("quomida");';
    const cssSource = 'body{color:white}';
    const assets: Record<string, string> = {
      'assets/app.js': jsCode,
      'assets/app.css': cssSource,
    };
    const expectedJs = `sha384-${createHash('sha384').update(jsCode).digest('base64')}`;
    const expectedCss = `sha384-${createHash('sha384').update(cssSource).digest('base64')}`;

    const html = [
      '<!-- <script src="/assets/app.js"></script> -->',
      '<script type="module" src="/assets/app.js"></script>',
      '<script data-src="/assets/app.js"></script>',
      '<script src="https://cdn.example.com/lib.js"></script>',
      '<link rel="stylesheet" href="/assets/app.css">',
      '<link rel="modulepreload" href="/assets/app.js">',
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">',
      '<link rel="stylesheet" href="data:text/css,body{}">',
    ].join('\n');

    const out = injectSriIntoHtml(html, '/', (resourcePath) => assets[resourcePath]);

    expect(out).toContain('<!-- <script src="/assets/app.js"></script> -->');
    expect(out).toContain(
      `<script type="module" src="/assets/app.js" integrity="${expectedJs}" crossorigin="anonymous"></script>`,
    );
    expect(out).toContain('<script data-src="/assets/app.js"></script>');
    expect(out).toContain('<script src="https://cdn.example.com/lib.js"></script>');
    expect(out).toContain(
      `<link rel="stylesheet" href="/assets/app.css" integrity="${expectedCss}" crossorigin="anonymous">`,
    );
    expect(out).toContain(
      `<link rel="modulepreload" href="/assets/app.js" integrity="${expectedJs}" crossorigin="anonymous">`,
    );
    expect(out).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">',
    );
    expect(out).toContain('<link rel="stylesheet" href="data:text/css,body{}">');
  });
});
