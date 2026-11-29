import type { Metadata, Viewport } from 'next'
import { Providers } from '@/components/providers'
import './globals.css'
import './community.css'

const description = 'Bangmio - 一站式追番社区，聚合 Bangumi、豆瓣、B站、萌娘百科多平台数据。'

export const metadata: Metadata = {
  metadataBase: new URL('https://bangmio.site'),
  title: {
    default: 'Bangmio - 愿你活的热烈，活的盛大，活的恣意，活的义无反顾',
    template: '%s · Bangmio'
  },
  description,
  manifest: '/manifest.json',
  icons: { icon: '/favicon.ico', apple: '/icons/icon-192.png' },
  openGraph: {
    type: 'website',
    siteName: 'Bangmio',
    locale: 'zh_CN',
    title: 'Bangmio',
    description,
    images: [{ url: '/icons/icon-512.png', width: 512, height: 512, alt: 'Bangmio' }]
  }
}

export const viewport: Viewport = { themeColor: '#ffffff' }

const initAppearance = `(() => {
  const root = document.documentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let theme = 'light', motion = !reducedMotion, glass = true;
  try {
    theme = localStorage.getItem('theme') === 'dark' ? 'dark' : 'light';
    const savedMotion = localStorage.getItem('appearance-motion');
    if (savedMotion !== null) motion = savedMotion !== 'false';
    glass = localStorage.getItem('appearance-glass') !== 'false';
  } catch {}
  root.dataset.theme = theme;
  root.dataset.motion = motion ? 'on' : 'off';
  root.dataset.glass = glass ? 'on' : 'off';
  root.classList.add(theme);
})();`

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: initAppearance }} /></head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
