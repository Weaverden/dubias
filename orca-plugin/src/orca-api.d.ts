// Minimal ambient shapes for the Orca plugin APIs and the Node builtins the
// trusted worker uses. They keep `tsc -p orca-plugin` green inside this
// monorepo without pulling @types/node or Orca's generated type stubs into the
// plugin folder; both are type-only and disappear at runtime, where the real
// Orca host and Node modules answer.

declare module 'orca' {
  interface PluginRequests {}
  interface PluginPanelEvents {}
}

declare module 'orca/worker' {
  import type { PluginRequests } from 'orca'

  export interface OrcaWorkerApi {
    panels: {
      handle<K extends keyof PluginRequests>(
        name: K,
        handler: (input: PluginRequests[K]['input']) => Promise<PluginRequests[K]['output']>
      ): void
    }
    log(message: string): void
  }
}

declare module 'orca/frame' {
  import type { PluginPanelEvents, PluginRequests } from 'orca'

  export interface OrcaFrameApi {
    plugin: {
      request<K extends keyof PluginRequests>(
        name: K,
        input?: PluginRequests[K]['input']
      ): Promise<PluginRequests[K]['output']>
      on<K extends keyof PluginPanelEvents>(
        name: K,
        handler: (payload: PluginPanelEvents[K]) => void
      ): void
    }
  }
}

declare module 'node:fs/promises'
declare module 'node:path'
declare module 'node:url'
