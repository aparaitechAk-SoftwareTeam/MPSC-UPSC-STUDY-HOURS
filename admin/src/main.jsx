import React, { useEffect, useState, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Plus, Trash2, Bell, Megaphone, Search, Filter, Timer, Clock, UserCheck, Eye, RefreshCw, X, BookOpen, Users, CheckCircle2 } from 'lucide-react';
import { Toaster, toast } from 'sonner';

import '@/styles.css';
import { AppShell } from '@/components/app-shell';
import Dashboard from '@/pages/Dashboard';
import Profile from '@/pages/Profile';
import Settings from '@/pages/Settings';
import Announcements from '@/pages/Announcements';
import Sessions from '@/pages/Sessions';
import Students from '@/pages/Students';
import StudentDetails from '@/pages/StudentDetails';
import Tickets from '@/pages/Tickets';
import PremiumManagement from '@/pages/PremiumManagement';
import SignIn from '@/pages/SignIn';
import { initProfileFromUser, signOutProfile } from '@/lib/profile-store';
import { getAdminApiBase, parseApiResponse } from '@/lib/api';

const API = getAdminApiBase();

function App() {
  // The token starts empty: nothing protected renders until the stored token is verified below.
  const [token, setToken] = useState('');
  const [checking, setChecking] = useState(() => !!localStorage.getItem('abhyas_admin_token'));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState({ overview: null, users: [], subjects: [], sessions: [], plans: [] });
  const [form, setForm] = useState({ name: '', paper: 'GS Paper II', topics: 40, title: '', message: '' });

  // Destination screen filters and student inspector
  const [studentSearch, setStudentSearch] = useState('');
  const [studentFilter, setStudentFilter] = useState('student'); // 'student' | 'all'
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionModeFilter, setSessionModeFilter] = useState('all');
  const [submittingSubject, setSubmittingSubject] = useState(false);

  async function request(url, method = 'GET', body) {
    const res = await fetch(API + url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await parseApiResponse(res);
    if (!res.ok) throw new Error(json.error || `Request failed (HTTP ${res.status})`);
    return json;
  }

  async function load(currentToken = token) {
    if (!currentToken) return;
    try {
      setLoading(true);
      setError('');
      const [overview, users, subjects, sessions, me] = await Promise.all(
        ['/admin/overview', '/admin/users', '/admin/subjects', '/admin/sessions', '/me'].map((p) =>
          fetch(API + p, {
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + currentToken,
            },
          }).then(async (r) => {
            const j = await parseApiResponse(r);
            if (!r.ok) throw new Error(j.error || `Failed to load ${p} (HTTP ${r.status})`);
            return j;
          })
        )
      );
      const plans = await fetch(API + '/admin/plans', {
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + currentToken,
        },
      })
        .then(async (r) => (r.ok ? r.json() : []))
        .catch(() => []);
      setData({ overview, users, subjects, sessions, plans: Array.isArray(plans) ? plans : [] });
      if (me?.user) initProfileFromUser(me.user);
    } catch (e) {
      setError(e.message);
      if (e.message.toLowerCase().includes('auth') || e.message.toLowerCase().includes('forbidden')) {
        handleSignOut();
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token) {
      load(token);
    }
  }, [token]);

  // Session check on every page load/refresh: a stored token is only trusted if the
  // existing backend (GET /api/me) accepts it AND the user is an admin. Otherwise it is
  // discarded and the Sign In page is shown (fail closed, including when the API is down).
  useEffect(() => {
    let cancelled = false;
    async function verifySession() {
      let stored = localStorage.getItem('abhyas_admin_token');
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const urlToken = urlParams.get('token');
        if (urlToken) {
          stored = urlToken;
          localStorage.setItem('abhyas_admin_token', urlToken);
          window.history.replaceState({}, '', window.location.pathname);
        }
      } catch {}

      if (!stored) {
        setChecking(false);
        return;
      }
      try {
        const r = await fetch(API + '/me', { headers: { Authorization: 'Bearer ' + stored } });
        const j = await r.json();
        if (!r.ok || j.user?.role !== 'admin') throw new Error('Invalid session');
        if (!cancelled) {
          initProfileFromUser(j.user);
          setToken(stored);
        }
      } catch {
        localStorage.removeItem('abhyas_admin_token');
        signOutProfile();
        if (!cancelled) setToken('');
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    verifySession();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleLoginSuccess(newToken, user) {
    localStorage.setItem('abhyas_admin_token', newToken);
    initProfileFromUser(user);
    setToken(newToken);
  }

  function handleSignOut() {
    localStorage.removeItem('abhyas_admin_token');
    localStorage.removeItem('abhyas_admin_profile');
    localStorage.removeItem('abhyas_admin_notif_count');
    try { window.dispatchEvent(new Event('abhyas:notifications_updated')); } catch {}
    signOutProfile();
    setToken('');
    setData({ overview: null, users: [], subjects: [], sessions: [], plans: [] });
    setError('');
    toast.success('Signed out');
  }

  // Listen for sign-out triggered from AppShell / Dialog
  useEffect(() => {
    const onSignOutEvent = () => {
      handleSignOut();
    };
    window.addEventListener('abhyas:signout', onSignOutEvent);
    return () => {
      window.removeEventListener('abhyas:signout', onSignOutEvent);
    };
  }, []);

  // Management Action: Add Subject
  async function addSubject(e) {
    e.preventDefault();
    if (submittingSubject) return;
    setSubmittingSubject(true);
    try {
      setError('');
      await request('/admin/subjects', 'POST', {
        name: form.name.trim(),
        paper: form.paper.trim(),
        topics: Number(form.topics) || 20,
      });
      setForm({ ...form, name: '' });
      toast.success('Subject added to curriculum');
      await load();
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    } finally {
      setSubmittingSubject(false);
    }
  }

  // Management Action: Delete Subject
  async function delSubject(id) {
    if (!window.confirm('Are you sure you want to delete this subject?')) return;
    try {
      setError('');
      await request('/admin/subjects/' + id, 'DELETE');
      toast.success('Subject removed');
      await load();
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }

  // Management Action: Broadcast Announcement
  async function sendNotification(e) {
    e.preventDefault();
    try {
      setError('');
      await request('/admin/notifications', 'POST', {
        title: form.title,
        message: form.message,
      });
      setForm({ ...form, title: '', message: '' });
      toast.success('Announcement broadcast to all students');
      window.dispatchEvent(new Event('abhyas:notifications_updated'));
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }

  // While a stored token is being verified, render nothing protected (and no login flash).
  if (checking) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-background text-sm text-muted-foreground">
        Checking session…
      </div>
    );
  }

  // Unauthenticated: Modern Admin Sign-In page
  if (!token) {
    return <SignIn onLoginSuccess={handleLoginSuccess} />;
  }

  // Authenticated: Dashboard (Scope) + Existing Management Screens
  return (
    <BrowserRouter>
      <Routes>
        {/* ASSIGNED SCOPE: Dashboard with real backend API metrics */}
        <Route
          path="/"
          element={
            <Dashboard
              overview={data.overview}
              users={data.users}
              subjects={data.subjects}
              sessions={data.sessions}
              loading={loading}
              error={error}
              onSignOut={handleSignOut}
            />
          }
        />

        {/* Destination for Card 1: Students Directory */}
        <Route
          path="/students"
          element={
            <Students
              data={data}
              loading={loading}
              error={error}
              load={load}
              onSignOut={handleSignOut}
            />
          }
        />
        {/* Dedicated Student Inspection / Details Page */}
        <Route
          path="/students/:studentId"
          element={
            <StudentDetails
              data={data}
              loading={loading}
              load={load}
              onSignOut={handleSignOut}
            />
          }
        />

        {/* Destination for Card 3 (Focus Sessions) and Card 4 (Total Study Hours) & Rankings */}
        <Route
          path="/sessions"
          element={
            <Sessions
              data={data}
              loading={loading}
              error={error}
              load={load}
              onSignOut={handleSignOut}
            />
          }
        />

        {/* Existing Management Screen: Syllabus with Add & Delete */}
        <Route
          path="/syllabus"
          element={
            <AppShell title="Syllabus" onSignOut={handleSignOut}>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <section className="card-surface p-6 lg:col-span-2">
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-lg font-bold">Subjects & Syllabus</h2>
                    <span className="text-xs text-muted-foreground">{data.subjects?.length || 0} subjects</span>
                  </div>
                  {error && (
                    <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs font-medium text-destructive">
                      {error}
                    </div>
                  )}
                  <div className="flex flex-col gap-3">
                    {loading && (!data.subjects || data.subjects.length === 0) ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">Loading subjects…</p>
                    ) : !data.subjects || data.subjects.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">No curriculum subjects found yet.</p>
                    ) : (
                      data.subjects.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between p-4 rounded-xl border bg-card hover:bg-muted/30 transition-colors"
                        >
                          <div>
                            <p className="font-bold text-base">{s.name}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {s.paper} • {s.completed}/{s.topics} topics mastered
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => delSubject(s.id)}
                            className="h-8 w-8 grid place-items-center rounded-lg border text-destructive hover:bg-destructive/10 transition-colors"
                            title="Delete Subject"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </section>

                <section className="card-surface p-6 h-fit">
                  <h2 className="text-lg font-bold mb-4">Add New Subject</h2>
                  <form onSubmit={addSubject} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Subject Name
                      </label>
                      <input
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        required
                        className="px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                        placeholder="e.g. Indian Polity"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Paper
                      </label>
                      <input
                        value={form.paper}
                        onChange={(e) => setForm({ ...form, paper: e.target.value })}
                        className="px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                        placeholder="e.g. GS Paper II"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Total Topics
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={form.topics}
                        onChange={(e) => setForm({ ...form, topics: e.target.value })}
                        className="px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submittingSubject}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-60"
                    >
                      <Plus size={16} /> {submittingSubject ? 'Adding...' : 'Add Subject'}
                    </button>
                  </form>
                </section>
              </div>
            </AppShell>
          }
        />

        {/* Management Screen: Announcements & Broadcast */}
        <Route
          path="/announcements"
          element={<Announcements onSignOut={handleSignOut} />}
        />
        {/* Backward-compatibility redirect from /notifications to /announcements */}
        <Route path="/notifications" element={<Navigate to="/announcements" replace />} />

        {/* Management Screen: Ticket Management */}
        <Route path="/tickets" element={<Tickets onSignOut={handleSignOut} />} />

        {/* Management Screen: Premium Subscription Management */}
        <Route path="/premium" element={<PremiumManagement onSignOut={handleSignOut} />} />

        {/* Profile: identity from GET /api/me; edits & preferences are localStorage-only */}
        <Route path="/profile" element={<Profile onSignOut={handleSignOut} />} />

        {/* Settings: appearance, share, support, rate, privacy, and account management */}
        <Route path="/settings" element={<Settings onSignOut={handleSignOut} />} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')).render(<App />);
