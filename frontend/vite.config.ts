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

/**
 * Interface text comes from the API's .NET resource files (src/ProductMasterData.Api/Resources/Ui*.resx):
 * one source for the web app and for the server's own messages. They are read at build time and
 * offered to the app as `virtual:ui-strings` ({ vi, en, ko }: key -> text).
 */
function uiStrings(): Plugin {
  const folder = join(import.meta.dirname, '../src/ProductMasterData.Api/Resources')
  const virtualId = 'virtual:ui-strings'
  const resolvedId = '\0' + virtualId
  const files = { vi: 'Ui.resx', en: 'Ui.en.resx', ko: 'Ui.ko.resx' }
  const unescape = (text: string) =>
    text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  function read(file: string): Record<string, string> {
    const xml = readFileSync(join(folder, file), 'utf8')
    const strings: Record<string, string> = {}
    for (const match of xml.matchAll(/<data name="([^"]+)"[^>]*>\s*<value>([\s\S]*?)<\/value>/g)) {
      strings[unescape(match[1]!)] = unescape(match[2]!)
    }
    return strings
  }
  return {
    name: 'ui-strings',
    resolveId: (id) => (id === virtualId ? resolvedId : undefined),
    load(id) {
      if (id !== resolvedId) return undefined
      const all: Record<string, Record<string, string>> = {}
      for (const [lang, file] of Object.entries(files)) {
        this.addWatchFile(join(folder, file))
        all[lang] = read(file)
      }
      return `export default ${JSON.stringify(all)}`
    },
  }
}

// The API serves the built app in production. During development Vite
// proxies /api to the locally running API.
export default defineConfig({
  plugins: [react(), ocrAssets(), uiStrings()],
  server: {
    host: true,
    // dev-lan.cmd: HTTPS so a phone on the wifi can sign in (the session cookies are HTTPS-only).
    https: process.env.VITE_HTTPS_PFX
      ? { pfx: readFileSync(process.env.VITE_HTTPS_PFX), passphrase: process.env.VITE_HTTPS_PASSPHRASE }
      : undefined,
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'https://localhost:8444',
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
