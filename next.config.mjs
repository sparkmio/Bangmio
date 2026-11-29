import path from 'node:path'

// OpenNext/Wrangler emits development diagnostics through a local log file. Keep
// that state inside the writable workspace and avoid repeated disk errors when the
// user's global AppData directory is read-only.
if (process.env.NODE_ENV === 'development' && !process.env.WRANGLER_CONFIG_DIR) {
  process.env.WRANGLER_WRITE_LOGS ??= 'false'
  process.env.XDG_CONFIG_HOME ??= path.join(process.cwd(), '.wrangler', 'config-home')
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Next 16 expects hostnames here, not complete URLs.
  allowedDevOrigins: [
    '127.0.0.1',
    ...(process.env.BANGMIO_DEV_ORIGINS || '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
  ],
  poweredByHeader: false,
  compress: true,
  async headers() {
    if (process.env.NODE_ENV !== 'production') return []
    return [{
      source: '/:path*',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        {
          key: 'Content-Security-Policy-Report-Only',
          value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com"
        }
      ]
    }]
  },
  async redirects() {
    return [
      { source: '/sitemap_index.xml', destination: '/sitemap.xml', permanent: true },
      ...['/register', '/forgot-password', '/reset-password', '/bind-bangumi'].map(source => ({
        source,
        destination: '/login',
        permanent: false
      }))
    ]
  },
  async rewrites() {
    return [{ source: '/sitemap-:name.xml', destination: '/sitemaps/:name.xml' }]
  },
  images: {
    // 仅允许 Bangumi 主站/镜像图片域名；普通 <img> 仍由业务 URL 校验负责。
    remotePatterns: [
      { protocol: 'https', hostname: 'lain.bgm.tv', pathname: '/**' },
      { protocol: 'https', hostname: 'lain.bgm.lat', pathname: '/**' }
    ],
    formats: ['image/avif', 'image/webp']
  }
}

export default nextConfig
