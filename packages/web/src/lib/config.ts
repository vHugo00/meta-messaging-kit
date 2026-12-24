export interface SignupConfig {
  appId: string
  configId: string
  version: string
}

/** What Embedded Signup needs. `null` while the placeholders of `.env.example` are in place. */
export function readSignupConfig(env: Partial<ImportMetaEnv>): SignupConfig | null {
  const appId = env.VITE_META_APP_ID ?? ''
  const configId = env.VITE_WHATSAPP_CONFIG_ID ?? ''
  const version = env.VITE_GRAPH_VERSION || 'v25.0'
  const usable = /^\d+$/.test(appId) && /^\d+$/.test(configId) && /^v\d+\.\d{1,2}$/.test(version)
  return usable ? { appId, configId, version } : null
}
