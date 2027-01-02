import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const from = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const outDir = from('../dist/web');

/** Writes each script and style compressed beside itself, for the server to send as it is. */
const compress = (): Plugin => ({
  name: 'compress',
  writeBundle() {
    for (const name of readdirSync(join(outDir, 'assets'))) {
      if (!/\.(js|css)$/.test(name)) continue;
      const file = join(outDir, 'assets', name);
      const content = readFileSync(file);
      writeFileSync(`${file}.br`, brotliCompressSync(content));
      writeFileSync(`${file}.gz`, gzipSync(content, { level: 9 }));
    }
  },
});

export default defineConfig({
  root: from('.'),
  plugins: [react(), tailwindcss(), compress()],
  resolve: { alias: { '@': from('./src') } },
  build: {
    outDir,
    emptyOutDir: true,
    // The server writes the page, and reads the names of the built files here
    manifest: true,
    // The licences of the packages in the bundle, which minifying strips from it
    license: { fileName: 'licenses.md' },
    // Fonts stay files: the content security policy takes none from a `data:` address
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: { input: from('./src/main.tsx') },
  },
});
