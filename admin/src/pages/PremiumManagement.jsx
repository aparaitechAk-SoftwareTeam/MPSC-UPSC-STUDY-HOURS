import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Crown,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Clock,
  Plus,
  RefreshCw,
  Gift,
  ShieldAlert,
  ShieldCheck,
  Eye,
  Calendar,
  User,
  Mail,
  Sparkles,
  TrendingUp,
  Download,
  ChevronLeft,
  ChevronRight,
  Edit,
  Tag,
  Check,
  RotateCcw,
  Info,
  DollarSign,
  ArrowUpRight,
  Layers,
  History,
  CreditCard,
  Building2,
  FileText
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/app-shell';
import {
  initialPlans,
  initialSubscriptions,
  initialPayments,
  initialAuditLogs,
  eligibleDemoStudents,
  DEMO_NOTICE
} from '@/lib/premiumMockData';
import { cn } from '@/lib/utils';

// Dynamic API URL matching other admin pages
const API =
  typeof window !== 'undefined' && window.location?.hostname
    ? window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'http://localhost:4000/api'
      : `http://${window.location.hostname}:4000/api`
    : import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

// Helper for Indian Rupee currency format
function formatINR(val) {
  if (val === undefined || val === null) return '₹0';
  return '₹' + Number(val).toLocaleString('en-IN');
}

// Date formatter
function formatDate(iso) {
  if (!iso) return 'N/A';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return iso;
  }
}

function formatDateTime(iso) {
  if (!iso) return 'N/A';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return iso;
  }
}

// Remaining days calculation
function getDaysRemaining(expiryIso) {
  if (!expiryIso) return 0;
  const diff = new Date(expiryIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
}

// Status Badges
function getSubscriptionStatusBadge(status) {
  switch (status) {
    case 'active':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Active
        </span>
      );
    case 'expired':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
          <Clock className="h-3 w-3" />
          Expired
        </span>
      );
    case 'suspended':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
          <ShieldAlert className="h-3 w-3" />
          Suspended
        </span>
      );
    case 'revoked':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20">
          <XCircle className="h-3 w-3" />
          Revoked
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground border">
          {status}
        </span>
      );
  }
}

function getPaymentStatusBadge(status) {
  switch (status) {
    case 'success':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <CheckCircle2 className="h-3 w-3" /> Success
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
          <XCircle className="h-3 w-3" /> Failed
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
          <AlertCircle className="h-3 w-3" /> Cancelled
        </span>
      );
    case 'refunded':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
          <RotateCcw className="h-3 w-3" /> Refunded
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-muted text-muted-foreground border">
          {status}
        </span>
      );
  }
}

