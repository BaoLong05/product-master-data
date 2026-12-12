/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The OCR engine (tesseract.js worker + WebAssembly core) and the Vietnamese model are served
 * from our own server under /ocr/, so reading order sheets works without internet.
 */
function ocrAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const tesseract = dirname(require.resolve('tesseract.js/package.json'))
  const core = dirname(createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json'))
  const files: Record<string, string> = {
    'ocr/worker.min.js': join(tesseract, 'dist/worker.min.js'),
    // tessdata_fast Vietnamese model (Apache-2.0): reads the "-" and "_" in item names better
    // than the larger models published for tesseract.js.
    'ocr/lang/vie.traineddata.gz': join(import.meta.dirname, 'ocr-model/vie.traineddata.gz'),
  }
  for (const variant of ['', 'simd-', 'relaxedsimd-']) {
    files[`ocr/core/tesseract-core-${variant}lstm.wasm.js`] = join(core, `tesseract-core-${variant}lstm.wasm.js`)
  }
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0]?.replace(/^\//, '') ?? ''
        const file = files[path]
        if (!file) return next()
        response.setHeader('Content-Type', path.endsWith('.gz') ? 'application/gzip' : 'text/javascript')
        response.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(files)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
      }
    },
  }
}

// The API serves the built app in production. During development Vite
// proxies /api to the locally running API.
export default defineConfig({
  plugins: [react(), ocrAssets()],
  server: {
    host: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'https://localhost:8443',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    outDir: '../src/ProductMasterData.Api/wwwroot',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
