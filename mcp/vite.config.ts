// MCP 서버가 여는 엔진 쪽(page/) 을 dist/ 로 묶는다. 앱(../src)을 그대로 import 한다
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, defineConfig, type Plugin, type PluginOption, type UserConfig } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const dist = resolve(here, 'dist')

/** 앱 설정의 libraw 손질 플러그인(이름으로 찾는다) — 없으면 그냥 묶는다(조각이 조금 커질 뿐) */
const LIBRAW_PLUGIN = 'hyeonsangsil:libraw-thread-worker'

async function librawPlugins(): Promise<Plugin[]> {
  try {
    const mod = (await import('../vite.config.ts')) as { default: UserConfig | ((env: { command: string; mode: string }) => UserConfig | Promise<UserConfig>) }
    const cfg = typeof mod.default === 'function' ? await mod.default({ command: 'build', mode: 'production' }) : mod.default
    const flat = ((await Promise.all([cfg.plugins ?? []].flat(Infinity as 1) as PluginOption[])) as PluginOption[]).flat(Infinity as 1) as (Plugin | null | false | undefined)[]
    const found = flat.filter((p): p is Plugin => !!p && typeof p === 'object' && 'name' in p && p.name === LIBRAW_PLUGIN)
    if (found.length === 0) console.warn(`[mcp] ${LIBRAW_PLUGIN} 플러그인을 앱 설정에서 찾지 못함`)
    return found
  } catch (err) {
    console.warn('[mcp] 앱 vite.config 를 읽지 못함 — libraw 손질 없이 묶는다', err)
    return []
  }
}

/** 가리기는 범위 밖 — 내보내기가 끌어오는 가리기(스토어 · 모델)를 대역으로 바꿔 묶는다 */
function noRedact(): Plugin {
  const stub = resolve(here, 'page/no-redact.ts')
  return {
    name: 'hyeonsangsil-mcp:no-redact',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '../redact/session' && importer && importer.replace(/\\/g, '/').includes('/src/export/')) return stub
      return null
    },
  }
}

/** 목록 · 범위(catalog.json) — 서버가 브라우저를 띄우기 전에 도구 입력 규격을 만들 때 읽는다 */
function emitCatalog(): Plugin {
  return {
    name: 'hyeonsangsil-mcp:catalog',
    apply: 'build',
    async closeBundle() {
      const server = await createServer({ configFile: false, root: here, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } })
      try {
        const mod = (await server.ssrLoadModule(resolve(here, 'page/catalog.ts'))) as typeof import('./page/catalog')
        mkdirSync(dist, { recursive: true })
        writeFileSync(resolve(dist, 'catalog.json'), JSON.stringify(mod.buildCatalog(), null, 1))
      } finally {
        await server.close()
      }
    },
  }
}

export default defineConfig(async (): Promise<UserConfig> => {
  const libraw = await librawPlugins()
  return {
    root: resolve(here, 'page'),
    base: './',
    publicDir: false,
    cacheDir: resolve(here, 'node_modules/.vite'),
    plugins: [noRedact(), ...libraw, emitCatalog()],
    worker: { format: 'es', plugins: () => [...libraw] },
    build: { target: 'es2022', outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 4000 },
    optimizeDeps: { exclude: ['libraw-wasm'] },
  }
})
