import type { Metadata } from 'next'
import { ProfilePage } from '@/components/account-pages'

type ProfileRouteProps = { params: Promise<{ username: string }> }

export async function generateMetadata({ params }: ProfileRouteProps): Promise<Metadata> {
  return { title: (await params).username }
}

export default async function PublicProfileRoute({ params }: ProfileRouteProps) {
  return <ProfilePage username={(await params).username} />
}
