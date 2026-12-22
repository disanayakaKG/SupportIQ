'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Monitor, Settings2, Shield, UserRound } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/contexts/auth-context';
import { api } from '@/lib/api';

type SessionInfo = { id: string; createdAt: string; lastUsedAt: string; expiresAt: string; userAgent: string | null; isCurrent: boolean; revoked: boolean };
export default function SettingsPage() {
  const { session, loading } = useAuth();
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [sessionError, setSessionError] = useState('');
  useEffect(() => {
    if (!loading && !session) router.replace('/login');
    if (session) api.sessions().then(setSessions).catch((error: unknown) => setSessionError(error instanceof Error ? error.message : 'Session information is unavailable.'));
  }, [loading, session, router]);
  return <AppShell title="Settings"><div className="page-heading"><div><h2 className="section-title" style={{ fontSize: 19 }}>Workspace settings</h2><div className="section-sub">Manage your organization and account preferences.</div></div></div><div className="settings-grid"><div className="card settings-nav">{[['Organization', Building2], ['Account', UserRound], ['Security', Shield], ['Sessions', Monitor], ['Notifications', Settings2]].map(([label, Icon]: any, i) => <a className={`settings-link ${i === 0 ? 'active' : ''}`} href={`#${String(label).toLowerCase()}`} key={label}><Icon size={15} style={{ verticalAlign: 'middle', marginRight: 9 }} />{label}</a>)}</div><div className="card settings-panel"><h2 id="organization">Organization profile</h2><p>Workspace details and account context.</p><div className="setting-row"><span>Organization name<small>Workspace display name</small></span><b>{session?.organization.name || '—'}</b></div><div className="setting-row"><span>Workspace slug<small>Used to identify your workspace</small></span><b>{session?.organization.slug || '—'}</b></div><div className="setting-row" id="account"><span>Signed in as<small>Authenticated user</small></span><b>{session?.user.email}</b></div><div className="setting-row"><span>Account role<small>Your permission level</small></span><b>{session?.role}</b></div><h2 id="sessions" style={{ marginTop: 25 }}>Session information</h2><p>Authenticated device sessions for this account.</p>{sessionError ? <div className="error-box">{sessionError}</div> : sessions.map(item => <div className="setting-row" key={item.id}><span>{item.isCurrent ? 'This device' : 'Signed-in device'}{item.userAgent && <small>{item.userAgent}</small>}<small>Last active {new Date(item.lastUsedAt).toLocaleString()}</small></span><b>{item.revoked ? 'Revoked' : item.isCurrent ? 'Current' : 'Active'}</b></div>)}<div className="setting-row" id="security"><span>Security controls<small>Sign out of the current session from your profile menu.</small></span><b>Session protected</b></div><div className="setting-row" id="notifications"><span>Notification preferences<small>Notification settings are not available through the backend yet.</small></span><b>Preview</b></div></div></div></AppShell>;
}