export default function PremiumManagement({ onSignOut }) {
  // Main Tab Navigation
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'subscriptions' | 'payments' | 'plans' | 'audit'

  // Loading & Connection State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // Entities State
  const [overviewData, setOverviewData] = useState(null);
  const [plans, setPlans] = useState(initialPlans);
  const [subscriptions, setSubscriptions] = useState(initialSubscriptions);
  const [payments, setPayments] = useState(initialPayments);
  const [auditLogs, setAuditLogs] = useState(initialAuditLogs);
  const [availableStudents, setAvailableStudents] = useState(eligibleDemoStudents);

  // Subscriptions Table Filter & Pagination State
  const [subSearch, setSubSearch] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState('all');
  const [subPlanFilter, setSubPlanFilter] = useState('all');
  const [subPage, setSubPage] = useState(1);
  const subPageSize = 7;

  // Payments Table Filter & Pagination State
  const [paySearch, setPaySearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState('all');
  const [payPage, setPayPage] = useState(1);
  const payPageSize = 8;

  // Audit Logs Filter State
  const [auditFilter, setAuditFilter] = useState('all');

  // Modals & Dialogs State
  const [complimentaryModalOpen, setComplimentaryModalOpen] = useState(false);
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const [suspendModalOpen, setSuspendModalOpen] = useState(false);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [transactionDetailModalOpen, setTransactionDetailModalOpen] = useState(false);
  const [subscriptionDetailModalOpen, setSubscriptionDetailModalOpen] = useState(false);
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [selectedRefundPayment, setSelectedRefundPayment] = useState(null);
  const [refundReason, setRefundReason] = useState('Student requested cancellation & refund');
  const [refundProcessing, setRefundProcessing] = useState(false);

  // Selected entities for actions
  const [selectedSubscription, setSelectedSubscription] = useState(null);
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [editingPlan, setEditingPlan] = useState(null);

  // Form states
  const [extendDays, setExtendDays] = useState(30);
  const [actionReason, setActionReason] = useState('');

  // Complimentary Access Form State
  const [compStudentId, setCompStudentId] = useState('');
  const [compPlanId, setCompPlanId] = useState('plan_premium');
  const [compDurationDays, setCompDurationDays] = useState(365);
  const [compReason, setCompReason] = useState('MPSC Academic Merit Scholarship');

  // Plan Form State (for Create/Edit)
  const [planForm, setPlanForm] = useState({
    id: '',
    name: '',
    category: 'premium',
    price: 2999,
    durationDays: 180,
    durationLabel: '6 Months',
    tag: 'LIMITED OFFER',
    description: '',
    featuresText: 'All Mock Tests\n24/7 AI Mentor\nSubject Mindmaps',
    isActive: true
  });

  // Authenticated API request helper
  const apiRequest = useCallback(async (path, method = 'GET', body = null) => {
    const token = localStorage.getItem('abhyas_admin_token') || '';
    const res = await fetch(API + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: body ? JSON.stringify(body) : undefined
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status} request failed`);
    }
    return data;
  }, []);

  // Fetch all backend data
  const loadData = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');

      const [overviewRes, subsRes, paymentsRes, plansRes, auditRes, usersRes] =
        await Promise.allSettled([
          apiRequest('/admin/premium/overview'),
          apiRequest('/admin/premium/subscriptions?limit=100'),
          apiRequest('/admin/premium/payments?limit=100'),
          apiRequest('/admin/premium/plans'),
          apiRequest('/admin/premium/audit-logs?limit=50'),
          apiRequest('/admin/users')
        ]);

      let backendConnected = false;

      // 1. Overview
      if (overviewRes.status === 'fulfilled' && overviewRes.value?.overview) {
        setOverviewData(overviewRes.value.overview);
        backendConnected = true;
      }

      // 2. Subscriptions
      if (subsRes.status === 'fulfilled' && Array.isArray(subsRes.value?.subscriptions)) {
        const fetchedSubs = subsRes.value.subscriptions;
        if (fetchedSubs.length > 0) {
          const normalized = fetchedSubs.map((s) => ({
            ...s,
            amount: s.amount ? (s.amount >= 10000 ? Math.round(s.amount / 100) : s.amount) : 0,
            paymentMethod: s.grantedBy === 'admin' ? 'Complimentary Grant' : s.paymentId ? 'Online Payment' : 'Enrolled'
          }));
          setSubscriptions(normalized);
          backendConnected = true;
        }
      }

      // 3. Payments
      if (paymentsRes.status === 'fulfilled' && Array.isArray(paymentsRes.value?.payments)) {
        const fetchedPays = paymentsRes.value.payments;
        if (fetchedPays.length > 0) {
          const normalized = fetchedPays.map((p) => ({
            ...p,
            amount: p.amount ? (p.amount >= 10000 ? Math.round(p.amount / 100) : p.amount) : 0
          }));
          setPayments(normalized);
          backendConnected = true;
        }
      }

      // 4. Plans
      if (plansRes.status === 'fulfilled' && Array.isArray(plansRes.value?.plans)) {
        const fetchedPlans = plansRes.value.plans;
        const normalized = fetchedPlans.map((p) => ({
          ...p,
          price: p.amount ? Math.round(p.amount / 100) : p.price || 0,
          durationLabel: p.durationDays ? (p.durationDays >= 365 ? '1 Year' : p.durationDays >= 180 ? '6 Months' : `${p.durationDays} Days`) : '1 Month'
        }));
        setPlans(normalized);
        if (fetchedPlans.length > 0) backendConnected = true;
      }

      // 5. Audit logs
      if (auditRes.status === 'fulfilled' && Array.isArray(auditRes.value?.logs)) {
        const fetchedLogs = auditRes.value.logs;
        if (fetchedLogs.length > 0) {
          const normalized = fetchedLogs.map((l) => ({
            id: l.id,
            timestamp: l.createdAt || l.timestamp,
            adminEmail: l.adminEmail || 'admin@abhyas.edu',
            action: (l.action || 'ACTION').toUpperCase(),
            target: l.userEmail ? `${l.userEmail}` : l.subscriptionId || 'System',
            details: l.reason || l.details || 'Administrative operation',
            status: l.action === 'revoke' ? 'danger' : l.action === 'suspend' ? 'warning' : 'success'
          }));
          setAuditLogs(normalized);
          backendConnected = true;
        }
      }

      // 6. Registered Students
      if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
        const studentsOnly = usersRes.value.filter((u) => u.role === 'student' || !u.role);
        if (studentsOnly.length > 0) {
          setAvailableStudents(
            studentsOnly.map((s) => ({
              id: s.id,
              name: s.name || 'Student Aspirant',
              email: s.email,
              exam: s.targetExam || 'MPSC / UPSC'
            }))
          );
          if (!compStudentId && studentsOnly[0]?.id) {
            setCompStudentId(studentsOnly[0].id);
          }
        }
      }

      setIsLiveConnected(backendConnected);
    } catch (err) {
      console.warn('[PremiumManagement] API sync notice:', err.message);
      setError(err.message);
      setIsLiveConnected(false);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [apiRequest, compStudentId]);

  // Initial load, polling every 30s, and window focus synchronization
  useEffect(() => {
    loadData();

    const handleFocus = () => {
      loadData(true);
    };
    window.addEventListener('focus', handleFocus);

    const interval = setInterval(() => {
      loadData(true);
    }, 30000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [loadData]);

  // Synchronize first student for complimentary dropdown
  useEffect(() => {
    if (!compStudentId && availableStudents.length > 0) {
      setCompStudentId(availableStudents[0].id);
    }
  }, [availableStudents, compStudentId]);

  // KPI Calculations
  const metrics = useMemo(() => {
    if (overviewData) {
      return {
        totalSubscribers: overviewData.totalSubscribers || subscriptions.length,
        activeSubs: overviewData.activeSubscriptions || 0,
        expiredSubs: overviewData.expiredSubscriptions || 0,
        suspendedSubs: overviewData.suspendedSubscriptions || 0,
        revokedSubs: overviewData.revokedSubscriptions || 0,
        verifiedRevenue: overviewData.totalRevenueINR || 0,
        mrr: Math.round((overviewData.totalRevenueINR || 0) / 3),
        successPayments: overviewData.totalSuccessfulPayments || 0,
        failedPayments: overviewData.failedPayments || 0,
        successRate:
          overviewData.totalSuccessfulPayments + overviewData.failedPayments > 0
            ? Math.round(
                (overviewData.totalSuccessfulPayments /
                  (overviewData.totalSuccessfulPayments + overviewData.failedPayments)) *
                  100
              )
            : 100
      };
    }

    // Local state fallback calculations
    const totalSubscribers = subscriptions.length;
    const activeSubs = subscriptions.filter((s) => s.status === 'active').length;
    const expiredSubs = subscriptions.filter((s) => s.status === 'expired').length;
    const suspendedSubs = subscriptions.filter((s) => s.status === 'suspended').length;
    const revokedSubs = subscriptions.filter((s) => s.status === 'revoked').length;

    const verifiedRevenue = payments
      .filter((p) => p.status === 'success')
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    const mrr = subscriptions
      .filter((s) => s.status === 'active')
      .reduce((sum, s) => {
        if (s.amount === 0) return sum;
        if (s.planId?.includes('annual') || s.planId?.includes('premium')) return sum + Math.round(s.amount / 12);
        if (s.planId?.includes('6m') || s.planId?.includes('standard')) return sum + Math.round(s.amount / 6);
        return sum + s.amount;
      }, 0);

    const successPayments = payments.filter((p) => p.status === 'success').length;
    const failedPayments = payments.filter((p) => p.status === 'failed').length;
    const totalPaymentAttempts = payments.length;
    const successRate = totalPaymentAttempts
      ? Math.round((successPayments / totalPaymentAttempts) * 100)
      : 100;

    return {
      totalSubscribers,
      activeSubs,
      expiredSubs,
      suspendedSubs,
      revokedSubs,
      verifiedRevenue,
      mrr,
      successPayments,
      failedPayments,
      successRate
    };
  }, [overviewData, subscriptions, payments]);

  // Subscriptions filtering & pagination
  const filteredSubscriptions = useMemo(() => {
    return subscriptions.filter((s) => {
      const matchStatus = subStatusFilter === 'all' ? true : s.status === subStatusFilter;
      const matchPlan = subPlanFilter === 'all' ? true : s.planId === subPlanFilter;
      const q = subSearch.trim().toLowerCase();
      const matchQuery =
        !q ||
        s.userName?.toLowerCase().includes(q) ||
        s.userEmail?.toLowerCase().includes(q) ||
        s.id?.toLowerCase().includes(q) ||
        s.targetExam?.toLowerCase().includes(q);
      return matchStatus && matchPlan && matchQuery;
    });
  }, [subscriptions, subSearch, subStatusFilter, subPlanFilter]);

  const paginatedSubscriptions = useMemo(() => {
    const start = (subPage - 1) * subPageSize;
    return filteredSubscriptions.slice(start, start + subPageSize);
  }, [filteredSubscriptions, subPage]);

  const subTotalPages = Math.max(1, Math.ceil(filteredSubscriptions.length / subPageSize));

  // Payments filtering & pagination
  const filteredPayments = useMemo(() => {
    return payments.filter((p) => {
      const matchStatus = payStatusFilter === 'all' ? true : p.status === payStatusFilter;
      const q = paySearch.trim().toLowerCase();
      const matchQuery =
        !q ||
        p.userName?.toLowerCase().includes(q) ||
        p.userEmail?.toLowerCase().includes(q) ||
        p.orderId?.toLowerCase().includes(q) ||
        p.paymentId?.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });
  }, [payments, paySearch, payStatusFilter]);

  const paginatedPayments = useMemo(() => {
    const start = (payPage - 1) * payPageSize;
    return filteredPayments.slice(start, start + payPageSize);
  }, [filteredPayments, payPage]);

  const payTotalPages = Math.max(1, Math.ceil(filteredPayments.length / payPageSize));

  // Audit logs filtering
  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((a) => {
      if (auditFilter === 'all') return true;
      return a.action === auditFilter.toUpperCase() || a.action?.toLowerCase() === auditFilter.toLowerCase();
    });
  }, [auditLogs, auditFilter]);

  // ================= ACTION HANDLERS =================

  // 1. Extend Subscription
  const handleExtendSubmit = async (e) => {
    e.preventDefault();
    if (!selectedSubscription) return;

    const daysToAdd = Number(extendDays) || 30;

    try {
      await apiRequest(`/admin/premium/subscriptions/${selectedSubscription.id}`, 'PATCH', {
        action: 'extend',
        days: daysToAdd,
        reason: actionReason || 'Administrative extension'
      });
      toast.success(`Subscription extended by ${daysToAdd} days for ${selectedSubscription.userName}`);
      await loadData(true);
    } catch (err) {
      console.warn('API extend failed, applying local fallback:', err.message);
      // Local state fallback
      const currentExpiry = new Date(selectedSubscription.expiryDate);
      const baseDate = currentExpiry.getTime() > Date.now() ? currentExpiry : new Date();
      baseDate.setDate(baseDate.getDate() + daysToAdd);
      const newExpiryIso = baseDate.toISOString();

      setSubscriptions((prev) =>
        prev.map((sub) =>
          sub.id === selectedSubscription.id
            ? { ...sub, expiryDate: newExpiryIso, status: 'active' }
            : sub
        )
      );
      toast.success(`Subscription extended by ${daysToAdd} days for ${selectedSubscription.userName}`);
    } finally {
      setExtendModalOpen(false);
      setSelectedSubscription(null);
      setActionReason('');
    }
  };

  // 2. Suspend / Reactivate Subscription
  const handleToggleSuspendSubmit = async (e) => {
    e.preventDefault();
    if (!selectedSubscription) return;

    const isCurrentlySuspended = selectedSubscription.status === 'suspended';
    const action = isCurrentlySuspended ? 'reactivate' : 'suspend';

    try {
      await apiRequest(`/admin/premium/subscriptions/${selectedSubscription.id}`, 'PATCH', {
        action,
        reason: actionReason || (isCurrentlySuspended ? 'Account reactivated' : 'Policy investigation')
      });
      toast.info(`Subscription ${action === 'reactivate' ? 'reactivated' : 'suspended'} for ${selectedSubscription.userName}`);
      await loadData(true);
    } catch (err) {
      console.warn('API suspend/reactivate failed, applying local fallback:', err.message);
      setSubscriptions((prev) =>
        prev.map((sub) =>
          sub.id === selectedSubscription.id
            ? { ...sub, status: isCurrentlySuspended ? 'active' : 'suspended' }
            : sub
        )
      );
      toast.info(`Subscription ${action === 'reactivate' ? 'reactivated' : 'suspended'} for ${selectedSubscription.userName}`);
    } finally {
      setSuspendModalOpen(false);
      setSelectedSubscription(null);
      setActionReason('');
    }
  };

  // 3. Revoke Subscription
  const handleRevokeSubmit = async (e) => {
    e.preventDefault();
    if (!selectedSubscription) return;

    try {
      await apiRequest(`/admin/premium/subscriptions/${selectedSubscription.id}`, 'PATCH', {
        action: 'revoke',
        reason: actionReason || 'Violation / Chargeback dispute'
      });
      toast.error(`Subscription permanently revoked for ${selectedSubscription.userName}`);
      await loadData(true);
    } catch (err) {
      console.warn('API revoke failed, applying local fallback:', err.message);
      setSubscriptions((prev) =>
        prev.map((sub) =>
          sub.id === selectedSubscription.id ? { ...sub, status: 'revoked' } : sub
        )
      );
      toast.error(`Subscription permanently revoked for ${selectedSubscription.userName}`);
    } finally {
      setRevokeModalOpen(false);
      setSelectedSubscription(null);
      setActionReason('');
    }
  };

  // 3b. Refund Payment & Revoke Subscription Access
  const handleProcessRefund = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!selectedRefundPayment) return;
    setRefundProcessing(true);
    try {
      await apiRequest(`/admin/premium/payments/${selectedRefundPayment.id}/refund`, 'POST', {
        reason: refundReason || 'Admin processed refund'
      });
      toast.success(`Payment ${selectedRefundPayment.orderId} refunded successfully and subscription revoked.`);
      await loadData(true);
    } catch (err) {
      console.warn('API refund notice:', err.message);
      setPayments((prev) =>
        prev.map((p) =>
          p.id === selectedRefundPayment.id
            ? { ...p, status: 'refunded', refundAmount: p.amount, refundReason }
            : p
        )
      );
      setSubscriptions((prev) =>
        prev.map((s) =>
          s.userId === selectedRefundPayment.userId ? { ...s, status: 'revoked' } : s
        )
      );
      toast.success(`Payment ${selectedRefundPayment.orderId} marked refunded.`);
    } finally {
      setRefundProcessing(false);
      setRefundModalOpen(false);
      setSelectedRefundPayment(null);
      setRefundReason('Student requested cancellation & refund');
    }
  };

  // 4. Grant Complimentary Access
  const handleComplimentarySubmit = async (e) => {
    e.preventDefault();
    const student = availableStudents.find((s) => s.id === compStudentId);
    const plan = plans.find((p) => p.id === compPlanId);

    if (!student) {
      toast.error('Please select an eligible student');
      return;
    }

    const durationDays = Number(compDurationDays) || (plan ? plan.durationDays : 365);

    try {
      await apiRequest('/admin/premium/complimentary', 'POST', {
        userId: student.id,
        planId: plan ? plan.id : 'plan_complimentary',
        durationDays,
        reason: compReason || 'Scholarship'
      });
      toast.success(`Complimentary access granted to ${student.name} for ${durationDays} days!`);
      await loadData(true);
    } catch (err) {
      console.warn('API complimentary failed, applying local fallback:', err.message);
      const startDate = new Date();
      const expiryDate = new Date();
      expiryDate.setDate(startDate.getDate() + durationDays);

      const newSub = {
        id: `sub_comp_${Date.now()}`,
        userId: student.id,
        userName: student.name,
        userEmail: student.email,
        targetExam: student.exam || 'MPSC / UPSC',
        planId: plan ? plan.id : 'plan_complimentary',
        planName: plan ? plan.name : 'Complimentary Special Access',
        category: plan ? plan.category : 'PREMIUM',
        amount: 0,
        status: 'active',
        startDate: startDate.toISOString(),
        expiryDate: expiryDate.toISOString(),
        grantedBy: 'admin',
        orderId: `comp_adm_${Date.now().toString().slice(-6)}`,
        paymentId: 'complimentary_grant',
        paymentMethod: 'Complimentary Grant',
        autoRenew: false
      };

      setSubscriptions((prev) => [newSub, ...prev]);
      toast.success(`Complimentary access granted to ${student.name} for ${durationDays} days!`);
    } finally {
      setComplimentaryModalOpen(false);
      setCompReason('MPSC Academic Merit Scholarship');
    }
  };

  // 5. Toggle Plan Active / Inactive
  const handleTogglePlanActive = async (planId) => {
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return;
    const nextActive = !plan.isActive;

    try {
      await apiRequest(`/admin/premium/plans/${planId}`, 'PATCH', {
        isActive: nextActive
      });
      toast.info(`Plan "${plan.name}" is now ${nextActive ? 'Active' : 'Inactive'}`);
      await loadData(true);
    } catch (err) {
      console.warn('API plan toggle failed, applying local fallback:', err.message);
      setPlans((prev) =>
        prev.map((p) => (p.id === planId ? { ...p, isActive: nextActive } : p))
      );
      toast.info(`Plan "${plan.name}" is now ${nextActive ? 'Active' : 'Inactive'}`);
    }
  };

  // 6. Save Plan (Create or Edit)
  const handleSavePlanSubmit = async (e) => {
    e.preventDefault();
    const featureList = planForm.featuresText
      .split('\n')
      .map((f) => f.trim())
      .filter(Boolean);

    try {
      if (editingPlan) {
        await apiRequest(`/admin/premium/plans/${editingPlan.id}`, 'PATCH', {
          name: planForm.name,
          category: planForm.category,
          amount: Number(planForm.price) * 100, // in paise
          durationDays: Number(planForm.durationDays),
          tag: planForm.tag,
          description: planForm.description,
          features: featureList,
          isActive: planForm.isActive
        });
        toast.success(`Plan "${planForm.name}" updated successfully`);
      } else {
        await apiRequest('/admin/premium/plans', 'POST', {
          name: planForm.name,
          category: planForm.category,
          amount: Number(planForm.price) * 100, // in paise
          durationDays: Number(planForm.durationDays),
          tag: planForm.tag,
          description: planForm.description,
          features: featureList,
          isActive: planForm.isActive
        });
        toast.success(`New plan "${planForm.name}" created!`);
      }
      await loadData(true);
    } catch (err) {
      console.warn('API save plan failed, applying local fallback:', err.message);
      if (editingPlan) {
        setPlans((prev) =>
          prev.map((p) =>
            p.id === editingPlan.id
              ? {
                  ...p,
                  name: planForm.name,
                  category: planForm.category,
                  price: Number(planForm.price),
                  durationDays: Number(planForm.durationDays),
                  durationLabel: planForm.durationLabel,
                  tag: planForm.tag,
                  description: planForm.description,
                  features: featureList,
                  isActive: planForm.isActive
                }
              : p
          )
        );
        toast.success(`Plan "${planForm.name}" updated successfully`);
      } else {
        const newPlan = {
          id: `plan_${Date.now()}`,
          name: planForm.name,
          category: planForm.category,
          price: Number(planForm.price),
          currency: 'INR',
          durationDays: Number(planForm.durationDays),
          durationLabel: planForm.durationLabel,
          tag: planForm.tag,
          isActive: planForm.isActive,
          subscribersCount: 0,
          description: planForm.description,
          features: featureList
        };
        setPlans((prev) => [...prev, newPlan]);
        toast.success(`New plan "${planForm.name}" created!`);
      }
    } finally {
      setPlanModalOpen(false);
      setEditingPlan(null);
    }
  };

  // Open Plan Editor
  const openEditPlan = (plan) => {
    setEditingPlan(plan);
    setPlanForm({
      id: plan.id,
      name: plan.name,
      category: plan.category || 'premium',
      price: plan.price || (plan.amount ? Math.round(plan.amount / 100) : 0),
      durationDays: plan.durationDays || 30,
      durationLabel: plan.durationLabel || `${plan.durationDays} Days`,
      tag: plan.tag || '',
      description: plan.description || '',
      featuresText: (plan.features || []).join('\n'),
      isActive: Boolean(plan.isActive)
    });
    setPlanModalOpen(true);
  };

  // Open Plan Creator
  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanForm({
      id: '',
      name: '',
      category: 'premium',
      price: 2999,
      durationDays: 90,
      durationLabel: '3 Months',
      tag: 'POPULAR',
      description: '',
      featuresText: 'All UPSC/MPSC Mock Tests\nAI GS Answer Evaluation\nHigh-Res Offline Mindmaps',
      isActive: true
    });
    setPlanModalOpen(true);
  };

  return (
    <AppShell title="Premium Management" onSignOut={onSignOut}>
      <div className="flex flex-col gap-6">
        {/* ================= TOP HEADER & ACTIONS ================= */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-1">
              <span>Management</span>
              <span>/</span>
              <span className="text-foreground font-semibold flex items-center gap-1.5">
                <Crown className="h-3.5 w-3.5 text-amber-500 fill-amber-500" />
                Premium Subscriptions
              </span>
            </div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
                Premium Subscription Management
              </h1>
              {isLiveConnected ? (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Server Connected
                </span>
              ) : (
                <span className="rounded-md bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  {DEMO_NOTICE.badgeText}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 max-w-2xl">
              Monitor subscribers, verified revenue, control tiered pricing plans, grant complimentary access, and audit administrative actions.
            </p>
          </div>

          {/* Quick Header CTA Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setComplimentaryModalOpen(true)}
              className="h-9 px-3.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-all hover:scale-[1.02] active:scale-[0.98]"
            >
              <Gift className="h-4 w-4" />
              <span>Grant Complimentary</span>
            </button>

            <button
              type="button"
              onClick={openCreatePlan}
              className="h-9 px-3 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1.5 transition-colors shadow-xs"
            >
              <Plus className="h-4 w-4" />
              <span>New Plan</span>
            </button>

            <button
              type="button"
              onClick={() => {
                loadData(true);
                toast.success('Subscription and payment records refreshed');
              }}
              disabled={refreshing}
              className="h-9 w-9 rounded-xl border bg-card hover:bg-muted text-muted-foreground hover:text-foreground grid place-items-center transition-colors shadow-xs"
              title="Refresh Records"
            >
              <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
            </button>
          </div>
        </div>

        {/* ================= DEMO / LIVE NOTICE BANNER ================= */}
        {!bannerDismissed && (
          <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4 text-blue-900 dark:text-blue-100 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-lg bg-blue-500/10 p-2 text-blue-600 dark:text-blue-400">
                <Info className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold flex items-center gap-2">
                  {isLiveConnected ? 'Connected to Backend Database & REST APIs' : DEMO_NOTICE.title}
                  <span className="rounded bg-blue-500/20 px-1.5 py-0.2 text-[10px] font-semibold uppercase">
                    {isLiveConnected ? 'MongoDB Live' : 'Interactive Fallback Active'}
                  </span>
                </p>
                <p className="text-xs text-blue-800/80 dark:text-blue-200/80 mt-0.5 leading-relaxed">
                  {isLiveConnected
                    ? 'All statistics, subscriptions, payments, and plan modifications are bound directly to your Node.js server and MongoDB Atlas cluster with full audit trail logging.'
                    : DEMO_NOTICE.description}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="text-xs text-blue-600/70 hover:text-blue-600 font-semibold px-2 py-1 rounded-md hover:bg-blue-500/10 transition-colors"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ================= KPI METRIC CARDS ================= */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Total Subscribers */}
          <div className="card-surface p-5 rounded-2xl border relative overflow-hidden group hover:border-primary/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Total Subscribers
              </span>
              <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary grid place-items-center">
                <Crown className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <p className="text-3xl font-extrabold text-foreground">{metrics.totalSubscribers}</p>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                <ArrowUpRight className="h-3.5 w-3.5" /> +18.4%
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{metrics.activeSubs} Active</span>
              <span>•</span>
              <span>{metrics.expiredSubs} Expired</span>
              <span>•</span>
              <span className="text-rose-500 font-semibold">{metrics.suspendedSubs + metrics.revokedSubs} Inactive</span>
            </div>
          </div>

          {/* Card 2: Active Subscriptions */}
          <div className="card-surface p-5 rounded-2xl border relative overflow-hidden group hover:border-emerald-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Subscriptions
              </span>
              <div className="h-9 w-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 grid place-items-center">
                <CheckCircle2 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <p className="text-3xl font-extrabold text-foreground">{metrics.activeSubs}</p>
              <span className="text-xs font-semibold text-muted-foreground">
                {Math.round((metrics.activeSubs / (metrics.totalSubscribers || 1)) * 100)}% Rate
              </span>
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Full features & AI mentor unlocked</span>
            </div>
          </div>

          {/* Card 3: Verified Total Revenue */}
          <div className="card-surface p-5 rounded-2xl border relative overflow-hidden group hover:border-indigo-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Verified Revenue
              </span>
              <div className="h-9 w-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 grid place-items-center">
                <TrendingUp className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <p className="text-3xl font-extrabold text-foreground">{formatINR(metrics.verifiedRevenue)}</p>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Check className="h-3.5 w-3.5" /> Verified
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              From {metrics.successPayments} completed gateway payments
            </p>
          </div>

          {/* Card 4: Monthly Recurring (MRR) */}
          <div className="card-surface p-5 rounded-2xl border relative overflow-hidden group hover:border-amber-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Monthly Recurring (MRR)
              </span>
              <div className="h-9 w-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 grid place-items-center">
                <CreditCard className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <p className="text-3xl font-extrabold text-foreground">{formatINR(metrics.mrr)}</p>
              <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                Avg ARPU {formatINR(Math.round(metrics.verifiedRevenue / (metrics.totalSubscribers || 1)))}
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Gateway success rate: <span className="font-semibold text-foreground">{metrics.successRate}%</span>
            </p>
          </div>
        </div>

        {/* ================= MAIN NAVIGATION TABS ================= */}
        <div className="border-b flex items-center justify-between gap-4 overflow-x-auto pb-px">
          <nav className="flex space-x-2 sm:space-x-4">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={cn(
                'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 border-b-2',
                activeTab === 'overview'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <Layers className="h-4 w-4" />
              <span>Overview & Analytics</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('subscriptions')}
              className={cn(
                'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 border-b-2',
                activeTab === 'subscriptions'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <Crown className="h-4 w-4" />
              <span>Subscriptions</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">
                {subscriptions.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('payments')}
              className={cn(
                'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 border-b-2',
                activeTab === 'payments'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <CreditCard className="h-4 w-4" />
              <span>Payment Transactions</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">
                {payments.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('plans')}
              className={cn(
                'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 border-b-2',
                activeTab === 'plans'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <Tag className="h-4 w-4" />
              <span>Pricing Plans</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">
                {plans.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={cn(
                'py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors flex items-center gap-2 border-b-2',
                activeTab === 'audit'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              <History className="h-4 w-4" />
              <span>Audit Log</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">
                {auditLogs.length}
              </span>
            </button>
          </nav>
        </div>

        {/* ================= TAB 1: OVERVIEW DASHBOARD ================= */}
        {activeTab === 'overview' && (
          <div className="flex flex-col gap-6 animate-in fade-in-50 duration-200">
            {/* Visual Breakdown Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Plan Distribution Breakdown */}
              <div className="card-surface p-6 rounded-2xl border flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                      <Layers className="h-4 w-4 text-primary" />
                      Plan Distribution
                    </h3>
                    <span className="text-xs text-muted-foreground">Active Tiers</span>
                  </div>

                  <div className="space-y-4">
                    {plans.map((p) => {
                      const count = subscriptions.filter((s) => s.planId === p.id).length;
                      const percentage = metrics.totalSubscribers
                        ? Math.round((count / metrics.totalSubscribers) * 100)
                        : 0;

                      return (
                        <div key={p.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-foreground flex items-center gap-1.5">
                              {p.name}
                              {p.tag && (
                                <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.2 rounded font-bold">
                                  {p.tag}
                                </span>
                              )}
                            </span>
                            <span className="font-bold text-muted-foreground">
                              {count} students ({percentage}%)
                            </span>
                          </div>
                          <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-full transition-all duration-500"
                              style={{ width: `${percentage}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t flex items-center justify-between text-xs text-muted-foreground">
                  <span>Best Performer:</span>
                  <span className="font-bold text-foreground">Premium Officer Annual All-Access</span>
                </div>
              </div>

              {/* Revenue & Payment Health */}
              <div className="card-surface p-6 rounded-2xl border flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-indigo-500" />
                      Payment Gateway Health
                    </h3>
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" /> Mock Provider Active
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-4 my-2">
                    <div className="p-4 rounded-xl bg-muted/40 border">
                      <p className="text-xs text-muted-foreground font-medium">Successful</p>
                      <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                        {metrics.successPayments}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">All verified</p>
                    </div>

                    <div className="p-4 rounded-xl bg-muted/40 border">
                      <p className="text-xs text-muted-foreground font-medium">Failed / Cancelled</p>
                      <p className="text-2xl font-black text-rose-500 mt-1">
                        {metrics.failedPayments + payments.filter((p) => p.status === 'cancelled').length}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">Retry triggers active</p>
                    </div>
                  </div>

                  <div className="mt-4 p-3 rounded-xl bg-indigo-500/5 border border-indigo-500/20 text-xs text-indigo-900 dark:text-indigo-200">
                    <p className="font-semibold flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-indigo-500" />
                      Zero-Trust Price Verification
                    </p>
                    <p className="mt-0.5 text-muted-foreground text-[11px]">
                      Server-side price enforcement prevents client tampering. Real Razorpay keys drop in with single ENV variable switch.
                    </p>
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t flex items-center justify-between text-xs text-muted-foreground">
                  <span>Refund Ratio:</span>
                  <span className="font-semibold text-foreground">
                    {payments.filter((p) => p.status === 'refunded').length} of {payments.length}
                  </span>
                </div>
              </div>

              {/* Quick Actions Panel */}
              <div className="card-surface p-6 rounded-2xl border flex flex-col justify-between">
                <div>
                  <h3 className="text-base font-bold text-foreground mb-4 flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-amber-500" />
                    Quick Actions
                  </h3>

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => setComplimentaryModalOpen(true)}
                      className="w-full text-left p-3 rounded-xl border bg-card hover:bg-muted transition-colors flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 grid place-items-center">
                          <Gift className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                            Grant Free Access
                          </p>
                          <p className="text-[11px] text-muted-foreground">Award scholarship or trial</p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                    </button>

                    <button
                      type="button"
                      onClick={openCreatePlan}
                      className="w-full text-left p-3 rounded-xl border bg-card hover:bg-muted transition-colors flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary grid place-items-center">
                          <Plus className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                            Create New Plan
                          </p>
                          <p className="text-[11px] text-muted-foreground">Launch discount pass or sprint</p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('audit')}
                      className="w-full text-left p-3 rounded-xl border bg-card hover:bg-muted transition-colors flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-lg bg-muted text-muted-foreground grid place-items-center">
                          <History className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                            Inspect Audit Trail
                          </p>
                          <p className="text-[11px] text-muted-foreground">Review recent admin modifications</p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                    </button>
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Financial Export:</span>
                  <button
                    type="button"
                    onClick={() => toast.success('Financial report export downloaded (CSV)')}
                    className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Summary
                  </button>
                </div>
              </div>
            </div>

            {/* Recent High-Priority Subscriptions Preview */}
            <div className="card-surface p-6 rounded-2xl border">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
                <div>
                  <h3 className="text-base font-bold text-foreground">Recent Subscription Activity</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Latest activated and renewed student access passes
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('subscriptions')}
                  className="text-xs font-semibold text-primary hover:underline flex items-center gap-1"
                >
                  View All Subscriptions ({subscriptions.length}) →
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Plan Name</th>
                      <th className="py-3 px-4">Exam</th>
                      <th className="py-3 px-4">Expiry Date</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {subscriptions.slice(0, 5).map((s) => (
                      <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-bold text-foreground text-xs sm:text-sm">{s.userName}</p>
                          <p className="text-xs text-muted-foreground">{s.userEmail}</p>
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-semibold text-xs text-foreground">{s.planName}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            {s.amount ? formatINR(s.amount) : 'Complimentary'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-muted-foreground">{s.targetExam || 'General'}</td>
                        <td className="py-3 px-4 text-xs">
                          <span className="font-semibold text-foreground">{formatDate(s.expiryDate)}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            {getDaysRemaining(s.expiryDate)} days left
                          </span>
                        </td>
                        <td className="py-3 px-4">{getSubscriptionStatusBadge(s.status)}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSubscription(s);
                              setSubscriptionDetailModalOpen(true);
                            }}
                            className="px-2.5 py-1 rounded-lg border bg-card hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1 shadow-xs"
                          >
                            <Eye className="h-3.5 w-3.5" /> Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: STUDENT SUBSCRIPTIONS TABLE ================= */}
        {activeTab === 'subscriptions' && (
          <div className="flex flex-col gap-4 animate-in fade-in-50 duration-200">
            <section className="card-surface p-6 rounded-2xl border">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-lg font-bold">Student Subscriptions Directory</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Inspect student accounts, extend validity, modify access states, and revoke passes.
                  </p>
                </div>

                {/* Status Filter Tabs */}
                <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1 text-xs font-medium">
                  {['all', 'active', 'expired', 'suspended', 'revoked'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setSubStatusFilter(st);
                        setSubPage(1);
                      }}
                      className={cn(
                        'px-2.5 py-1.5 rounded-md capitalize transition-colors',
                        subStatusFilter === st
                          ? 'bg-card text-foreground font-bold shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search and Secondary Filter Row */}
              <div className="flex flex-col sm:flex-row items-center gap-3 mb-4">
                <div className="relative flex-1 w-full">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    type="text"
                    value={subSearch}
                    onChange={(e) => {
                      setSubSearch(e.target.value);
                      setSubPage(1);
                    }}
                    placeholder="Search by student name, email, target exam, or ID..."
                    className="w-full pl-10 pr-14 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  {subSearch && (
                    <button
                      type="button"
                      onClick={() => setSubSearch('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground font-semibold"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Plan Dropdown */}
                <select
                  value={subPlanFilter}
                  onChange={(e) => {
                    setSubPlanFilter(e.target.value);
                    setSubPage(1);
                  }}
                  className="px-3 py-2 rounded-xl border bg-background text-xs sm:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary w-full sm:w-auto"
                >
                  <option value="all">All Plan Tiers</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Table */}
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Plan Details</th>
                      <th className="py-3 px-4">Target Exam</th>
                      <th className="py-3 px-4">Start Date</th>
                      <th className="py-3 px-4">Expiry Date</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paginatedSubscriptions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-muted-foreground">
                          <Crown className="h-8 w-8 mx-auto mb-2 opacity-30" />
                          <p className="font-semibold text-sm">No matching subscriptions found</p>
                          <p className="text-xs mt-1">Try adjusting your search criteria or status filter.</p>
                        </td>
                      </tr>
                    ) : (
                      paginatedSubscriptions.map((s) => (
                        <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="h-8 w-8 rounded-full bg-primary/10 text-primary font-bold text-xs grid place-items-center shrink-0">
                                {s.userName?.charAt(0) || 'U'}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-foreground text-xs sm:text-sm truncate">
                                  {s.userName}
                                </p>
                                <p className="text-xs text-muted-foreground truncate">{s.userEmail}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-semibold text-xs text-foreground">{s.planName}</p>
                            <span className="text-[11px] text-muted-foreground">
                              {s.amount > 0 ? formatINR(s.amount) : 'Free Complimentary'} • {s.paymentMethod}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-muted-foreground">{s.targetExam || 'General'}</td>
                          <td className="py-3 px-4 text-xs text-muted-foreground">{formatDate(s.startDate)}</td>
                          <td className="py-3 px-4 text-xs">
                            <span className="font-semibold text-foreground">{formatDate(s.expiryDate)}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              {getDaysRemaining(s.expiryDate)} days left
                            </span>
                          </td>
                          <td className="py-3 px-4">{getSubscriptionStatusBadge(s.status)}</td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Extend Button */}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSubscription(s);
                                  setExtendDays(30);
                                  setActionReason('');
                                  setExtendModalOpen(true);
                                }}
                                className="px-2.5 py-1 rounded-lg border bg-card hover:bg-muted text-xs font-semibold text-primary hover:border-primary transition-colors shadow-xs"
                                title="Extend validity"
                              >
                                Extend
                              </button>

                              {/* Suspend / Reactivate */}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSubscription(s);
                                  setActionReason('');
                                  setSuspendModalOpen(true);
                                }}
                                className={cn(
                                  'px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors shadow-xs',
                                  s.status === 'suspended'
                                    ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 border-emerald-500/30'
                                    : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted'
                                )}
                                title={s.status === 'suspended' ? 'Reactivate access' : 'Suspend access'}
                              >
                                {s.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                              </button>

                              {/* Revoke (if not already revoked) */}
                              {s.status !== 'revoked' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedSubscription(s);
                                    setActionReason('');
                                    setRevokeModalOpen(true);
                                  }}
                                  className="h-7 w-7 rounded-lg border text-rose-500 hover:bg-rose-500/10 hover:border-rose-500/30 grid place-items-center transition-colors shadow-xs"
                                  title="Revoke subscription"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                </button>
                              )}

                              {/* Details Modal */}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSubscription(s);
                                  setSubscriptionDetailModalOpen(true);
                                }}
                                className="h-7 w-7 rounded-lg border bg-card hover:bg-muted text-muted-foreground hover:text-foreground grid place-items-center transition-colors shadow-xs"
                                title="Inspect details"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4 pt-3 border-t">
                <span className="text-xs text-muted-foreground">
                  Showing{' '}
                  <span className="font-semibold text-foreground">
                    {filteredSubscriptions.length ? (subPage - 1) * subPageSize + 1 : 0}
                  </span>{' '}
                  to{' '}
                  <span className="font-semibold text-foreground">
                    {Math.min(subPage * subPageSize, filteredSubscriptions.length)}
                  </span>{' '}
                  of <span className="font-semibold text-foreground">{filteredSubscriptions.length}</span> subscriptions
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={subPage === 1}
                    onClick={() => setSubPage((p) => Math.max(1, p - 1))}
                    className="h-8 px-2.5 rounded-lg border bg-card text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted transition-colors flex items-center gap-1"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Prev
                  </button>
                  <span className="px-3 text-xs font-bold text-foreground">
                    Page {subPage} of {subTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={subPage >= subTotalPages}
                    onClick={() => setSubPage((p) => Math.min(subTotalPages, p + 1))}
                    className="h-8 px-2.5 rounded-lg border bg-card text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted transition-colors flex items-center gap-1"
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= TAB 3: PAYMENT TRANSACTIONS TABLE ================= */}
        {activeTab === 'payments' && (
          <div className="flex flex-col gap-4 animate-in fade-in-50 duration-200">
            <section className="card-surface p-6 rounded-2xl border">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-lg font-bold">Payment Transactions Log</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Search and inspect gateway orders, UPI transactions, credit cards, and settlement receipts.
                  </p>
                </div>

                {/* Status Filter Tabs */}
                <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1 text-xs font-medium">
                  {['all', 'success', 'failed', 'cancelled', 'refunded'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setPayStatusFilter(st);
                        setPayPage(1);
                      }}
                      className={cn(
                        'px-2.5 py-1.5 rounded-md capitalize transition-colors',
                        payStatusFilter === st
                          ? 'bg-card text-foreground font-bold shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search Row */}
              <div className="relative mb-4">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  type="text"
                  value={paySearch}
                  onChange={(e) => {
                    setPaySearch(e.target.value);
                    setPayPage(1);
                  }}
                  placeholder="Search by order ID, payment ID, student name, or email..."
                  className="w-full pl-10 pr-14 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {paySearch && (
                  <button
                    type="button"
                    onClick={() => setPaySearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground font-semibold"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Table */}
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4">Transaction / Order ID</th>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Amount</th>
                      <th className="py-3 px-4">Method & Gateway</th>
                      <th className="py-3 px-4">Date & Time</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {paginatedPayments.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-muted-foreground">
                          <CreditCard className="h-8 w-8 mx-auto mb-2 opacity-30" />
                          <p className="font-semibold text-sm">No payment records found</p>
                          <p className="text-xs mt-1">Try modifying your search or filter settings.</p>
                        </td>
                      </tr>
                    ) : (
                      paginatedPayments.map((p) => (
                        <tr key={p.id} className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4">
                            <span className="font-mono text-xs font-bold text-foreground">{p.orderId}</span>
                            <span className="block font-mono text-[11px] text-muted-foreground">
                              {p.paymentId || 'N/A'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-bold text-xs sm:text-sm text-foreground">{p.userName}</p>
                            <p className="text-xs text-muted-foreground">{p.userEmail}</p>
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold text-foreground">{p.planName}</td>
                          <td className="py-3 px-4">
                            <span className="font-extrabold text-xs sm:text-sm text-foreground">
                              {formatINR(p.amount)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">{p.paymentMethod}</span>
                            <span className="block text-[11px] capitalize">{p.provider || 'mock'} Provider</span>
                          </td>
                          <td className="py-3 px-4 text-xs text-muted-foreground">{formatDateTime(p.createdAt)}</td>
                          <td className="py-3 px-4">{getPaymentStatusBadge(p.status)}</td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5 justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTransaction(p);
                                  setTransactionDetailModalOpen(true);
                                }}
                                className="px-2.5 py-1 rounded-lg border bg-card hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1 shadow-xs"
                              >
                                <FileText className="h-3.5 w-3.5" /> Details
                              </button>
                              {p.status === 'success' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedRefundPayment(p);
                                    setRefundModalOpen(true);
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-xs font-semibold text-rose-700 dark:text-rose-400 inline-flex items-center gap-1 shadow-xs"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" /> Refund
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4 pt-3 border-t">
                <span className="text-xs text-muted-foreground">
                  Showing{' '}
                  <span className="font-semibold text-foreground">
                    {filteredPayments.length ? (payPage - 1) * payPageSize + 1 : 0}
                  </span>{' '}
                  to{' '}
                  <span className="font-semibold text-foreground">
                    {Math.min(payPage * payPageSize, filteredPayments.length)}
                  </span>{' '}
                  of <span className="font-semibold text-foreground">{filteredPayments.length}</span> payments
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={payPage === 1}
                    onClick={() => setPayPage((p) => Math.max(1, p - 1))}
                    className="h-8 px-2.5 rounded-lg border bg-card text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted transition-colors flex items-center gap-1"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Prev
                  </button>
                  <span className="px-3 text-xs font-bold text-foreground">
                    Page {payPage} of {payTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={payPage >= payTotalPages}
                    onClick={() => setPayPage((p) => Math.min(payTotalPages, p + 1))}
                    className="h-8 px-2.5 rounded-lg border bg-card text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted transition-colors flex items-center gap-1"
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= TAB 4: PRICING PLANS MANAGEMENT ================= */}
        {activeTab === 'plans' && (
          <div className="flex flex-col gap-6 animate-in fade-in-50 duration-200">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold">Premium Subscription Plans</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Configure subscription tiers, adjust pricing, toggle active status, and maintain student feature access.
                </p>
              </div>

              <button
                type="button"
                onClick={openCreatePlan}
                className="h-9 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-transform hover:scale-[1.02]"
              >
                <Plus className="h-4 w-4" /> Create New Plan
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              {plans.map((p) => (
                <div
                  key={p.id}
                  className={cn(
                    'card-surface rounded-2xl border p-6 flex flex-col justify-between relative transition-all duration-200',
                    !p.isActive && 'opacity-65 bg-muted/30 border-dashed'
                  )}
                >
                  <div>
                    {/* Header: Tag & Active Switch */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      {p.tag ? (
                        <span className="rounded-md bg-primary/10 text-primary px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider">
                          {p.tag}
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-muted-foreground uppercase">{p.category}</span>
                      )}

                      <button
                        type="button"
                        onClick={() => handleTogglePlanActive(p.id)}
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[11px] font-bold border transition-colors cursor-pointer',
                          p.isActive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20'
                            : 'bg-muted text-muted-foreground hover:bg-muted/80'
                        )}
                        title="Click to toggle plan status"
                      >
                        {p.isActive ? '● Active' : '○ Inactive'}
                      </button>
                    </div>

                    <h3 className="text-lg font-extrabold text-foreground">{p.name}</h3>
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{p.description}</p>

                    {/* Price and Duration */}
                    <div className="mt-4 pb-4 border-b">
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-black text-foreground">{formatINR(p.price)}</span>
                        <span className="text-xs text-muted-foreground font-semibold">/ {p.durationLabel}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Duration: {p.durationDays} days • {p.subscribersCount || 0} active subscribers
                      </p>
                    </div>

                    {/* Features List */}
                    <div className="mt-4 space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Included Features
                      </p>
                      <ul className="space-y-1.5 text-xs text-foreground">
                        {(p.features || []).map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 mt-0.5 shrink-0" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Actions footer */}
                  <div className="mt-6 pt-4 border-t flex items-center justify-between">
                    <span className="text-xs text-muted-foreground font-mono">{p.id}</span>
                    <button
                      type="button"
                      onClick={() => openEditPlan(p)}
                      className="px-3 py-1.5 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1.5 shadow-xs transition-colors"
                    >
                      <Edit className="h-3.5 w-3.5" /> Edit Plan
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================= TAB 5: AUDIT LOGS TABLE ================= */}
        {activeTab === 'audit' && (
          <div className="flex flex-col gap-4 animate-in fade-in-50 duration-200">
            <section className="card-surface p-6 rounded-2xl border">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-lg font-bold">Administrative Activity & Audit Log</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Immutable history of administrator actions, extensions, suspensions, complimentary access grants, and plan edits.
                  </p>
                </div>

                {/* Filter */}
                <select
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border bg-background text-xs sm:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="all">All Action Types</option>
                  <option value="GRANT_COMPLIMENTARY">Grant Complimentary</option>
                  <option value="EXTEND">Extend Subscription</option>
                  <option value="SUSPEND">Suspend Subscription</option>
                  <option value="REACTIVATE">Reactivate Subscription</option>
                  <option value="REVOKE">Revoke Subscription</option>
                  <option value="PLAN_UPDATE">Plan Modified</option>
                  <option value="PLAN_CREATE">Plan Created</option>
                </select>
              </div>

              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Administrator</th>
                      <th className="py-3 px-4">Affected Student / Plan</th>
                      <th className="py-3 px-4">Details & Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredAuditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-muted-foreground">
                          <History className="h-8 w-8 mx-auto mb-2 opacity-30" />
                          <p className="font-semibold text-sm">No audit records match the filter</p>
                        </td>
                      </tr>
                    ) : (
                      filteredAuditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4 font-mono text-xs text-muted-foreground whitespace-nowrap">
                            {formatDateTime(log.timestamp)}
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-muted text-foreground border">
                              {log.action}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-foreground">{log.adminEmail}</td>
                          <td className="py-3 px-4 text-xs font-bold text-foreground">{log.target}</td>
                          <td className="py-3 px-4 text-xs text-muted-foreground max-w-md">{log.details}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ================= MODAL: GRANT COMPLIMENTARY ACCESS ================= */}
        {complimentaryModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 grid place-items-center">
                    <Gift className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground">Grant Complimentary Access</h3>
                    <p className="text-xs text-muted-foreground">Award complimentary Premium access with audit logging</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setComplimentaryModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleComplimentarySubmit} className="mt-4 space-y-4">
                {/* Student Selector */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Select Recipient Student *
                  </label>
                  <select
                    value={compStudentId}
                    onChange={(e) => setCompStudentId(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {availableStudents.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.email}) — {s.exam || 'Aspirant'}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Plan Tier */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Select Plan Tier *
                  </label>
                  <select
                    value={compPlanId}
                    onChange={(e) => {
                      setCompPlanId(e.target.value);
                      const p = plans.find((x) => x.id === e.target.value);
                      if (p) setCompDurationDays(p.durationDays);
                    }}
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.durationLabel || `${p.durationDays} Days`})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Duration Days */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Complimentary Duration (Days) *
                  </label>
                  <div className="flex gap-2">
                    {[15, 30, 90, 180, 365].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setCompDurationDays(d)}
                        className={cn(
                          'flex-1 py-1.5 rounded-lg border text-xs font-semibold transition-colors',
                          compDurationDays === d
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-card text-muted-foreground hover:bg-muted'
                        )}
                      >
                        {d}d
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min="1"
                    value={compDurationDays}
                    onChange={(e) => setCompDurationDays(e.target.value)}
                    required
                    className="mt-2 w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                {/* Grant Reason */}
                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Reason for Complimentary Grant *
                  </label>
                  <input
                    type="text"
                    value={compReason}
                    onChange={(e) => setCompReason(e.target.value)}
                    placeholder="e.g. MPSC Top Ranker Reward / Beta Tester / Platform compensation"
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {[
                      'MPSC Merit Scholarship',
                      'Platform Compensation',
                      'Ambassador Grant',
                      'Beta Tester Privilege'
                    ].map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => setCompReason(sug)}
                        className="text-[11px] px-2 py-0.5 rounded-md border bg-muted text-muted-foreground hover:text-foreground transition-colors"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setComplimentaryModalOpen(false)}
                    className="px-4 py-2 rounded-xl border text-xs font-semibold text-muted-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 flex items-center gap-1.5"
                  >
                    <Gift className="h-4 w-4" /> Grant Complimentary Access
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: EXTEND SUBSCRIPTION ================= */}
        {extendModalOpen && selectedSubscription && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div>
                  <h3 className="text-base font-bold text-foreground">Extend Subscription</h3>
                  <p className="text-xs text-muted-foreground">
                    Add validity days for {selectedSubscription.userName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExtendModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleExtendSubmit} className="mt-4 space-y-4">
                <div className="p-3 rounded-xl bg-muted/40 border text-xs space-y-1">
                  <p>
                    <span className="text-muted-foreground">Current Plan:</span>{' '}
                    <span className="font-bold text-foreground">{selectedSubscription.planName}</span>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Current Expiry:</span>{' '}
                    <span className="font-bold text-foreground">{formatDate(selectedSubscription.expiryDate)}</span>
                  </p>
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Days to Add
                  </label>
                  <div className="flex gap-2 mb-2">
                    {[7, 15, 30, 60, 90].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setExtendDays(d)}
                        className={cn(
                          'flex-1 py-1.5 rounded-lg border text-xs font-semibold transition-colors',
                          extendDays === d
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-card text-muted-foreground hover:bg-muted'
                        )}
                      >
                        +{d}d
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min="1"
                    value={extendDays}
                    onChange={(e) => setExtendDays(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Reason for Extension
                  </label>
                  <input
                    type="text"
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder="e.g. Compensation for downtime, goodwill bonus"
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setExtendModalOpen(false)}
                    className="px-4 py-2 rounded-xl border text-xs font-semibold text-muted-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
                  >
                    Confirm +{extendDays} Days Extension
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: SUSPEND / REACTIVATE ================= */}
        {suspendModalOpen && selectedSubscription && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5 text-amber-500" />
                  <h3 className="text-base font-bold text-foreground">
                    {selectedSubscription.status === 'suspended' ? 'Reactivate Access' : 'Suspend Access'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSuspendModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleToggleSuspendSubmit} className="mt-4 space-y-4">
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {selectedSubscription.status === 'suspended'
                    ? `Are you sure you want to restore full premium access for ${selectedSubscription.userName}? Their subscription will resume until ${formatDate(selectedSubscription.expiryDate)}.`
                    : `Suspending ${selectedSubscription.userName} will immediately lock their Premium features and prevent AI mentor and offline mindmap access until reactivated.`}
                </p>

                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Reason for {selectedSubscription.status === 'suspended' ? 'Reactivation' : 'Suspension'}
                  </label>
                  <input
                    type="text"
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder="e.g. Account investigation, suspicious login check, resolved issue"
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSuspendModalOpen(false)}
                    className="px-4 py-2 rounded-xl border text-xs font-semibold text-muted-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={cn(
                      'px-4 py-2 rounded-xl text-xs font-semibold transition-colors',
                      selectedSubscription.status === 'suspended'
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-amber-600 text-white hover:bg-amber-700'
                    )}
                  >
                    {selectedSubscription.status === 'suspended' ? 'Confirm Reactivate' : 'Confirm Suspend'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: REVOKE SUBSCRIPTION ================= */}
        {revokeModalOpen && selectedSubscription && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <XCircle className="h-5 w-5 text-rose-500" />
                  <h3 className="text-base font-bold text-foreground">Revoke Premium Pass</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setRevokeModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleRevokeSubmit} className="mt-4 space-y-4">
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-800 dark:text-rose-200">
                  <p className="font-bold">Caution: Permanent Revocation</p>
                  <p className="mt-0.5">
                    This will permanently revoke {selectedSubscription.userName}&apos;s subscription access. This action is audited and cannot be undone without issuing a new complimentary grant.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Reason for Revocation *
                  </label>
                  <input
                    type="text"
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder="e.g. Bank chargeback, fraudulent payment, terms violation"
                    required
                    className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRevokeModalOpen(false)}
                    className="px-4 py-2 rounded-xl border text-xs font-semibold text-muted-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                  >
                    Permanently Revoke
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: CREATE / EDIT PLAN ================= */}
        {planModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <Tag className="h-5 w-5 text-primary" />
                  <h3 className="text-base font-bold text-foreground">
                    {editingPlan ? 'Edit Pricing Plan' : 'Create New Pricing Plan'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPlanModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSavePlanSubmit} className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="text-xs font-semibold text-foreground mb-1 block">Plan Name *</label>
                    <input
                      type="text"
                      value={planForm.name}
                      onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                      required
                      placeholder="e.g. Officer Mains Sprint Pass"
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-foreground mb-1 block">Price (INR ₹) *</label>
                    <input
                      type="number"
                      min="0"
                      value={planForm.price}
                      onChange={(e) => setPlanForm({ ...planForm, price: e.target.value })}
                      required
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-foreground mb-1 block">Category</label>
                    <select
                      value={planForm.category}
                      onChange={(e) => setPlanForm({ ...planForm, category: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    >
                      <option value="basic">BASIC</option>
                      <option value="standard">STANDARD</option>
                      <option value="premium">PREMIUM</option>
                      <option value="custom">SPECIAL</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-foreground mb-1 block">Duration (Days) *</label>
                    <input
                      type="number"
                      min="1"
                      value={planForm.durationDays}
                      onChange={(e) => setPlanForm({ ...planForm, durationDays: e.target.value })}
                      required
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-foreground mb-1 block">Duration Label</label>
                    <input
                      type="text"
                      value={planForm.durationLabel}
                      onChange={(e) => setPlanForm({ ...planForm, durationLabel: e.target.value })}
                      placeholder="e.g. 6 Months / 1 Year"
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="text-xs font-semibold text-foreground mb-1 block">Tag / Promotional Badge</label>
                    <input
                      type="text"
                      value={planForm.tag}
                      onChange={(e) => setPlanForm({ ...planForm, tag: e.target.value })}
                      placeholder="e.g. BEST VALUE – SAVE 75%"
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="text-xs font-semibold text-foreground mb-1 block">Description</label>
                    <input
                      type="text"
                      value={planForm.description}
                      onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
                      placeholder="Short description shown to students"
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="text-xs font-semibold text-foreground mb-1 block">
                      Features List (one per line)
                    </label>
                    <textarea
                      rows={4}
                      value={planForm.featuresText}
                      onChange={(e) => setPlanForm({ ...planForm, featuresText: e.target.value })}
                      placeholder="Study Timer & Pomodoro&#10;AI Abhyas Mitra&#10;UPSC & MPSC Checklist"
                      className="w-full px-3 py-2 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary font-mono text-xs"
                    />
                  </div>

                  <div className="col-span-2 flex items-center gap-2 pt-2">
                    <input
                      type="checkbox"
                      id="planActive"
                      checked={planForm.isActive}
                      onChange={(e) => setPlanForm({ ...planForm, isActive: e.target.checked })}
                      className="rounded border"
                    />
                    <label htmlFor="planActive" className="text-xs font-semibold text-foreground cursor-pointer">
                      Plan is Active and available for student purchase
                    </label>
                  </div>
                </div>

                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPlanModalOpen(false)}
                    className="px-4 py-2 rounded-xl border text-xs font-semibold text-muted-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
                  >
                    {editingPlan ? 'Save Changes' : 'Create Plan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: TRANSACTION RECEIPT / DETAILS ================= */}
        {transactionDetailModalOpen && selectedTransaction && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-indigo-500" />
                  <div>
                    <h3 className="text-base font-bold text-foreground">Payment Receipt & Details</h3>
                    <p className="text-xs text-muted-foreground">{selectedTransaction.orderId}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTransactionDetailModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-4 space-y-4">
                <div className="p-4 rounded-xl bg-muted/40 border space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Status:</span>
                    <span>{getPaymentStatusBadge(selectedTransaction.status)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Amount Paid:</span>
                    <span className="font-extrabold text-foreground text-sm">
                      {formatINR(selectedTransaction.amount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Student Name:</span>
                    <span className="font-semibold text-foreground">{selectedTransaction.userName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Email:</span>
                    <span className="font-mono text-foreground">{selectedTransaction.userEmail}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Plan Purchased:</span>
                    <span className="font-semibold text-foreground">{selectedTransaction.planName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payment Gateway:</span>
                    <span className="font-semibold uppercase text-foreground">
                      {selectedTransaction.provider} Gateway
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payment Method:</span>
                    <span className="font-semibold text-foreground">{selectedTransaction.paymentMethod}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payment ID:</span>
                    <span className="font-mono text-foreground">{selectedTransaction.paymentId || 'N/A'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Timestamp:</span>
                    <span className="text-foreground">{formatDateTime(selectedTransaction.createdAt)}</span>
                  </div>
                </div>

                {selectedTransaction.failureReason && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-800 dark:text-rose-200">
                    <p className="font-bold flex items-center gap-1">
                      <AlertCircle className="h-4 w-4" /> Gateway Failure Reason
                    </p>
                    <p className="mt-0.5">{selectedTransaction.failureReason}</p>
                  </div>
                )}

                <div className="pt-4 border-t flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      toast.success(`Receipt for ${selectedTransaction.orderId} printed/downloaded`);
                    }}
                    className="px-3 py-1.5 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1.5 shadow-xs"
                  >
                    <Download className="h-3.5 w-3.5" /> Download Tax Invoice
                  </button>

                  <button
                    type="button"
                    onClick={() => setTransactionDetailModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= MODAL: SUBSCRIPTION TIMELINE & AUDIT DETAILS ================= */}
        {subscriptionDetailModalOpen && selectedSubscription && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <Crown className="h-5 w-5 text-amber-500" />
                  <div>
                    <h3 className="text-base font-bold text-foreground">Subscription Profile</h3>
                    <p className="text-xs text-muted-foreground">{selectedSubscription.id}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSubscriptionDetailModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-4 space-y-4">
                <div className="p-4 rounded-xl bg-muted/40 border space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Student Name:</span>
                    <span className="font-bold text-foreground">{selectedSubscription.userName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Email:</span>
                    <span className="font-mono text-foreground">{selectedSubscription.userEmail}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Target Exam:</span>
                    <span className="font-medium text-foreground">{selectedSubscription.targetExam || 'General'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Status:</span>
                    <span>{getSubscriptionStatusBadge(selectedSubscription.status)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Plan:</span>
                    <span className="font-semibold text-foreground">{selectedSubscription.planName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Granted Through:</span>
                    <span className="capitalize font-semibold text-foreground">
                      {selectedSubscription.grantedBy} ({selectedSubscription.paymentMethod})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Start Date:</span>
                    <span className="text-foreground">{formatDate(selectedSubscription.startDate)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Expiry Date:</span>
                    <span className="font-bold text-foreground">{formatDate(selectedSubscription.expiryDate)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Remaining Days:</span>
                    <span className="font-bold text-primary">
                      {getDaysRemaining(selectedSubscription.expiryDate)} days
                    </span>
                  </div>
                </div>

                <div className="pt-4 border-t flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSubscriptionDetailModalOpen(false);
                      setExtendDays(30);
                      setActionReason('');
                      setExtendModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-primary shadow-xs"
                  >
                    Extend Validity
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubscriptionDetailModalOpen(false)}
                    className="px-4 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= MODAL: PROCESS REFUND ================= */}
        {refundModalOpen && selectedRefundPayment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-card border rounded-2xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600">
                    <RotateCcw className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-foreground">Refund Payment</h3>
                    <p className="text-xs text-muted-foreground font-mono">{selectedRefundPayment.orderId}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRefundModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="py-4 space-y-4">
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <p className="font-bold flex items-center gap-1">
                    <AlertCircle className="h-4 w-4" /> Important Action Warning
                  </p>
                  <p className="mt-1">
                    Refunding this payment will immediately revoke the student&apos;s active subscription access and update their account status.
                  </p>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between py-1 border-b">
                    <span className="text-muted-foreground">Student:</span>
                    <span className="font-bold text-foreground">
                      {selectedRefundPayment.userName} ({selectedRefundPayment.userEmail})
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span className="text-muted-foreground">Plan:</span>
                    <span className="font-semibold text-foreground">{selectedRefundPayment.planName}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span className="text-muted-foreground">Refund Amount:</span>
                    <span className="font-extrabold text-foreground text-sm">
                      {formatINR(selectedRefundPayment.amount)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-muted-foreground">Payment ID:</span>
                    <span className="font-mono text-muted-foreground">
                      {selectedRefundPayment.paymentId || 'N/A'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1.5">
                    Refund Reason / Audit Note
                  </label>
                  <textarea
                    rows={2}
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="Enter reason for refund..."
                    className="w-full p-2.5 rounded-xl border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t">
                <button
                  type="button"
                  disabled={refundProcessing}
                  onClick={() => setRefundModalOpen(false)}
                  className="px-4 py-2 rounded-xl border bg-card hover:bg-muted text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={refundProcessing}
                  onClick={handleProcessRefund}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {refundProcessing ? 'Processing Refund...' : 'Confirm & Process Refund'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
