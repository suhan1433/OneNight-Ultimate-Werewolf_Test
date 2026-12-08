import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

const config: NextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  basePath: process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH || '',
  trailingSlash: true,
  devIndicators: false,
}

export default config
