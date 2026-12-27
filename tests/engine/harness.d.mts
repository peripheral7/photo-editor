export const ROOT: string
export const OUT: string
export function loadPlaywright(): unknown | null
export interface Session {
  run<T>(name: string, args?: string): Promise<T>
  errors: string[]
  close(): Promise<void>
}
export function openSession(): Promise<Session>
export function savePng(name: string, dataUrl: string): string
export function saveJson(name: string, value: unknown): string
