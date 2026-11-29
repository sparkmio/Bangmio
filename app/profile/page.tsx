import type { Metadata } from 'next'
import { ProfilePage } from '@/components/account-pages'

export const metadata: Metadata = { title: '个人主页' }
export default function ProfileRoute() { return <ProfilePage /> }
