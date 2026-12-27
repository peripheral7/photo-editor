// 타입 없는 묶음
declare module 'libraw-wasm/dist/libraw.js' {
  const create: (options?: Record<string, unknown>) => Promise<unknown>
  export default create
}

declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  const create: (options?: Record<string, unknown>) => unknown
  export default create
}
