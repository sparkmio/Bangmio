import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="panel empty-state" data-bangmio-not-found>
      <div className="empty-icon">404</div>
      <h1>页面没有找到</h1>
      <p>这个页面可能已经移动，或者链接本身不存在。</p>
      <Link className="button primary" href="/">
        回到首页
      </Link>
    </div>
  )
}
