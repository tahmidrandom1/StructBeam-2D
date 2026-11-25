import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const scanApiBase = (process.env.VITE_SCAN_API_URL || process.env.SCAN_API_URL || '').trim().replace(/\/+$/, '');
  let pkgVersion = '1.0.0';
  try {
    const pkgRaw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8');
    const parsed = JSON.parse(pkgRaw);
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim() && parsed.version.trim() !== '0.0.0') {
      pkgVersion = parsed.version.trim();
    }
  } catch {
    pkgVersion = '1.0.0';
  }
  const appVersion = (process.env.VITE_APP_VERSION || process.env.APP_VERSION || pkgVersion).trim().replace(/^v/i, '');
  const safeAppVersion = appVersion.replace(/"/g, '&quot;');
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'inject-app-build-metadata',
        transformIndexHtml(html) {
          let out = html;
          if (scanApiBase) {
            out = out.replace(
              /<meta\s+name=["']scan-api-base["']\s+content=["']["']\s*\/?>/i,
              `<meta name="scan-api-base" content="${scanApiBase.replace(/"/g, '&quot;')}" />`
            );
          }
          out = out.replace(
            /<meta\s+name=["']app-version["']\s+content=["'][^"']*["']\s*\/?>/i,
            `<meta name="app-version" content="${safeAppVersion}" />`
          );
          out = out.replace(
            /(<span[^>]*\sid=["']app-version-text["'][^>]*>)[^<]*(<\/span>)/i,
            `$1v${safeAppVersion}$2`
          );
          return out;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
