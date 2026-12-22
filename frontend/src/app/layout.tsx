import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/contexts/auth-context';
import { NotificationsProvider } from '@/contexts/notifications-context';
export const metadata: Metadata = { title: 'SupportIQ | Customer Support', description: 'SupportIQ support operations dashboard' };
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body><AuthProvider><NotificationsProvider>{children}</NotificationsProvider></AuthProvider></body></html>; }
