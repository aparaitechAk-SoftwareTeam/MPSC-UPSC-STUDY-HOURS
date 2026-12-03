import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  RefreshControl,
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  Alert,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  AppState
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, LinearGradient, Stop, Path, Rect } from 'react-native-svg';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getTranslation } from './translations';
import { smartApiFetch } from './api';

// Safe require for react-native-razorpay native module (avoids crash on web or unlinked envs)
let RazorpayCheckout = null;
try {
  const rzpModule = require('react-native-razorpay');
  RazorpayCheckout = rzpModule.default || rzpModule;
} catch (_) {
  RazorpayCheckout = null;
}

// Safe dictionary for known English-to-Marathi feature translations.
// Any feature not in this dictionary will fall back to its original string safely.
const FEATURE_TRANSLATIONS_MR = {
  'Study timer & Pomodoro stopwatch': 'अभ्यास टायमर आणि पोमोडोरो स्टॉपवॉच',
  'UPSC & MPSC syllabus checklist': 'UPSC व MPSC अभ्यासक्रम चेकलिस्ट',
  'Daily study goals & planner': 'दैनिक अभ्यास ध्येय आणि टास्क प्लॅनर',
  '30-Day study streak & analytics': '३०-दिवसीय सातत्य व अभ्यास विश्लेषण',
  'AI Abhyas Mitra (20 doubts / day)': 'AI अभ्यास मित्र (२० शंका / दिवस)',
  'AI Abhyas Mitra (20 doubts/day)': 'AI अभ्यास मित्र (२० शंका / दिवस)',
  'Basic reminder notifications': 'मूलभूत अभ्यास सूचना व स्मरणपत्रे',
  'Everything in Basic Pass': 'बेसिक पास मधील सर्व सुविधा',
  'Everything in Basic plans': 'बेसिक पास मधील सर्व सुविधा',
  'Unlimited study session history': 'अमर्याद अभ्यास सत्र इतिहास नोंदणी',
  'Advanced weekly & monthly analytics': 'प्रगत साप्ताहिक व मासिक विश्लेषण',
  'Custom daily & weekly study targets': 'दैनिक व साप्ताहिक सानुकूल अभ्यास ध्येय',
  'Smart study planner & routines': 'स्मार्ट अभ्यास नियोजक व वेळापत्रक',
  'AI Abhyas Mitra (60 doubts / day)': 'AI अभ्यास मित्र मार्गदर्शन (६० शंका / दिवस)',
  'AI Abhyas Mitra (60 doubts/day)': 'AI अभ्यास मित्र मार्गदर्शन (६० शंका / दिवस)',
  'Cloud backup & multi-device sync': 'क्लाउड बॅकअप व मल्टी-डिव्हाइस सिंक',
  'Downloadable PDF study reports': 'अभ्यास अहवाल पीडीएफ डाउनलोड',
  'Everything in Standard & Basic Pass': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Everything in Standard & Basic PLUS:': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Everything in Standard & Basic plans': 'स्टँडर्ड व बेसिक मधील सर्व सुविधा',
  'Unlimited 24/7 AI Abhyas Mitra mentor': 'अमर्याद २४/७ AI अभ्यास मित्र मार्गदर्शक',
  'AI GS Mains Answer Evaluation & rubric': 'AI मुख्य परीक्षा उत्तर तपासणी व गुणदान',
  '25+ Years solved Prelims & Mains PYQs': '२५+ वर्षे सोडवलेले पूर्व व मुख्य PYQ संच',
  'High-res offline Mindmaps & PDFs': 'सर्व विषयांचे हाय-डेफिनिशन offline माइंडमॅप्स',
  'Annual performance reports & heatmaps': 'वार्षिक कामगिरी अहवाल व प्रगती हीटमॅप',
  'Zen focus binaural study beats': 'सखोल एकाग्रता झेन ऑडिओ व बीट्स',
  'Priority VIP Mentor Helpdesk (< 2 hrs)': 'प्राधान्य व्हीआयपी तिकीट मदत (< २ तास)',
  'Full-length 10 Prelims Mock Tests': '१० संपूर्ण प्रिलिम्स मॉक टेस्ट',
  'Instant state-level percentile rank': 'त्वरित राज्यस्तरीय पर्सेंटाइल रँक',
  'Topic-wise weak area diagnostics': 'विषयनिहाय कमकुवत घटकांचे विश्लेषण',
  'Downloadable answer keys': 'डाउनलोड करण्यायोग्य उत्तरतालिका',
  'All Mock Tests': 'सर्व सराव परीक्षा',
  '24/7 AI Mentor': '२४/७ AI मेंटर',
  'Subject Mindmaps': 'विषयनिहाय माइंडमॅप्स',
  'Weekend test series': 'वीकेंड टेस्ट सिरीज व मॉक पेपर्स',
  'Recorded sessions': 'रेकॉर्ड केलेले मार्गदर्शन सत्र',
  'All UPSC/MPSC Mock Tests': 'सर्व UPSC/MPSC मॉक टेस्ट संच',
  'AI GS Answer Evaluation': 'AI सामान्य अध्ययन उत्तर तपासणी',
  'High-Res Offline Mindmaps': 'सर्व विषयांचे ऑफलाइन माइंडमॅप्स'
};

function translateFeature(feature, lang) {
  if (lang !== 'mr' || typeof feature !== 'string') return feature;
  return FEATURE_TRANSLATIONS_MR[feature.trim()] || feature;
}

// Normalizes a MongoDB PremiumPlan document into formatted UI values in INR
function normalizePlan(rawPlan, lang) {
  if (!rawPlan) return null;
  const id = rawPlan.id || rawPlan._id;
  const name = rawPlan.name || 'Premium Plan';
  const amountPaise = Number(rawPlan.amount || 0);
  const priceRupees = Math.round(amountPaise / 100);
  const formattedPrice = `₹${priceRupees.toLocaleString('en-IN')}`;
  const durationDays = Number(rawPlan.durationDays || 30);
  const categoryRaw = String(rawPlan.category || 'custom').toLowerCase();
  const tag = rawPlan.tag || '';
  const description = rawPlan.description || '';

  let durationLabel = '';
  let periodDesc = '';
  let durationSubtext = '';

  if (durationDays === 365) {
    durationLabel = lang === 'mr' ? '/वर्ष' : '/year';
    periodDesc = lang === 'mr' ? '१२ महिने (३६५ दिवस) ऑल-एक्सेस पास' : '12 Months (365 Days) Annual All-Access';
    const perMo = Math.round(priceRupees / 12);
    durationSubtext =
      lang === 'mr'
        ? `३६५ दिवस • फक्त ₹${perMo.toLocaleString('en-IN')}/महिना`
        : `365 Days • Just ₹${perMo.toLocaleString('en-IN')}/mo`;
  } else if (durationDays === 180) {
    durationLabel = lang === 'mr' ? '/६ महिने' : '/6 months';
    periodDesc = lang === 'mr' ? '६ महिने (१८० दिवस) प्रगत अभ्यास तयारी' : '6 Months (180 Days) Preparation Sprint';
    durationSubtext = lang === 'mr' ? '१८० दिवस अभ्यास पास' : '180 Days Study Pass';
  } else if (durationDays === 90) {
    durationLabel = lang === 'mr' ? '/९० दिवस' : '/90 days';
    periodDesc = lang === 'mr' ? '९० दिवस सराव व टेस्ट सिरीज' : '90 Days Test Series Pass';
    durationSubtext = lang === 'mr' ? '९० दिवस अभ्यास पास' : '90 Days Pass';
  } else if (durationDays === 30) {
    if (name.toLowerCase().includes('weekend') || name.toLowerCase().includes('warrior')) {
      durationLabel = lang === 'mr' ? '/३० दिवस' : '/30 days';
      periodDesc = lang === 'mr' ? '३० दिवस वीकेंड क्रॅश कोर्स' : '30 Days Weekend Crash Course';
      durationSubtext = lang === 'mr' ? '३० दिवस वैधता' : '30 Days Validity';
    } else {
      durationLabel = lang === 'mr' ? '/महिना' : '/month';
      periodDesc = lang === 'mr' ? '३० दिवस (१ महिना) अभ्यास पास' : '30 Days (1 Month) Starter Billing';
      durationSubtext = lang === 'mr' ? '३० दिवस अभ्यास पास' : '30 Days Study Pass';
    }
  } else {
    durationLabel = lang === 'mr' ? `/${durationDays} दिवस` : `/${durationDays} days`;
    periodDesc = lang === 'mr' ? `${durationDays} दिवस अभ्यास पास` : `${durationDays} Days Pass`;
    durationSubtext = lang === 'mr' ? `${durationDays} दिवस वैधता` : `${durationDays} Days Validity`;
  }

  let localizedTitle = name;
  if (lang === 'mr') {
    if (id === 'plan_basic' || (name.includes('Basic') && !name.includes('Warrior'))) {
      localizedTitle = 'बेसिक अभ्यास पास';
    } else if (id === 'plan_standard' || (name.includes('Standard') && !name.includes('Series'))) {
      localizedTitle = 'स्टँडर्ड ६-महिने बूस्टर पास';
    } else if (id === 'plan_premium' || (name.includes('Premium') && !name.includes('Warrior'))) {
      localizedTitle = 'प्रीमियम अधिकारी वार्षिक ऑल-एक्सेस';
    } else if (name.toLowerCase().includes('weekend') || name.toLowerCase().includes('warrior')) {
      localizedTitle = 'वीकेंड वॉरियर पास';
    } else if (name.toLowerCase().includes('test series')) {
      localizedTitle = 'टेस्ट सिरीज पास';
    }
  }

  const rawFeatures = Array.isArray(rawPlan.features) ? rawPlan.features : [];
  const localizedFeatures = rawFeatures.map((f) => translateFeature(f, lang));

  return {
    ...rawPlan,
    id,
    name,
    title: localizedTitle,
    amount: amountPaise,
    price: priceRupees,
    currency: rawPlan.currency || 'INR',
    currencySymbol: '₹',
    priceLabel: formattedPrice,
    durationDays,
    durationLabel,
    periodDesc,
    durationSubtext,
    category: categoryRaw.toUpperCase(),
    categoryRaw,
    tag,
    description,
    features: localizedFeatures,
    rawFeatures,
    isActive: rawPlan.isActive !== false
  };
}

// Authoritative fallback active plans aligned with MongoDB Atlas catalogue
const FALLBACK_ACTIVE_PLANS = [
  {
    id: 'plan_basic',
    name: 'Basic Monthly Pass',
    description: '1 Month Starter Billing for focused daily preparation',
    amount: 99900,
    currency: 'INR',
    durationDays: 30,
    tag: 'STARTER',
    category: 'basic',
    isActive: true,
    features: [
      'Study timer & Pomodoro stopwatch',
      'UPSC & MPSC syllabus checklist',
      'Daily study goals & planner',
      '30-Day study streak & analytics',
      'AI Abhyas Mitra (20 doubts / day)',
      'Basic reminder notifications'
    ]
  },
  {
    id: 'plan_standard',
    name: 'Standard 6-Month Sprint',
    description: '6 Months Preparation Sprint for comprehensive revision',
    amount: 199900,
    currency: 'INR',
    durationDays: 180,
    tag: 'POPULAR',
    category: 'standard',
    isActive: true,
    features: [
      'Everything in Basic Pass',
      'Unlimited study session history',
      'Advanced weekly & monthly analytics',
      'Custom daily & weekly study targets',
      'Smart study planner & routines',
      'AI Abhyas Mitra (60 doubts / day)',
      'Cloud backup & multi-device sync',
      'Downloadable PDF study reports'
    ]
  },
  {
    id: 'plan_premium',
    name: 'Premium Officer All-Access',
    description: '12 Months Annual All-Access Pass with VIP Mentorship',
    amount: 299900,
    currency: 'INR',
    durationDays: 365,
    tag: '★ BEST VALUE – SAVE 75%',
    category: 'premium',
    isActive: true,
    features: [
      'Everything in Standard & Basic Pass',
      'Unlimited 24/7 AI Abhyas Mitra mentor',
      'AI GS Mains Answer Evaluation & rubric',
      '25+ Years solved Prelims & Mains PYQs',
      'High-res offline Mindmaps & PDFs',
      'Annual performance reports & heatmaps',
      'Zen focus binaural study beats',
      'Priority VIP Mentor Helpdesk (< 2 hrs)'
    ]
  },
  {
    id: 'plan_test_series_1795071616692',
    name: 'Test series',
    description: 'Full-length 10 Prelims Mock Tests with detailed analysis',
    amount: 69900,
    currency: 'INR',
    durationDays: 90,
    tag: 'POPULAR',
    category: 'standard',
    isActive: true,
    features: [
      'Full-length 10 Prelims Mock Tests',
      'Instant state-level percentile rank',
      'Topic-wise weak area diagnostics',
      'Downloadable answer keys'
    ]
  },
  {
    id: 'plan_weekend_warrior_pass_1795064525247',
    name: 'Weekend Warrior Pass',
    description: 'Special weekend-only intensive crash courses and tests',
    amount: 4000,
    currency: 'INR',
    durationDays: 30,
    tag: 'FLASH SALE',
    category: 'basic',
    isActive: true,
    features: [
      'All Mock Tests',
      '24/7 AI Mentor',
      'Subject Mindmaps'
    ]
  }
];

const NET_BANKING_BANKS = [
  { id: 'sbi', name: 'State Bank of India', short: 'SBI' },
  { id: 'hdfc', name: 'HDFC Bank', short: 'HDFC' },
  { id: 'icici', name: 'ICICI Bank', short: 'ICICI' },
  { id: 'axis', name: 'Axis Bank', short: 'AXIS' },
  { id: 'kotak', name: 'Kotak Bank', short: 'KOTAK' },
  { id: 'pnb', name: 'Punjab National Bank', short: 'PNB' },
  { id: 'bob', name: 'Bank of Baroda', short: 'BOB' }
];

const WALLET_PROVIDERS = [
  { id: 'paytm', name: 'Paytm Wallet' },
  { id: 'phonepe', name: 'PhonePe Wallet' },
  { id: 'amazonpay', name: 'Amazon Pay' },
  { id: 'mobikwik', name: 'MobiKwik' }
];

export default function ProSubscriptionScreen({
  user,
  initialPlans,
  theme,
  isDarkMode,
  lang = 'mr',
  t: customT,
  req: customReq,
  selectedOffer = null,
  onClearSelectedOffer,
  onSelectTab,
  onUpdateUser,
  onRefresh
}) {
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth >= 768; // Desktop, tablet or wide browser view

  const t = (k, fb) => (customT ? customT(k, fb) : getTranslation(k, lang, fb));
  const isDark = Boolean(isDarkMode);

  // Active theme tokens aligned with Abhyas project design system
  const colors = {
    bg: theme?.bg || (isDark ? '#0A1612' : '#F6F9F6'),
    cardBg: theme?.cardBg || theme?.card || (isDark ? '#11221B' : '#FFFFFF'),
    border: theme?.border || theme?.line || (isDark ? '#17382A' : '#D1FAE5'),
    text: theme?.text || theme?.ink || (isDark ? '#F0FDF4' : '#0F291E'),
    muted: theme?.muted || (isDark ? '#86A394' : '#4B6357'),
    green: theme?.green || theme?.primary || '#059669',
    teal: theme?.teal || theme?.mid || (isDark ? '#34D399' : '#0D9488'),
    blue: theme?.blue || '#2563EB',
    gold: theme?.amber || '#F59E0B',
    goldBg: theme?.amberSoft || (isDark ? '#3D2506' : '#FEF3C7')
  };

  // Active Subscription State
  const [isPremiumActive, setIsPremiumActive] = useState(
    user?.subscriptionTier === 'pro' ||
      user?.subscriptionTier === 'premium' ||
      Boolean(user?.subscriptionExpiresAt)
  );
  const [activePlanName, setActivePlanName] = useState(
    user?.subscriptionPlan || 'Premium Officer All-Access'
  );
  const [expiryDate, setExpiryDate] = useState(user?.subscriptionExpiresAt || null);

  // Dynamic Plans State from MongoDB Atlas (with authoritative fallback active plans)
  const [plansList, setPlansList] = useState(
    Array.isArray(initialPlans) && initialPlans.length > 0 ? initialPlans : FALLBACK_ACTIVE_PLANS
  );
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansError, setPlansError] = useState(null);

  // Selected Plan for checkout: defaults to 'plan_premium'
  const [selectedPlanId, setSelectedPlanId] = useState(
    Array.isArray(initialPlans) && initialPlans.length > 0 ? initialPlans[0].id : 'plan_premium'
  );

  // Subscription Status & Refresh States
  const [subscriptionStatus, setSubscriptionStatus] = useState(
    user?.subscriptionStatus || (user?.subscriptionTier === 'premium' ? 'active' : 'none')
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Simulation & Payment History States
  const [simulationMode, setSimulationMode] = useState('success'); // 'success' | 'failed' | 'cancelled'
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Modals & Sheets
  const [checkoutModalVisible, setCheckoutModalVisible] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [successModalVisible, setSuccessModalVisible] = useState(false);
  const [manageModalVisible, setManageModalVisible] = useState(false);
  const [termsModalVisible, setTermsModalVisible] = useState(false);
  const [expandedFaq, setExpandedFaq] = useState(null);

  // Authoritative Active Plan Details & Modals
  const [activeSubDetails, setActiveSubDetails] = useState(null);
  const [detailsModalVisible, setDetailsModalVisible] = useState(false);
  const [receiptModalVisible, setReceiptModalVisible] = useState(false);

  // Interactive Checkout Methods & Simulation State
  const [checkoutTab, setCheckoutTab] = useState('qr'); // 'qr' | 'upi_id' | 'card' | 'netbanking' | 'wallet'
  const [upiIdInput, setUpiIdInput] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [cardHolder, setCardHolder] = useState(user?.name || '');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [selectedBank, setSelectedBank] = useState('sbi');
  const [selectedWallet, setSelectedWallet] = useState('paytm');
  const [qrCountdown, setQrCountdown] = useState(600); // 10 minutes countdown

  // Countdown timer for Simulated UPI QR
  useEffect(() => {
    let timer = null;
    if (checkoutModalVisible && checkoutTab === 'qr') {
      timer = setInterval(() => {
        setQrCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    } else {
      setQrCountdown(600);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [checkoutModalVisible, checkoutTab]);

  const cardBrand = useMemo(() => {
    const clean = cardNumber.replace(/\s/g, '');
    if (clean.startsWith('4')) return 'VISA';
    if (clean.startsWith('51') || clean.startsWith('52') || clean.startsWith('53') || clean.startsWith('54') || clean.startsWith('55')) return 'MASTERCARD';
    if (clean.startsWith('60') || clean.startsWith('65') || clean.startsWith('81') || clean.startsWith('82')) return 'RUPAY';
    return 'CARD';
  }, [cardNumber]);

  const handleCardNumberChange = (text) => {
    const raw = text.replace(/[^0-9]/g, '').slice(0, 16);
    const formatted = raw.match(/.{1,4}/g)?.join(' ') || raw;
    setCardNumber(formatted);
  };

  const handleExpiryChange = (text) => {
    const raw = text.replace(/[^0-9]/g, '').slice(0, 4);
    if (raw.length >= 3) {
      setCardExpiry(raw.slice(0, 2) + '/' + raw.slice(2));
    } else {
      setCardExpiry(raw);
    }
  };

  // Robust API Caller with safe non-JSON error handling
  const apiCall = async (route, method = 'GET', body = null) => {
    if (customReq) {
      return await customReq(route, method, body);
    }
    let token = null;
    try {
      token = await AsyncStorage.getItem('@abhyas_token');
    } catch {}
    const res = await smartApiFetch(route, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: res.ok ? text : (res.status === 404 ? 'Resource not found' : `HTTP ${res.status}`) };
    }
    if (!res.ok) {
      throw new Error(data.error || (res.status === 404 ? 'Resource not found' : `Request failed with status ${res.status}`));
    }
    return data;
  };

  // Load authoritative subscription status & dynamic plans from backend
  const loadSubscriptionData = async () => {
    try {
      // 1. Fetch dynamic plans from MongoDB Atlas
      if (plansList.length === 0) setLoadingPlans(true);
      setPlansError(null);
      try {
        const plansRes = await apiCall('/premium/plans');
        if (plansRes && Array.isArray(plansRes.plans) && plansRes.plans.length > 0) {
          setPlansList(plansRes.plans);
          setSelectedPlanId((prev) => {
            const exists = plansRes.plans.some((p) => p.id === prev);
            if (exists) return prev;
            const pref =
              plansRes.plans.find((p) => p.id === 'plan_premium') ||
              plansRes.plans.find((p) => (p.category || '').toLowerCase() === 'premium') ||
              plansRes.plans[0];
            return pref ? pref.id : prev;
          });
        } else {
          setPlansList((prev) => (prev && prev.length > 0 ? prev : FALLBACK_ACTIVE_PLANS));
        }
      } catch (pErr) {
        console.warn('Fetch plans notice, using catalogue plans:', pErr?.message);
        setPlansList((prev) => (prev && prev.length > 0 ? prev : FALLBACK_ACTIVE_PLANS));
      } finally {
        setLoadingPlans(false);
      }

      // 2. Fetch authoritative status
      try {
        const statusRes = await apiCall('/premium/status');
        if (statusRes) {
          setActiveSubDetails(statusRes);
          const statusVal = statusRes.status || (statusRes.isActive ? 'active' : 'none');
          setSubscriptionStatus(statusVal);

          if (statusRes.isActive) {
            setIsPremiumActive(true);
            if (statusRes.planName) setActivePlanName(statusRes.planName);
            if (statusRes.expiryDate) {
              const formatted = new Date(statusRes.expiryDate).toLocaleDateString(
                lang === 'mr' ? 'mr-IN' : 'en-IN',
                { day: 'numeric', month: 'short', year: 'numeric' }
              );
              setExpiryDate(formatted);
            }
          } else {
            setIsPremiumActive(false);
            if (statusRes.planName) setActivePlanName(statusRes.planName);
            if (statusRes.expiryDate) {
              const formatted = new Date(statusRes.expiryDate).toLocaleDateString(
                lang === 'mr' ? 'mr-IN' : 'en-IN',
                { day: 'numeric', month: 'short', year: 'numeric' }
              );
              setExpiryDate(formatted);
            }
          }

          if (onUpdateUser) {
            onUpdateUser({
              subscriptionTier: statusRes.tier || (statusRes.isActive ? 'premium' : 'free'),
              subscriptionPlan: statusRes.planName || '',
              subscriptionExpiresAt: statusRes.expiryDate || '',
              subscriptionStatus: statusVal
            });
          }
        }
      } catch (sErr) {
        console.warn('Status endpoint notice:', sErr?.message);
        if (user?.subscriptionTier === 'premium') {
          setIsPremiumActive(true);
        }
      }
    } catch (err) {
      console.warn('Load subscription data notice:', err?.message);
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh().catch(() => {});
      }
      await loadSubscriptionData();
    } catch (e) {
      console.warn('Manual refresh notice:', e?.message);
    } finally {
      setIsRefreshing(false);
    }
  };

  // Restore cached subscription & Sync with backend on mount and foreground focus
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const storedSub = await AsyncStorage.getItem('@abhyas_pro_subscription');
        if (storedSub && isMounted) {
          const parsed = JSON.parse(storedSub);
          if (parsed?.expiresAt && new Date(parsed.expiresAt).getTime() > Date.now()) {
            setIsPremiumActive(true);
            setActivePlanName(parsed.planName || 'Premium Officer All-Access');
            setExpiryDate(parsed.expiresAtFormatted || parsed.expiresAt);
          }
        }
      } catch {}

      if (isMounted) {
        await loadSubscriptionData();
      }
    })();

    // Auto-refetch when mobile app returns to the foreground
    const handleAppStateChange = (nextAppState) => {
      if (nextAppState === 'active' && isMounted) {
        loadSubscriptionData();
      }
    };
    const sub =
      AppState && AppState.addEventListener
        ? AppState.addEventListener('change', handleAppStateChange)
        : null;

    return () => {
      isMounted = false;
      if (sub && sub.remove) sub.remove();
    };
  }, []);

  // Sync on user prop update
  useEffect(() => {
    if (user?.subscriptionTier === 'pro' || user?.subscriptionTier === 'premium') {
      setIsPremiumActive(true);
      setActivePlanName(user?.subscriptionPlan || activePlanName);
      setExpiryDate(user?.subscriptionExpiresAt || expiryDate);
      if (user?.subscriptionStatus) setSubscriptionStatus(user.subscriptionStatus);
    } else if (user?.subscriptionTier === 'free') {
      setIsPremiumActive(false);
      if (user?.subscriptionStatus) setSubscriptionStatus(user.subscriptionStatus);
    }
  }, [user]);

  // Validate selectedOffer (must be an active offer within validFrom..validUntil with positive offerPrice)
  const validSelectedOffer = useMemo(() => {
    if (!selectedOffer) return null;
    if (selectedOffer.announcementType && selectedOffer.announcementType !== 'offer') return null;
    if (selectedOffer.isActive === false) return null;
    const price = selectedOffer.offerPrice != null ? Number(selectedOffer.offerPrice) : null;
    if (price == null || Number.isNaN(price) || price <= 0) return null;
    const todayStr = new Date().toISOString().slice(0, 10);
    if (selectedOffer.validFrom && String(selectedOffer.validFrom).slice(0, 10) > todayStr) return null;
    if (selectedOffer.validUntil && String(selectedOffer.validUntil).slice(0, 10) < todayStr) return null;
    return selectedOffer;
  }, [selectedOffer]);

  // Dynamic Normalized Plans from MongoDB Atlas
  const normalizedPlansList = useMemo(() => {
    return (plansList || []).map((p) => normalizePlan(p, lang)).filter(Boolean);
  }, [plansList, lang]);

  const baseActivePlans = useMemo(() => {
    const activePlans = normalizedPlansList.filter((p) => p.isActive !== false);
    const priority = ['plan_basic', 'plan_standard', 'plan_premium'];
    const core = [];
    for (const pid of priority) {
      const match = activePlans.find((p) => p.id === pid);
      if (match) core.push(match);
    }
    const additional = activePlans.filter((p) => !priority.includes(p.id));
    return [...core, ...additional];
  }, [normalizedPlansList]);

  const matchedOfferPlanId = useMemo(() => {
    if (!validSelectedOffer || baseActivePlans.length === 0) return null;
    if (validSelectedOffer.planId) {
      const exactById = baseActivePlans.find((p) => p.id === validSelectedOffer.planId);
      if (exactById) return exactById.id;
    }
    const haystack = `${validSelectedOffer.courseName || ''} ${validSelectedOffer.offerTitle || ''} ${validSelectedOffer.title || ''}`.toLowerCase();
    const byName = baseActivePlans.find(
      (p) =>
        (p.name && haystack.includes(p.name.toLowerCase())) ||
        (p.title && haystack.includes(p.title.toLowerCase()))
    );
    if (byName) return byName.id;
    if (haystack.includes('basic') || haystack.includes('monthly') || haystack.includes('starter')) {
      const basic = baseActivePlans.find((p) => p.id === 'plan_basic' || p.categoryRaw === 'basic');
      if (basic) return basic.id;
    }
    if (haystack.includes('standard') || haystack.includes('6-month') || haystack.includes('6 month') || haystack.includes('sprint')) {
      const std = baseActivePlans.find((p) => p.id === 'plan_standard' || p.categoryRaw === 'standard');
      if (std) return std.id;
    }
    const prem = baseActivePlans.find((p) => p.id === 'plan_premium' || p.categoryRaw === 'premium');
    return (prem || baseActivePlans[0]).id;
  }, [validSelectedOffer, baseActivePlans]);

  useEffect(() => {
    if (matchedOfferPlanId) {
      setSelectedPlanId(matchedOfferPlanId);
    }
  }, [matchedOfferPlanId]);

  const displayPlans = useMemo(() => {
    if (!validSelectedOffer || !matchedOfferPlanId) return baseActivePlans;
    const offerPriceRupees = Math.round(Number(validSelectedOffer.offerPrice));
    return baseActivePlans.map((plan) => {
      if (plan.id !== matchedOfferPlanId) return plan;
      const originalPriceRupees =
        validSelectedOffer.originalPrice != null && Number(validSelectedOffer.originalPrice) > 0
          ? Math.round(Number(validSelectedOffer.originalPrice))
          : plan.price;
      return {
        ...plan,
        price: offerPriceRupees,
        amount: offerPriceRupees * 100,
        priceLabel: `₹${offerPriceRupees.toLocaleString('en-IN')}`,
        originalPrice: originalPriceRupees,
        originalPriceLabel: `₹${originalPriceRupees.toLocaleString('en-IN')}`,
        offerApplied: validSelectedOffer,
        offerDiscountLabel: validSelectedOffer.discount || ''
      };
    });
  }, [baseActivePlans, validSelectedOffer, matchedOfferPlanId]);

  const selectedPlan = useMemo(() => {
    if (displayPlans.length === 0) return null;
    const found = displayPlans.find((p) => p.id === selectedPlanId);
    if (found) return found;
    const premiumPlan = displayPlans.find((p) => p.id === 'plan_premium');
    return premiumPlan || displayPlans[0];
  }, [displayPlans, selectedPlanId]);

  // Open Checkout for a specific plan
  const handleSelectPlanAndCheckout = (planId) => {
    if (planId === 'free') {
      Alert.alert(
        lang === 'mr' ? 'मोफत विद्यार्थी खाते' : 'Basic Aspirant Free Tier',
        lang === 'mr'
          ? 'आपण आधीच मूलभूत मोफत ट्रॅकिंग वापरत आहात! सर्व प्रगत सुविधांसाठी बेसिक, स्टँडर्ड किंवा प्रीमियम पास निवडा.'
          : 'You are currently enjoying the Free Plan! Select Basic, Standard, or Premium Officer to unlock all advanced tools.'
      );
      return;
    }
    setSelectedPlanId(planId);
    setCheckoutModalVisible(true);
  };

  // Confirm and Activate Subscription via Payment Gateway
  const handleConfirmPayment = async () => {
    if (!selectedPlan) {
      Alert.alert(
        lang === 'mr' ? 'त्रुटी' : 'Error',
        lang === 'mr' ? 'कृपया एक वैध सबस्क्रिप्शन प्लॅन निवडा.' : 'Please select a valid subscription plan.'
      );
      return;
    }

    setPaymentProcessing(true);

    try {
      // 1. Initiate order creation on backend with authoritative MongoDB plan ID
      let orderData = null;
      try {
        orderData = await apiCall('/premium/create-order', 'POST', {
          planId: selectedPlan.id,
          ...(selectedPlan.offerApplied?.id ? { offerId: selectedPlan.offerApplied.id } : {})
        });
      } catch (orderErr) {
        console.warn('API create order notice, using fallback simulation:', orderErr?.message);
      }

      // If backend order was generated
      const effectiveOrder = orderData?.order || orderData;
      if (effectiveOrder && effectiveOrder.orderId) {
        // Native Razorpay Checkout (when live provider is active and native module loaded)
        if (effectiveOrder.provider === 'razorpay' && RazorpayCheckout && Platform.OS !== 'web') {
          const rzpKey = effectiveOrder.keyId || process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID || '';
          const rzpOptions = {
            description: selectedPlan.description || selectedPlan.title || 'Abhyas Premium Subscription',
            image: 'https://raw.githubusercontent.com/aparaitechAk-SoftwareTeam/MPSC-UPSC-STUDY-HOURS/main/assets/icon.png',
            currency: effectiveOrder.currency || 'INR',
            key: rzpKey,
            amount: effectiveOrder.amount, // in paise
            name: 'Abhyas Tracker',
            order_id: effectiveOrder.orderId,
            prefill: {
              email: user?.email || '',
              contact: user?.phone || '',
              name: user?.name || ''
            },
            theme: { color: colors.teal || '#0D9488' }
          };

          try {
            const checkoutResult = await RazorpayCheckout.open(rzpOptions);
            const verifyData = await apiCall('/premium/verify-payment', 'POST', {
              orderId: checkoutResult.razorpay_order_id || effectiveOrder.orderId,
              paymentId: checkoutResult.razorpay_payment_id,
              signature: checkoutResult.razorpay_signature,
              paymentMethod: 'razorpay'
            });

            if (!verifyData.success) {
              setPaymentProcessing(false);
              Alert.alert(
                lang === 'mr' ? 'पेमेंट अयशस्वी' : 'Payment Failed',
                verifyData.failureReason || (lang === 'mr' ? 'पेमेंट प्रक्रिया पूर्ण होऊ शकली नाही.' : 'Payment was not successful or was declined.')
              );
              return;
            }

            const activeSub = verifyData.subscription || {};
            const expiryFormatted = activeSub.expiryDate
              ? new Date(activeSub.expiryDate).toLocaleDateString(
                  lang === 'mr' ? 'mr-IN' : 'en-IN',
                  { day: 'numeric', month: 'short', year: 'numeric' }
                )
              : '1 Year';

            setIsPremiumActive(true);
            setActivePlanName(activeSub.planName || selectedPlan.title);
            setExpiryDate(expiryFormatted);

            const record = {
              tier: (selectedPlan.categoryRaw || 'premium').toLowerCase(),
              planId: selectedPlan.id,
              planName: activeSub.planName || selectedPlan.title,
              amountPaid: Math.round((effectiveOrder.amount || selectedPlan.amount || 0) / 100),
              currency: effectiveOrder.currency || selectedPlan.currency || 'INR',
              subscribedAt: new Date().toISOString(),
              expiresAt: activeSub.expiryDate || new Date(Date.now() + (selectedPlan.durationDays || 30) * 24 * 60 * 60 * 1000).toISOString(),
              expiresAtFormatted: expiryFormatted
            };
            await AsyncStorage.setItem('@abhyas_pro_subscription', JSON.stringify(record));

            if (onUpdateUser) {
              onUpdateUser({
                subscriptionTier: 'premium',
                subscriptionPlan: activeSub.planName || selectedPlan.title,
                subscriptionExpiresAt: expiryFormatted
              });
            }

            setPaymentProcessing(false);
            setCheckoutModalVisible(false);
            setSuccessModalVisible(true);
            return;
          } catch (checkoutErr) {
            setPaymentProcessing(false);
            const isDismissed = checkoutErr?.code === 0 || checkoutErr?.code === 2;
            Alert.alert(
              lang === 'mr' ? (isDismissed ? 'पेमेंट रद्द केले' : 'पेमेंट अयशस्वी') : (isDismissed ? 'Payment Cancelled' : 'Payment Failed'),
              isDismissed
                ? (lang === 'mr' ? 'आपण पेमेंट प्रक्रिया रद्द केली आहे.' : 'Payment checkout was cancelled.')
                : (checkoutErr?.description || checkoutErr?.message || 'Payment could not be completed.')
            );
            return;
          }
        }

        // Determine paymentMethod from active checkout tab
        let effectiveMethod = 'upi_qr';
        if (checkoutTab === 'qr') effectiveMethod = 'upi_qr';
        else if (checkoutTab === 'upi_id') effectiveMethod = upiIdInput ? `upi_id:${upiIdInput.trim()}` : 'upi_id';
        else if (checkoutTab === 'card') effectiveMethod = `${cardBrand.toLowerCase()}_card`;
        else if (checkoutTab === 'netbanking') effectiveMethod = `netbanking_${selectedBank}`;
        else if (checkoutTab === 'wallet') effectiveMethod = `wallet_${selectedWallet}`;

        // Standard / Mock Gateway Verification
        try {
          const verifyData = await apiCall('/premium/verify-payment', 'POST', {
            orderId: effectiveOrder.orderId,
            paymentId: effectiveOrder.paymentId,
            simulatedResult: simulationMode, // 'success' | 'failed' | 'cancelled' | 'expired' | 'pending'
            paymentMethod: effectiveMethod
          });

          if (!verifyData.success) {
            setPaymentProcessing(false);
            Alert.alert(
              lang === 'mr' ? 'पेमेंट अयशस्वी' : 'Payment Failed',
              verifyData.failureReason || (lang === 'mr' ? 'पेमेंट प्रक्रिया पूर्ण होऊ शकली नाही.' : 'Payment was not successful or was declined.')
            );
            return;
          }

          // Payment Success!
          const activeSub = verifyData.subscription || {};
          const expiryFormatted = activeSub.expiryDate
            ? new Date(activeSub.expiryDate).toLocaleDateString(
                lang === 'mr' ? 'mr-IN' : 'en-IN',
                { day: 'numeric', month: 'short', year: 'numeric' }
              )
            : '1 Year';

          setIsPremiumActive(true);
          setActivePlanName(activeSub.planName || selectedPlan.title);
          setExpiryDate(expiryFormatted);
          setSubscriptionStatus('active');

          const record = {
            tier: (selectedPlan.categoryRaw || 'premium').toLowerCase(),
            planId: selectedPlan.id,
            planName: activeSub.planName || selectedPlan.title,
            amountPaid: Math.round((effectiveOrder.amount || selectedPlan.amount || 0) / 100),
            currency: effectiveOrder.currency || selectedPlan.currency || 'INR',
            subscribedAt: new Date().toISOString(),
            expiresAt: activeSub.expiryDate || new Date(Date.now() + (selectedPlan.durationDays || 30) * 24 * 60 * 60 * 1000).toISOString(),
            expiresAtFormatted: expiryFormatted
          };
          await AsyncStorage.setItem('@abhyas_pro_subscription', JSON.stringify(record));

          if (onUpdateUser) {
            onUpdateUser({
              subscriptionTier: 'premium',
              subscriptionPlan: activeSub.planName || selectedPlan.title,
              subscriptionExpiresAt: expiryFormatted,
              subscriptionStatus: 'active'
            });
          }

          await loadSubscriptionData();

          setPaymentProcessing(false);
          setCheckoutModalVisible(false);
          setSuccessModalVisible(true);
          return;
        } catch (verifyErr) {
          setPaymentProcessing(false);
          Alert.alert(
            lang === 'mr' ? 'पेमेंट अयशस्वी' : 'Payment Failed',
            verifyErr.message || (lang === 'mr' ? 'पेमेंट पडताळणी अयशस्वी झाली.' : 'Payment verification failed.')
          );
          return;
        }
      }

      // Offline Simulation / Fallback Flow
      if (simulationMode === 'failed' || simulationMode === 'cancelled') {
        setPaymentProcessing(false);
        Alert.alert(
          lang === 'mr' ? 'पेमेंट अयशस्वी' : 'Payment Failed',
          simulationMode === 'cancelled'
            ? (lang === 'mr' ? 'पेमेंट रद्द करण्यात आले.' : 'Payment was cancelled by user.')
            : (lang === 'mr' ? 'बँकेने व्यवहार नाकारला (अपुरा निधी).' : 'Bank declined transaction (insufficient funds).')
        );
        return;
      }

      const expDate = new Date();
      expDate.setDate(expDate.getDate() + (selectedPlan.durationDays || 30));
      const expiryIso = expDate.toISOString();
      const expiryFormatted = expDate.toLocaleDateString(
        lang === 'mr' ? 'mr-IN' : 'en-IN',
        { day: 'numeric', month: 'short', year: 'numeric' }
      );

      const record = {
        tier: (selectedPlan.categoryRaw || 'premium').toLowerCase(),
        planId: selectedPlan.id,
        planName: selectedPlan.title,
        amountPaid: selectedPlan.price || 0,
        currency: 'INR',
        subscribedAt: new Date().toISOString(),
        expiresAt: expiryIso,
        expiresAtFormatted: expiryFormatted
      };

      await AsyncStorage.setItem('@abhyas_pro_subscription', JSON.stringify(record));

      setIsPremiumActive(true);
      setActivePlanName(selectedPlan.title);
      setExpiryDate(expiryFormatted);

      if (onUpdateUser) {
        onUpdateUser({
          subscriptionTier: 'premium',
          subscriptionPlan: selectedPlan.title,
          subscriptionExpiresAt: expiryFormatted
        });
      }

      setPaymentProcessing(false);
      setCheckoutModalVisible(false);
      setSuccessModalVisible(true);
    } catch (e) {
      setPaymentProcessing(false);
      Alert.alert(
        lang === 'mr' ? 'त्रुटी' : 'Error',
        e?.message || (lang === 'mr' ? 'पेमेंट प्रक्रिया पूर्ण करता आली नाही. कृपया पुन्हा प्रयत्न करा.' : 'Payment failed. Please try again.')
      );
    }
  };

  // Open Payment History Modal
  const handleOpenPaymentHistory = async () => {
    setLoadingHistory(true);
    setHistoryModalVisible(true);
    try {
      const data = await apiCall('/premium/payment-history');
      if (data && Array.isArray(data.payments)) {
        setPaymentHistory(data.payments);
      }
    } catch (err) {
      console.log('Payment history error:', err?.message);
    } finally {
      setLoadingHistory(false);
    }
  };

  // Restore Purchases
  const handleRestorePurchases = async () => {
    try {
      // 1. Try checking backend status first
      try {
        const statusRes = await apiCall('/premium/status');
        if (statusRes && statusRes.isActive) {
          setIsPremiumActive(true);
          if (statusRes.planName) setActivePlanName(statusRes.planName);
          if (statusRes.expiryDate) {
            const formatted = new Date(statusRes.expiryDate).toLocaleDateString(
              lang === 'mr' ? 'mr-IN' : 'en-IN',
              { day: 'numeric', month: 'short', year: 'numeric' }
            );
            setExpiryDate(formatted);
          }
          Alert.alert(
            lang === 'mr' ? 'खरेदी पूर्ववत झाली' : 'Purchases Restored',
            t('purchasesRestored', 'Purchases restored successfully. Your subscription is up to date.')
          );
          return;
        }
      } catch (beErr) {
        // Fall back to storage check
      }

      // 2. Local AsyncStorage fallback
      const stored = await AsyncStorage.getItem('@abhyas_pro_subscription');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.expiresAt && new Date(parsed.expiresAt).getTime() > Date.now()) {
          setIsPremiumActive(true);
          setActivePlanName(parsed.planName || 'Premium Officer All-Access');
          setExpiryDate(parsed.expiresAtFormatted || parsed.expiresAt);
          Alert.alert(
            lang === 'mr' ? 'खरेदी पूर्ववत झाली' : 'Purchases Restored',
            t('purchasesRestored', 'Purchases restored successfully. Your subscription is up to date.')
          );
          return;
        }
      }
      Alert.alert(
        lang === 'mr' ? 'माहिती' : 'Info',
        lang === 'mr'
          ? 'कोणतेही सक्रिय सबस्क्रिप्शन आढळले नाही. आपण नवीन सबस्क्रिप्शन सुरू करू शकता.'
          : 'No active subscription found for this account.'
      );
    } catch {
      Alert.alert(
        lang === 'mr' ? 'त्रुटी' : 'Error',
        lang === 'mr' ? 'खरेदी तपासता आली नाही.' : 'Could not restore purchases.'
      );
    }
  };

  // Cancel Subscription Flow (Scheduled Cancellation)
  const handleCancelSubscription = () => {
    Alert.alert(
      lang === 'mr' ? 'स्वयंचलित नूतनीकरण रद्द करायचे का?' : 'Cancel Subscription Auto-Renewal?',
      lang === 'mr'
        ? `स्वयंचलित नूतनीकरण बंद केले जाईल. आपली प्रीमियम वर्गणी ${expiryDate || 'विद्यमान कालावधी संपेपर्यंत'} पूर्णपणे चालू राहील.`
        : `Auto-renewal will be turned off. You will retain FULL Premium benefits until your current billing period ends (${expiryDate || 'current period'}).`,
      [
        { text: lang === 'mr' ? 'वर्गणी चालू ठेवा' : 'Keep Subscription', style: 'cancel' },
        {
          text: lang === 'mr' ? 'होय, नूतनीकरण थांबवा' : 'Stop Auto-Renewal',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await apiCall('/premium/cancel-subscription', 'POST', {
                reason: 'Student initiated scheduled cancellation'
              });
              setManageModalVisible(false);
              await loadSubscriptionData();
              Alert.alert(
                lang === 'mr' ? 'नूतनीकरण थांबवले' : 'Auto-Renewal Cancelled',
                res.message || (lang === 'mr'
                  ? `स्वयंचलित नूतनीकरण थांबवले आहे. आपण ${expiryDate || 'कालावधी संपेपर्यंत'} सर्व सुविधा वापरू शकता.`
                  : `Auto-renewal has been turned off. You retain all Premium benefits until ${expiryDate || 'expiry'}.`)
              );
            } catch (err) {
              Alert.alert(
                lang === 'mr' ? 'त्रुटी' : 'Error',
                err.message || 'Failed to cancel subscription'
              );
            }
          }
        }
      ]
    );
  };

  // Reactivate Subscription Flow
  const handleReactivateSubscription = async () => {
    try {
      const res = await apiCall('/premium/reactivate-subscription', 'POST');
      setManageModalVisible(false);
      await loadSubscriptionData();
      Alert.alert(
        lang === 'mr' ? 'नूतनीकरण सुरू झाले' : 'Subscription Reactivated',
        res.message || 'Auto-renewal has been reactivated successfully.'
      );
    } catch (err) {
      Alert.alert(
        lang === 'mr' ? 'त्रुटी' : 'Error',
        err.message || 'Failed to reactivate auto-renewal'
      );
    }
  };

  // FAQs List
  const faqs = [
    {
      q: lang === 'mr' ? 'अभ्यास प्रीमियम मध्ये UPSC आणि MPSC दोन्ही समाविष्ट आहे का?' : 'Does Premium cover both UPSC and MPSC?',
      a: lang === 'mr'
        ? 'होय! प्रीमियम मध्ये युपीएससी नागरी सेवा व एमपीएससी राज्यसेवा/कंबाइन या दोन्ही परीक्षांचे सविस्तर अभ्यासक्रम, २५+ वर्षांचे प्रश्नसंच, आणि AI अभ्यास मित्र मार्गदर्शन उपलब्ध आहे.'
        : 'Yes! Complete syllabus tracking, 25+ years question banks, and AI mentorship for both UPSC and MPSC civil services examinations are included.'
    },
    {
      q: lang === 'mr' ? 'AI मुख्य परीक्षा उत्तर तपासणी कशी कार्य करते?' : 'How does AI Mains Answer Evaluation work?',
      a: lang === 'mr'
        ? 'अभ्यास मित्र तुमच्या उत्तरांचे अधिकृत आयोगाच्या निकषांनुसार (प्रस्तावना-मुख्य भाग-निष्कर्ष, घटनात्मक कलमे, अचूक संदर्भ) विश्लेषण करून गुणदान व सुधारणा सूचना देतो.'
        : 'Abhyas Mitra evaluates handwritten and typed answers according to official UPSC/MPSC rubric standards: structure, constitutional articles, keywords, and marks allocation.'
    },
    {
      q: lang === 'mr' ? 'मी इंटरनेटशिवाय ऑफलाइन अभ्यास करू शकतो का?' : 'Can I use basic tracking features offline?',
      a: lang === 'mr'
        ? 'होय! मूलभूत अभ्यास टायमर, ऑफलाइन तास नोंदणी व अभ्यासक्रम चेकलिस्ट इंटरनेट नसताना १००% कार्य करतात. प्रीमियम मधील नोट्सही ऑफलाइन डाउनलोड करता येतात.'
        : 'Yes! Core study timer, manual hour logging, and checklist operate 100% offline. Premium revision mindmaps can also be downloaded for offline viewing.'
    },
    {
      q: lang === 'mr' ? 'मी सबस्क्रिप्शन कधीही रद्द करू शकतो का?' : 'Can I cancel anytime?',
      a: lang === 'mr'
        ? 'होय! कोणतेही बंधन नाही. तुम्ही कधीही एका क्लिकवर ॲपमधून किंवा गुगल प्ले स्टोअरमधून सबस्क्रिप्शन रद्द करू शकता.'
        : 'Yes! You can cancel anytime directly from the app or Google Play Store. You will retain access until the end of your billing cycle.'
    }
  ];

  // ================= CARD BUILDERS (DYNAMIC FROM MONGODB) =================
  const renderPlanCard = (plan, wide) => {
    const isPremium =
      plan.id === 'plan_premium' ||
      (plan.tag && plan.tag.includes('BEST VALUE')) ||
      (plan.categoryRaw === 'premium' && !plan.id.includes('warrior'));
    const isBasic = plan.id === 'plan_basic' || plan.categoryRaw === 'basic';

    if (isPremium) {
      return (
        <View
          key={plan.id}
          style={[
            wide ? styles.refCardPremiumWide : styles.refCardPremiumMobile,
            { borderColor: '#D97706' }
          ]}
        >
          {/* Top White Half with Gold Header Pill */}
          <View style={styles.refCardTopWhiteFeatured}>
            <View style={styles.refGoldPillWrapper}>
              <Svg height="26" width="118" style={StyleSheet.absoluteFillObject}>
                <Defs>
                  <LinearGradient id={`pillGrad_${plan.id}`} x1="0" y1="0" x2="1" y2="0">
                    <Stop offset="0%" stopColor="#FDE047" />
                    <Stop offset="50%" stopColor="#F59E0B" />
                    <Stop offset="100%" stopColor="#D97706" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="118" height="26" rx="13" fill={`url(#pillGrad_${plan.id})`} />
              </Svg>
              <Text style={styles.refGoldPillText} numberOfLines={1}>
                {plan.tag ? plan.tag.toUpperCase() : 'PREMIUM'}
              </Text>
            </View>

            <Text style={styles.refCardPlanNameFeatured} numberOfLines={2}>
              {plan.title || plan.name}
            </Text>

            <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
              <Text style={styles.refCardPriceTextFeatured}>{plan.priceLabel}</Text>
              {Boolean(plan.offerApplied && plan.originalPriceLabel) && (
                <Text style={{ fontSize: 15, color: '#9CA3AF', textDecorationLine: 'line-through', fontWeight: '700' }}>
                  {plan.originalPriceLabel}
                </Text>
              )}
              {Boolean(plan.offerApplied && plan.offerDiscountLabel) && (
                <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>
                    {plan.offerDiscountLabel}
                  </Text>
                </View>
              )}
            </View>
            <Text style={styles.refCardDurationTextGold}>
              {plan.durationSubtext}
            </Text>

            {Boolean(plan.description) && (
              <Text style={styles.refCardDescText} numberOfLines={2}>
                {plan.description}
              </Text>
            )}
          </View>

          {/* Bottom Luxury Gold Container */}
          <View style={[styles.refCardBottomContainer, { minHeight: 345 }]}>
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFillObject}
            >
              <Defs>
                <LinearGradient id={`premGrad_${plan.id}`} x1="0" y1="0" x2="0.8" y2="1">
                  <Stop offset="0%" stopColor="#F59E0B" />
                  <Stop offset="50%" stopColor="#D97706" />
                  <Stop offset="100%" stopColor="#92400E" />
                </LinearGradient>
              </Defs>
              <Path
                d="M 0 6 L 50 0 L 100 6 L 100 100 L 0 100 Z"
                fill={`url(#premGrad_${plan.id})`}
              />
            </Svg>

            <View style={styles.refFeaturesList}>
              {plan.features.map((feat, idx) => (
                <View key={idx} style={styles.refFeatureItemRow}>
                  <Ionicons name="checkmark-sharp" size={14} color="#451A03" style={styles.refCheckIcon} />
                  <Text style={styles.refFeatureTextDark} numberOfLines={2}>
                    {feat}
                  </Text>
                </View>
              ))}
            </View>

            <TouchableOpacity
              style={styles.refDarkBuyBtn}
              activeOpacity={0.85}
              onPress={() => handleSelectPlanAndCheckout(plan.id)}
            >
              <Text style={styles.refDarkBuyBtnText}>
                {lang === 'mr' ? 'आत्ताच खरेदी करा' : 'BUY NOW'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    if (isBasic) {
      return (
        <View
          key={plan.id}
          style={[
            wide ? styles.refCardWide : styles.refCardMobile,
            { borderColor: colors.border }
          ]}
        >
          {/* Top White Half */}
          <View style={styles.refCardTopWhite}>
            <Text style={styles.refCardCategoryBasic}>
              {plan.tag ? plan.tag.toUpperCase() : 'BASIC'}
            </Text>

            <Text style={styles.refCardPlanName} numberOfLines={2}>
              {plan.title || plan.name}
            </Text>

            <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
              <Text style={styles.refCardPriceText}>{plan.priceLabel}</Text>
              {Boolean(plan.offerApplied && plan.originalPriceLabel) && (
                <Text style={{ fontSize: 14, color: '#9CA3AF', textDecorationLine: 'line-through', fontWeight: '700' }}>
                  {plan.originalPriceLabel}
                </Text>
              )}
              {Boolean(plan.offerApplied && plan.offerDiscountLabel) && (
                <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>
                    {plan.offerDiscountLabel}
                  </Text>
                </View>
              )}
            </View>
            <Text style={styles.refCardDurationText}>
              {plan.durationSubtext}
            </Text>

            {Boolean(plan.description) && (
              <Text style={styles.refCardDescText} numberOfLines={2}>
                {plan.description}
              </Text>
            )}
          </View>

          {/* Bottom Purple-to-Cyan Gradient Container */}
          <View style={styles.refCardBottomContainer}>
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFillObject}
            >
              <Defs>
                <LinearGradient id={`basicGrad_${plan.id}`} x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0%" stopColor="#7C3AED" />
                  <Stop offset="50%" stopColor="#9333EA" />
                  <Stop offset="100%" stopColor="#06B6D4" />
                </LinearGradient>
              </Defs>
              <Path
                d="M 0 0 L 100 8 L 100 100 L 0 100 Z"
                fill={`url(#basicGrad_${plan.id})`}
              />
            </Svg>

            <View style={styles.refFeaturesList}>
              {plan.features.map((feat, idx) => (
                <View key={idx} style={styles.refFeatureItemRow}>
                  <Ionicons name="checkmark-sharp" size={14} color="#FBCFE8" style={styles.refCheckIcon} />
                  <Text style={styles.refFeatureTextWhite} numberOfLines={2}>
                    {feat}
                  </Text>
                </View>
              ))}
            </View>

            <TouchableOpacity
              style={styles.refBasicBuyBtn}
              activeOpacity={0.85}
              onPress={() => handleSelectPlanAndCheckout(plan.id)}
            >
              <Text style={styles.refBasicBuyBtnText}>
                {lang === 'mr' ? 'आत्ताच खरेदी करा' : 'BUY NOW'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    // Standard / Custom Card
    return (
      <View
        key={plan.id}
        style={[
          wide ? styles.refCardWide : styles.refCardMobile,
          { borderColor: colors.border }
        ]}
      >
        {/* Top White Half */}
        <View style={styles.refCardTopWhite}>
          <Text style={styles.refCardCategoryStandard}>
            {plan.tag ? plan.tag.toUpperCase() : plan.category}
          </Text>

          <Text style={styles.refCardPlanName} numberOfLines={2}>
            {plan.title || plan.name}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <Text style={styles.refCardPriceText}>{plan.priceLabel}</Text>
            {Boolean(plan.offerApplied && plan.originalPriceLabel) && (
              <Text style={{ fontSize: 14, color: '#9CA3AF', textDecorationLine: 'line-through', fontWeight: '700' }}>
                {plan.originalPriceLabel}
              </Text>
            )}
            {Boolean(plan.offerApplied && plan.offerDiscountLabel) && (
              <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>
                  {plan.offerDiscountLabel}
                </Text>
              </View>
            )}
          </View>
          <Text style={styles.refCardDurationText}>
            {plan.durationSubtext}
          </Text>

          {Boolean(plan.description) && (
            <Text style={styles.refCardDescText} numberOfLines={2}>
              {plan.description}
            </Text>
          )}
        </View>

        {/* Bottom Metallic Silver/Chrome Container */}
        <View style={styles.refCardBottomContainer}>
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFillObject}
          >
            <Defs>
              <LinearGradient id={`stdGrad_${plan.id}`} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0%" stopColor="#F1F5F9" />
                <Stop offset="45%" stopColor="#CBD5E1" />
                <Stop offset="100%" stopColor="#64748B" />
              </LinearGradient>
            </Defs>
            <Path
              d="M 0 8 L 100 0 L 100 100 L 0 100 Z"
              fill={`url(#stdGrad_${plan.id})`}
            />
          </Svg>

          <View style={styles.refFeaturesList}>
            {plan.features.map((feat, idx) => (
              <View key={idx} style={styles.refFeatureItemRow}>
                <Ionicons name="checkmark-sharp" size={14} color="#1E293B" style={styles.refCheckIcon} />
                <Text style={styles.refFeatureTextSlate} numberOfLines={2}>
                  {feat}
                </Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={styles.refDarkBuyBtn}
            activeOpacity={0.85}
            onPress={() => handleSelectPlanAndCheckout(plan.id)}
          >
            <Text style={styles.refDarkBuyBtnText}>
              {lang === 'mr' ? 'आत्ताच खरेदी करा' : 'BUY NOW'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {/* Top Header Bar with Real-Time Refresh & History */}
      <View style={[styles.topHeaderBar, { backgroundColor: colors.cardBg, borderBottomColor: colors.border }]}>
        <View style={styles.topHeaderLeft}>
          <Ionicons name="sparkles" size={18} color="#F59E0B" style={{ marginRight: 6 }} />
          <Text style={[styles.topHeaderTitle, { color: colors.text }]}>
            {lang === 'mr' ? 'अभ्यास प्रीमियम' : 'Abhyas Premium'}
          </Text>
        </View>
        <View style={styles.topHeaderRight}>
          <TouchableOpacity
            style={[styles.headerIconBtn, { borderColor: colors.border }]}
            onPress={handleManualRefresh}
            activeOpacity={0.7}
            disabled={isRefreshing}
          >
            {isRefreshing ? (
              <ActivityIndicator size="small" color={colors.green} />
            ) : (
              <Ionicons name="refresh" size={17} color={colors.text} />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerIconBtn, { borderColor: colors.border, marginLeft: 8 }]}
            onPress={handleOpenPaymentHistory}
            activeOpacity={0.7}
          >
            <Ionicons name="receipt-outline" size={17} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleManualRefresh}
            colors={['#10B981', '#3B82F6']}
            tintColor={colors.green}
          />
        }
      >
        {/* ================= 2. PROMINENT MY ACTIVE PLAN SECTION ================= */}
        {isPremiumActive ? (
          <View
            style={[
              styles.standardCard,
              {
                backgroundColor: isDark ? '#0F261E' : '#F0FDF4',
                borderColor: '#10B981',
                borderWidth: 1.5,
                padding: 16
              }
            ]}
          >
            {/* Header Badges */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View
                  style={{
                    backgroundColor:
                      activeSubDetails?.status === 'cancellation_scheduled'
                        ? '#F59E0B'
                        : activeSubDetails?.grantedBy === 'complimentary'
                        ? '#8B5CF6'
                        : '#10B981',
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 12,
                    flexDirection: 'row',
                    alignItems: 'center'
                  }}
                >
                  <Ionicons
                    name={
                      activeSubDetails?.status === 'cancellation_scheduled'
                        ? 'time-outline'
                        : activeSubDetails?.grantedBy === 'complimentary'
                        ? 'gift-outline'
                        : 'shield-checkmark'
                    }
                    size={13}
                    color="#FFFFFF"
                    style={{ marginRight: 4 }}
                  />
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 0.5 }}>
                    {activeSubDetails?.status === 'cancellation_scheduled'
                      ? (lang === 'mr' ? 'नूतनीकरण बंद (सक्रिय)' : 'CANCELLATION SCHEDULED')
                      : activeSubDetails?.grantedBy === 'complimentary'
                      ? (lang === 'mr' ? 'मोफत शिष्यवृत्ती' : 'COMPLIMENTARY')
                      : (lang === 'mr' ? 'सक्रिय वर्गणी' : 'ACTIVE')}
                  </Text>
                </View>

                <View style={{ backgroundColor: isDark ? '#1E293B' : '#E2E8F0', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 }}>
                  <Text style={{ fontSize: 10, fontWeight: '700', color: isDark ? '#94A3B8' : '#475569' }}>
                    {activeSubDetails?.isTest ? 'TEST MODE' : 'LIVE RAZORPAY'}
                  </Text>
                </View>
              </View>

              <View style={{ backgroundColor: isDark ? '#14382C' : '#D1FAE5', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 }}>
                <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>
                  {activeSubDetails?.category ? activeSubDetails.category.toUpperCase() : 'PREMIUM'}
                </Text>
              </View>
            </View>

            {/* Plan Title */}
            <Text style={{ fontSize: 20, fontWeight: '900', color: colors.text, marginBottom: 4 }}>
              {activeSubDetails?.planName || activePlanName}
            </Text>

            {/* Price & Validity Row */}
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginVertical: 6 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: colors.blue }}>
                {activeSubDetails?.pricePaid ? `₹${Math.round(activeSubDetails.pricePaid / 100).toLocaleString('en-IN')}` : '₹0'}
              </Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>•</Text>
              <Text style={{ fontSize: 12, color: colors.text, fontWeight: '600' }}>
                {t('subscriptionActiveUntil', 'Valid until {date}').replace('{date}', expiryDate || '1 Year')}
              </Text>
              <View style={{ backgroundColor: '#10B98115', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#059669' }}>
                  {activeSubDetails?.daysRemaining !== undefined
                    ? `${activeSubDetails.daysRemaining} ${lang === 'mr' ? 'दिवस शिल्लक' : 'days left'}`
                    : `${lang === 'mr' ? 'सक्रिय' : 'Active'}`}
                </Text>
              </View>
            </View>

            {/* Metadata Box: Payment Method & Txn ID */}
            <View style={{ backgroundColor: isDark ? '#111E18' : '#FFFFFF', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.border, marginTop: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>{lang === 'mr' ? 'पेमेंट पद्धत' : 'Payment Method'}:</Text>
                <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text }}>
                  {(activeSubDetails?.paymentMethod || 'Simulated Payment').toUpperCase()}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>{lang === 'mr' ? 'व्यवहार आयडी' : 'Transaction ID'}:</Text>
                <Text style={{ fontSize: 10, color: colors.muted, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' }}>
                  {activeSubDetails?.transactionId || activeSubDetails?.paymentId || 'N/A'}
                </Text>
              </View>
            </View>

            {/* Quick Actions Grid (5 Actions) */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              <TouchableOpacity
                style={[styles.manageBtn, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF', borderColor: colors.border }]}
                onPress={() => setDetailsModalVisible(true)}
              >
                <Ionicons name="eye-outline" size={14} color={colors.text} style={{ marginRight: 4 }} />
                <Text style={[styles.manageBtnText, { color: colors.text, fontSize: 11 }]}>
                  {lang === 'mr' ? 'तपशील' : 'View Details'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.manageBtn, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF', borderColor: colors.border }]}
                onPress={() => setReceiptModalVisible(true)}
              >
                <Ionicons name="receipt-outline" size={14} color={colors.text} style={{ marginRight: 4 }} />
                <Text style={[styles.manageBtnText, { color: colors.text, fontSize: 11 }]}>
                  {lang === 'mr' ? 'पावती' : 'View Receipt'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.manageBtn, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF', borderColor: colors.border }]}
                onPress={handleOpenPaymentHistory}
              >
                <Ionicons name="time-outline" size={14} color={colors.text} style={{ marginRight: 4 }} />
                <Text style={[styles.manageBtnText, { color: colors.text, fontSize: 11 }]}>
                  {lang === 'mr' ? 'इतिहास' : 'History'}
                </Text>
              </TouchableOpacity>

              {activeSubDetails?.status === 'cancellation_scheduled' ? (
                <TouchableOpacity
                  style={[styles.manageBtn, { backgroundColor: '#10B98120', borderColor: '#10B981' }]}
                  onPress={handleReactivateSubscription}
                >
                  <Ionicons name="play-circle-outline" size={14} color="#10B981" style={{ marginRight: 4 }} />
                  <Text style={[styles.manageBtnText, { color: '#10B981', fontSize: 11 }]}>
                    {lang === 'mr' ? 'नूतनीकरण पुन्हा सुरू करा' : 'Resume Auto-Renew'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.manageBtn, { backgroundColor: '#EF444415', borderColor: '#EF4444' }]}
                  onPress={handleCancelSubscription}
                >
                  <Ionicons name="close-circle-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                  <Text style={[styles.manageBtnText, { color: '#EF4444', fontSize: 11 }]}>
                    {lang === 'mr' ? 'नूतनीकरण थांबवा' : 'Cancel Auto-Renew'}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.manageBtn, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF', borderColor: colors.border }]}
                onPress={handleManualRefresh}
                disabled={isRefreshing}
              >
                <Ionicons name="refresh" size={14} color={colors.text} style={{ marginRight: 4 }} />
                <Text style={[styles.manageBtnText, { color: colors.text, fontSize: 11 }]}>
                  {lang === 'mr' ? 'ताजे करा' : 'Refresh'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          /* ================= NO ACTIVE PLAN / INACTIVE CARDS ================= */
          <View>
            {/* Suspended Banner */}
            {subscriptionStatus === 'suspended' ? (
              <View
                style={[
                  styles.standardCard,
                  {
                    backgroundColor: isDark ? '#3D2506' : '#FEF3C7',
                    borderColor: '#F59E0B'
                  }
                ]}
              >
                <View style={styles.activeStatusRow}>
                  <View style={styles.activeStatusLeft}>
                    <View style={[styles.activeStatusBadge, { backgroundColor: '#F59E0B' }]}>
                      <Ionicons name="pause-circle" size={13} color="#FFFFFF" />
                      <Text style={styles.activeStatusBadgeText}>
                        {lang === 'mr' ? 'प्रीमियम तात्पुरते निलंबित' : 'PREMIUM SUSPENDED'}
                      </Text>
                    </View>
                    <Text style={[styles.activePlanTitle, { color: colors.text }]}>
                      {activePlanName || (lang === 'mr' ? 'प्रीमियम खाते' : 'Premium Access')}
                    </Text>
                    <Text style={[styles.activePlanExpiry, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                      {lang === 'mr'
                        ? 'प्रशासकाद्वारे आपले प्रीमियम तात्पुरते निलंबित करण्यात आले आहे. सहाय्यासाठी संपर्क करा.'
                        : 'Your Premium access was temporarily suspended by an administrator. Please contact support.'}
                    </Text>
                  </View>
                  {onSelectTab ? (
                    <TouchableOpacity
                      style={[styles.manageBtn, { backgroundColor: '#F59E0B', borderColor: '#D97706' }]}
                      activeOpacity={0.8}
                      onPress={() => onSelectTab('Ticket Support')}
                    >
                      <Text style={[styles.manageBtnText, { color: '#FFFFFF' }]}>
                        {lang === 'mr' ? 'मदत' : 'Support'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Revoked Banner */}
            {subscriptionStatus === 'revoked' ? (
              <View
                style={[
                  styles.standardCard,
                  {
                    backgroundColor: isDark ? '#3D0F0F' : '#FEE2E2',
                    borderColor: '#EF4444'
                  }
                ]}
              >
                <View style={styles.activeStatusRow}>
                  <View style={styles.activeStatusLeft}>
                    <View style={[styles.activeStatusBadge, { backgroundColor: '#EF4444' }]}>
                      <Ionicons name="close-circle" size={13} color="#FFFFFF" />
                      <Text style={styles.activeStatusBadgeText}>
                        {lang === 'mr' ? 'प्रीमियम रद्द केले' : 'PREMIUM REVOKED'}
                      </Text>
                    </View>
                    <Text style={[styles.activePlanTitle, { color: colors.text }]}>
                      {activePlanName || (lang === 'mr' ? 'मागील वर्गणी' : 'Previous Subscription')}
                    </Text>
                    <Text style={[styles.activePlanExpiry, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
                      {lang === 'mr'
                        ? 'आपली प्रीमियम वर्गणी प्रशासकाद्वारे रद्द करण्यात आली आहे. पुन्हा प्रवेश मिळवण्यासाठी खालील प्लॅन निवडा.'
                        : 'Your subscription was revoked by an administrator. Choose any plan below to resubscribe.'}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {/* Expired Banner */}
            {subscriptionStatus === 'expired' ? (
              <View
                style={[
                  styles.standardCard,
                  {
                    backgroundColor: isDark ? '#262626' : '#F3F4F6',
                    borderColor: '#9CA3AF'
                  }
                ]}
              >
                <View style={styles.activeStatusRow}>
                  <View style={styles.activeStatusLeft}>
                    <View style={[styles.activeStatusBadge, { backgroundColor: '#6B7280' }]}>
                      <Ionicons name="time-outline" size={13} color="#FFFFFF" />
                      <Text style={styles.activeStatusBadgeText}>
                        {lang === 'mr' ? 'वर्गणी संपली' : 'SUBSCRIPTION EXPIRED'}
                      </Text>
                    </View>
                    <Text style={[styles.activePlanTitle, { color: colors.text }]}>
                      {activePlanName || (lang === 'mr' ? 'प्रीमियम पास' : 'Premium Pass')}
                    </Text>
                    <Text style={[styles.activePlanExpiry, { color: colors.muted }]}>
                      {lang === 'mr'
                        ? ('आपल्या वर्गणीची मुदत संपली आहे (' + (expiryDate || 'काही वेळापूर्वी') + '). अभ्यास अखंड ठेवण्यासाठी नूतनीकरण करा.')
                        : ('Your subscription expired on ' + (expiryDate || 'recently') + '. Renew below to keep uninterrupted study.')}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {/* No Active Plan Card */}
            {subscriptionStatus === 'none' || (!['suspended', 'revoked', 'expired'].includes(subscriptionStatus)) ? (
              <View
                style={[
                  styles.standardCard,
                  {
                    backgroundColor: isDark ? '#111A22' : '#F8FAFC',
                    borderColor: colors.border,
                    padding: 16,
                    alignItems: 'center'
                  }
                ]}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: isDark ? '#1E293B' : '#EEF2F6',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 8
                  }}
                >
                  <Ionicons name="shield-outline" size={24} color={colors.muted} />
                </View>
                <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 4 }}>
                  {lang === 'mr' ? 'कोणताही सक्रिय प्रीमियम प्लॅन नाही' : 'NO ACTIVE PREMIUM PLAN'}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center', lineHeight: 16, marginBottom: 12, paddingHorizontal: 12 }}>
                  {lang === 'mr'
                    ? 'आपण सध्या मोफत अभ्यासक खात्यावर आहात. अमर्याद इतिहास, AI अभ्यास मित्र व सराव चाचण्यांसाठी खालील प्लॅन निवडा.'
                    : 'You are currently on the Free Aspirant tier. Basic study timer & syllabus checklist are free forever. Upgrade below to unlock AI mentor, solved PYQs, and advanced analytics.'}
                </Text>
                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: colors.blue,
                    paddingHorizontal: 16,
                    paddingVertical: 9,
                    borderRadius: 12
                  }}
                  onPress={() => {
                    const target = displayPlans.find((p) => p.id === 'plan_standard') || displayPlans[0];
                    if (target) handleSelectPlanAndCheckout(target.id);
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12, marginRight: 6 }}>
                    {lang === 'mr' ? 'प्लॅन्स पहा व सुरू करा' : 'Explore Premium Plans ↓'}
                  </Text>
                  <Ionicons name="arrow-down" size={14} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        )}

        {/* ================= HERO HEADER CARD ================= */}
        <View style={[styles.standardCard, styles.heroCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
          <View
            style={[
              styles.crownCircle,
              {
                backgroundColor: isDark ? '#1E3A5F' : '#EFF6FF',
                borderColor: isDark ? '#3B82F6' : '#BFDBFE'
              }
            ]}
          >
            <Ionicons name="ribbon" size={32} color="#1D4ED8" />
          </View>

          <Text style={[styles.heroHeading, { color: colors.text }]}>
            {t('upgradeToPremium', 'Upgrade to Abhyas Premium')}
          </Text>

          <Text style={[styles.heroSubtitle, { color: colors.muted }]}>
            {t('premiumSubtitle', 'Study Smarter. Track Better. Achieve More.')}
          </Text>

          <View style={styles.heroPillRow}>
            <View style={[styles.heroStatusPill, { backgroundColor: isDark ? '#1E293B' : '#F1F5F9' }]}>
              <Ionicons name="school-outline" size={13} color={colors.teal} style={{ marginRight: 4 }} />
              <Text style={[styles.heroStatusPillText, { color: colors.text }]}>
                UPSC & MPSC Civil Services
              </Text>
            </View>
            <View style={[styles.heroStatusPill, { backgroundColor: isDark ? '#14382C' : '#ECFDF5' }]}>
              <Ionicons name="lock-open-outline" size={13} color="#10B981" style={{ marginRight: 4 }} />
              <Text style={[styles.heroStatusPillText, { color: '#047857' }]}>
                Core Tracking Free Forever
              </Text>
            </View>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* ================= PRICE LIST COLLECTION (FULL WIDTH RESPONSIVE) ========= */}
        {/* ========================================================================= */}
        <View
          style={[
            styles.refContainer,
            {
              backgroundColor: colors.cardBg,
              borderColor: colors.border
            }
          ]}
        >
          {/* Header */}
          <View style={styles.refHeaderWrap}>
            <View style={styles.refTitleRow}>
              <Text style={[styles.refTitleBold, { color: colors.text }]}>PRICE LIST </Text>
              <Text style={[styles.refTitleLight, { color: colors.text }]}>COLLECTION</Text>
            </View>
            <Text style={[styles.refSubtitle, { color: colors.muted }]}>
              {lang === 'mr'
                ? 'युपीएससी व एमपीएससी परीक्षांसाठी विशेष अभ्यासक्रम पास'
                : 'Tailored for UPSC & MPSC Civil Services Aspirants'}
            </Text>
            {!isWide && (
              <View
                style={[
                  styles.refSwipeHintPill,
                  { backgroundColor: isDark ? '#1E293B' : '#F1F5F9' }
                ]}
              >
                <Ionicons name="swap-horizontal" size={12} color={colors.teal} style={{ marginRight: 5 }} />
                <Text style={[styles.refSwipeHintText, { color: colors.teal }]}>
                  {lang === 'mr' ? 'सर्व प्लॅन्स पाहण्यासाठी डावीकडे/उजवीकडे स्वाइप करा' : 'Swipe horizontally to compare cards'}
                </Text>
              </View>
            )}
          </View>

          {/* Cards Row: Dynamic Plans from MongoDB Atlas */}
          {loadingPlans ? (
            <View style={{ paddingVertical: 48, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator size="large" color={colors.teal} />
              <Text style={{ marginTop: 12, fontSize: 13, color: colors.muted, fontWeight: '600' }}>
                {lang === 'mr' ? 'नवीनतम सबस्क्रिप्शन प्लॅन्स लोड करत आहोत...' : 'Loading subscription plans...'}
              </Text>
            </View>
          ) : plansError ? (
            <View style={{ paddingVertical: 36, paddingHorizontal: 20, alignItems: 'center' }}>
              <Ionicons name="alert-circle-outline" size={36} color="#EF4444" style={{ marginBottom: 8 }} />
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text, textAlign: 'center' }}>
                {lang === 'mr' ? 'प्लॅन्स लोड करण्यात अडचण आली' : 'Unable to Load Plans'}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 4, marginBottom: 16 }}>
                {plansError}
              </Text>
              <TouchableOpacity
                style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.blue, borderRadius: 8 }}
                onPress={handleManualRefresh}
              >
                <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>
                  {lang === 'mr' ? 'पुन्हा प्रयत्न करा' : 'Retry'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : displayPlans.length === 0 ? (
            <View style={{ paddingVertical: 36, alignItems: 'center' }}>
              <Ionicons name="information-circle-outline" size={36} color={colors.muted} style={{ marginBottom: 8 }} />
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>
                {lang === 'mr' ? 'सध्या कोणतेही सक्रिय प्लॅन्स उपलब्ध नाहीत' : 'No active subscription plans available'}
              </Text>
            </View>
          ) : (
            <>
              {Boolean(validSelectedOffer && selectedPlan?.offerApplied) && (
                <View
                  style={{
                    backgroundColor: isDark ? '#1B2D24' : '#FEF3C7',
                    borderWidth: 1,
                    borderColor: colors.gold,
                    borderRadius: 12,
                    padding: 13,
                    marginBottom: 14
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <Ionicons name="pricetag" size={15} color={isDark ? '#FBBF24' : '#B45309'} />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: isDark ? '#FBBF24' : '#B45309' }}>
                        {validSelectedOffer.offerBadge || 'OFFER APPLIED'}
                      </Text>
                    </View>
                    {Boolean(onClearSelectedOffer) && (
                      <TouchableOpacity onPress={onClearSelectedOffer} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: colors.muted }}>
                          {lang === 'mr' ? 'काढा' : 'Remove'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text, marginTop: 4 }}>
                    {validSelectedOffer.offerTitle || validSelectedOffer.title}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                    <Text style={{ fontSize: 12, color: colors.muted }}>
                      {lang === 'mr' ? 'मूळ किंमत:' : 'Original Price:'}{' '}
                      <Text style={{ textDecorationLine: 'line-through', fontWeight: '700' }}>
                        {selectedPlan.originalPriceLabel}
                      </Text>
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: colors.green }}>
                      {lang === 'mr' ? 'ऑफर किंमत:' : 'Offer Price:'} {selectedPlan.priceLabel}
                    </Text>
                    {Boolean(selectedPlan.offerDiscountLabel) && (
                      <View style={{ backgroundColor: isDark ? '#064E3B' : '#DCFCE7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ fontSize: 10, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                          {selectedPlan.offerDiscountLabel}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              )}

              {isWide ? (
                <View style={styles.refCardsRowWide}>
                  {displayPlans.map((plan) => renderPlanCard(plan, true))}
                </View>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.refCardsRowMobile}
                >
                  {displayPlans.map((plan) => renderPlanCard(plan, false))}
                </ScrollView>
              )}
            </>
          )}

          {/* Reassurance Free Guarantee Banner (Full Width) */}
          <View
            style={[
              styles.refFreeGuaranteeRow,
              {
                backgroundColor: isDark ? '#14382C' : '#ECFDF5',
                borderColor: isDark ? '#065F46' : '#A7F3D0'
              }
            ]}
          >
            <Ionicons name="shield-checkmark" size={16} color="#10B981" style={{ marginRight: 6 }} />
            <Text style={[styles.refFreeGuaranteeText, { color: isDark ? '#A7F3D0' : '#065F46' }]}>
              {lang === 'mr'
                ? 'अभ्यास टायमर आणि मूलभूत ट्रॅकिंग १००% कायमस्वरूपी मोफत राहील'
                : 'Study Timer, Stopwatch & Basic Checklist are 100% Free Forever'}
            </Text>
          </View>
        </View>

        {/* ================= PRIMARY CTA BUTTON ================= */}
        <TouchableOpacity
          style={[styles.prominentUpgradeBtn, { backgroundColor: colors.blue }]}
          activeOpacity={0.85}
          onPress={() => setCheckoutModalVisible(true)}
        >
          <View style={styles.upgradeBtnInner}>
            <View style={{ flex: 1 }}>
              <Text style={styles.upgradeBtnTitle}>
                {t('upgradeToPremiumBtn', 'Upgrade to Premium')}
              </Text>
              <Text style={styles.upgradeBtnSub}>
                {selectedPlan ? `${selectedPlan.title} • ${selectedPlan.priceLabel}${selectedPlan.durationLabel}` : ''}
              </Text>
            </View>
            <View style={styles.upgradeBtnArrow}>
              <Ionicons name="arrow-forward" size={18} color={colors.blue} />
            </View>
          </View>
        </TouchableOpacity>

        {/* Auto renewal subtext */}
        <Text style={[styles.autoRenewNotice, { color: colors.muted }]}>
          {t(
            'renewalInfo',
            'Auto-renews until cancelled. Cancel anytime in Google Play Store or account settings.'
          )}
        </Text>

        {/* ================= RESTORE PURCHASES & LEGAL LINKS ================= */}
        <View style={styles.legalLinksRow}>
          <TouchableOpacity
            style={styles.legalBtn}
            onPress={handleRestorePurchases}
          >
            <Ionicons name="refresh-outline" size={15} color={colors.teal} style={{ marginRight: 4 }} />
            <Text style={[styles.legalBtnText, { color: colors.teal }]}>
              {t('restorePurchases', 'Restore Purchases')}
            </Text>
          </TouchableOpacity>

          <Text style={[styles.legalDot, { color: colors.muted }]}>•</Text>

          <TouchableOpacity
            style={styles.legalBtn}
            onPress={() => setTermsModalVisible(true)}
          >
            <Text style={[styles.legalBtnText, { color: colors.muted }]}>
              {t('termsAndPrivacy', 'Terms & Conditions • Privacy Policy')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* ================= CARD 4: FREE VS PREMIUM COMPARISON MATRIX ================= */}
        <View style={[styles.standardCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
          <Text style={[styles.cardSectionTitle, { color: colors.text }]}>
            {lang === 'mr' ? 'मोफत वि. प्रीमियम वैशिष्ट्ये तुलना' : 'Free vs Premium Comparison'}
          </Text>
          <Text style={[styles.cardSectionSub, { color: colors.muted }]}>
            {lang === 'mr' ? 'अभ्यास ट्रॅकर मधील संपूर्ण पारदर्शकता' : 'Full transparency on all features & limits'}
          </Text>

          <View style={[styles.tableHeaderRow, { backgroundColor: isDark ? '#1E3A5F' : '#EFF6FF', borderColor: colors.border }]}>
            <Text style={[styles.tableColFeature, { color: colors.text, fontWeight: '700' }]}>
              {lang === 'mr' ? 'वैशिष्ट्य' : 'Feature'}
            </Text>
            <Text style={[styles.tableColFree, { color: colors.muted, fontWeight: '600' }]}>
              {lang === 'mr' ? 'मोफत' : 'Free'}
            </Text>
            <Text style={[styles.tableColPremium, { color: colors.blue, fontWeight: '800' }]}>
              {lang === 'mr' ? 'प्रीमियम' : 'Premium'}
            </Text>
          </View>

          {[
            {
              feat: lang === 'mr' ? 'अभ्यास इतिहास' : 'Study History',
              free: lang === 'mr' ? '७ दिवस' : '7 Days',
              premium: lang === 'mr' ? 'अमर्याद' : 'Unlimited',
              highlight: true
            },
            {
              feat: lang === 'mr' ? 'अभ्यास अहवाल' : 'Performance Reports',
              free: lang === 'mr' ? 'दैनंदिन' : 'Daily only',
              premium: lang === 'mr' ? 'साप्ताहिक, मासिक व वार्षिक' : 'Weekly, Monthly & Annual'
            },
            {
              feat: lang === 'mr' ? 'AI अभ्यास मित्र' : 'AI Abhyas Mitra',
              free: lang === 'mr' ? '५ शंका / दिवस' : '5 queries / day',
              premium: lang === 'mr' ? 'अमर्याद २४/७' : 'Unlimited 24/7',
              highlight: true
            },
            {
              feat: lang === 'mr' ? 'अभ्यास नियोजन' : 'Study Planner',
              free: lang === 'mr' ? 'मूलभूत' : 'Basic',
              premium: lang === 'mr' ? 'स्मार्ट रुटीन व वेळापत्रक' : 'Smart routines & workload'
            },
            {
              feat: lang === 'mr' ? 'क्लाउड बॅकअप व सिंक' : 'Cloud Sync & Backup',
              free: lang === 'mr' ? 'स्थानिक' : 'Local device',
              premium: lang === 'mr' ? 'क्लाउड बॅकअप' : 'Cloud multi-device',
              highlight: true
            },
            {
              feat: lang === 'mr' ? 'मुख्य उत्तर तपासणी' : 'Mains Answer Grading',
              free: '❌',
              premium: lang === 'mr' ? 'AI गुणदान व मार्गदर्शन' : 'AI Rubric & Scoring'
            },
            {
              feat: lang === 'mr' ? 'PYQ प्रश्नसंच' : 'Solved PYQ Database',
              free: lang === 'mr' ? 'मागील ३ वर्षे' : '3 Years',
              premium: lang === 'mr' ? '२५+ वर्षे स्पष्टीकरणासह' : '25+ Years solved'
            },
            {
              feat: lang === 'mr' ? 'प्राधान्य मदत' : 'Support Priority',
              free: lang === 'mr' ? 'मानक' : 'Standard',
              premium: lang === 'mr' ? 'व्हीआयपी प्राधान्य' : 'VIP Priority'
            }
          ].map((row, idx) => (
            <View
              key={idx}
              style={[
                styles.tableDataRow,
                {
                  borderColor: colors.border,
                  backgroundColor: row.highlight
                    ? isDark ? '#14253D' : '#F0F9FF'
                    : 'transparent'
                }
              ]}
            >
              <Text style={[styles.tableColFeature, { color: colors.text, fontSize: 12 }]}>
                {row.feat}
              </Text>
              <Text style={[styles.tableColFree, { color: colors.muted, fontSize: 11 }]}>
                {row.free}
              </Text>
              <View style={styles.tableColPremium}>
                <Ionicons name="checkmark-circle" size={14} color="#10B981" style={{ marginRight: 4 }} />
                <Text style={{ color: colors.blue, fontSize: 11, fontWeight: '700', flex: 1 }}>
                  {row.premium}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {/* ================= CARD 5: STUDENT SUCCESS STORIES ================= */}
        <View style={[styles.standardCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
          <Text style={[styles.cardSectionTitle, { color: colors.text }]}>
            {lang === 'mr' ? 'यशस्वी विद्यार्थ्यांचे अनुभव' : 'Ranker Reviews & Experiences'}
          </Text>
          <Text style={[styles.cardSectionSub, { color: colors.muted, marginBottom: 12 }]}>
            {lang === 'mr' ? 'अभ्यास ट्रॅकर वापरून परीक्षा उत्तीर्ण झालेले अधिकारी' : 'Aspirants who cleared civil services exams with Abhyas Tracker'}
          </Text>

          {[
            {
              name: lang === 'mr' ? 'संदीप गायकवाड' : 'Sandeep Gaikwad',
              badge: lang === 'mr' ? 'MPSC राज्यसेवा २०२३ (रँक २८)' : 'MPSC Rajyaseva 2023 (Rank 28)',
              quote: lang === 'mr'
                ? '“प्रीमियम मधील प्रगत विश्लेषण आणि अभ्यास नियोजन मुळे माझा दैनंदिन अभ्यास शिस्तबद्ध झाला.”'
                : '“The advanced analytics and weekly performance reports gave me the discipline needed to crack Rajyaseva.”'
            },
            {
              name: lang === 'mr' ? 'प्रिया देशमुख' : 'Priya Deshmukh',
              badge: lang === 'mr' ? 'UPSC नागरी सेवा (AIR २१४)' : 'UPSC Civil Services (AIR 214)',
              quote: lang === 'mr'
                ? '“AI अभ्यास मित्राने रात्री उशिरा येणाऱ्या राज्यघटनेच्या सर्व शंका त्वरित सोडवल्या. अत्यंत उपयुक्त!”'
                : '“Abhyas Mitra mentor resolved my late night Polity doubts with precise constitutional articles instantly.”'
            }
          ].map((item, idx) => (
            <View
              key={idx}
              style={[
                styles.testimonialItemBox,
                { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border }
              ]}
            >
              <View style={styles.testimonialTopRow}>
                <View style={[styles.avatarCircleSmall, { backgroundColor: colors.goldBg }]}>
                  <Text style={[styles.avatarInitialSmall, { color: colors.gold }]}>
                    {item.name.charAt(0)}
                  </Text>
                </View>
                <View style={{ flex: 1, marginLeft: 9 }}>
                  <Text style={[styles.testimonialAuthorName, { color: colors.text }]}>
                    {item.name}
                  </Text>
                  <Text style={[styles.testimonialAuthorExam, { color: colors.blue }]}>
                    {item.badge}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row' }}>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Ionicons key={s} name="star" size={12} color="#F59E0B" />
                  ))}
                </View>
              </View>
              <Text style={[styles.testimonialQuoteText, { color: colors.muted }]}>
                {item.quote}
              </Text>
            </View>
          ))}
        </View>

        {/* ================= CARD 6: FREQUENTLY ASKED QUESTIONS ================= */}
        <View style={[styles.standardCard, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
          <Text style={[styles.cardSectionTitle, { color: colors.text, marginBottom: 12 }]}>
            {lang === 'mr' ? 'नेहमी विचारले जाणारे प्रश्न (FAQ)' : 'Frequently Asked Questions'}
          </Text>

          {faqs.map((faq, idx) => {
            const isExpanded = expandedFaq === idx;
            return (
              <TouchableOpacity
                key={idx}
                activeOpacity={0.7}
                onPress={() => setExpandedFaq(isExpanded ? null : idx)}
                style={[
                  styles.faqItemCard,
                  { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border }
                ]}
              >
                <View style={styles.faqHeaderRow}>
                  <Text style={[styles.faqQuestionText, { color: colors.text }]}>
                    {faq.q}
                  </Text>
                  <Ionicons
                    name={isExpanded ? 'chevron-up' : 'chevron-down'}
                    size={17}
                    color={colors.muted}
                  />
                </View>
                {isExpanded && (
                  <Text style={[styles.faqAnswerText, { color: colors.muted }]}>
                    {faq.a}
                  </Text>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {/* ================= COMPLETE INTERACTIVE CHECKOUT MODAL ================= */}
      <Modal
        visible={checkoutModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCheckoutModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.checkoutModalSheet,
              { backgroundColor: colors.cardBg, borderColor: colors.border, maxHeight: '92%' }
            ]}
          >
            {/* Modal Header */}
            <View style={styles.modalHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalSheetTitle, { color: colors.text }]}>
                  {lang === 'mr' ? 'सुरक्षित पेमेंट चेकआउट' : 'Secure Payment Checkout'}
                </Text>
                <Text style={[styles.modalSheetSub, { color: colors.muted }]}>
                  {selectedPlan?.title || ''} • {selectedPlan?.priceLabel || ''}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCheckoutModalVisible(false)}
                style={styles.modalCloseButton}
              >
                <Ionicons name="close" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 520 }}>
              {/* Prominent Test Mode Banner */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: isDark ? '#1E293B' : '#FEF3C7',
                  borderWidth: 1,
                  borderColor: '#F59E0B',
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  marginBottom: 12
                }}
              >
                <Ionicons name="flask" size={16} color="#D97706" style={{ marginRight: 6 }} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#B45309' }}>
                    {lang === 'mr' ? 'चाचणी मोड – सिम्युलेटेड पेमेंट गेटवे' : 'TEST MODE – SIMULATED PAYMENT GATEWAY'}
                  </Text>
                  <Text style={{ fontSize: 10, color: isDark ? '#CBD5E1' : '#78350F' }}>
                    {lang === 'mr' ? 'कोणत्याही प्रत्यक्ष बँक खात्यातून पैसे कपात होणार नाहीत.' : 'Simulated environment. No real funds will be deducted.'}
                  </Text>
                </View>
              </View>

              {/* Order Summary Card */}
              <View style={[styles.orderSummaryCard, { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border, marginBottom: 12 }]}>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>
                    {t('selectedPlan', 'Selected Plan')}
                  </Text>
                  <Text style={[styles.summaryValue, { color: colors.text, fontWeight: '800' }]}>
                    {selectedPlan?.title || ''}
                  </Text>
                </View>

                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>
                    {t('billingCycle', 'Billing Cycle')}
                  </Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>
                    {selectedPlan?.periodDesc || ''}
                  </Text>
                </View>

                {Boolean(selectedPlan?.offerApplied) && (
                  <>
                    <View style={styles.summaryRow}>
                      <Text style={[styles.summaryLabel, { color: colors.muted }]}>
                        {lang === 'mr' ? 'लागू ऑफर' : 'Offer Applied'}
                      </Text>
                      <Text style={[styles.summaryValue, { color: colors.green, fontWeight: '700' }]}>
                        {selectedPlan.offerApplied.offerTitle || selectedPlan.offerApplied.title}
                      </Text>
                    </View>
                    {Boolean(selectedPlan.originalPriceLabel) && (
                      <View style={styles.summaryRow}>
                        <Text style={[styles.summaryLabel, { color: colors.muted }]}>
                          {lang === 'mr' ? 'मूळ किंमत' : 'Original Price'}
                        </Text>
                        <Text style={[styles.summaryValue, { color: colors.muted, textDecorationLine: 'line-through' }]}>
                          {selectedPlan.originalPriceLabel}
                        </Text>
                      </View>
                    )}
                  </>
                )}

                <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />

                <View style={styles.summaryRowTotal}>
                  <Text style={[styles.summaryTotalLabel, { color: colors.text }]}>
                    {t('totalAmountDue', 'Total Amount Due')}
                  </Text>
                  <Text style={[styles.summaryTotalVal, { color: colors.blue }]}>
                    {selectedPlan?.priceLabel || '₹0'}
                  </Text>
                </View>
              </View>

              {/* Payment Method Selector Tabs */}
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 6 }}>
                {lang === 'mr' ? 'पेमेंट पद्धत निवडा' : 'Select Payment Method'}:
              </Text>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                {[
                  { id: 'qr', label: 'UPI QR', icon: 'qr-code' },
                  { id: 'upi_id', label: 'UPI ID', icon: 'at' },
                  { id: 'card', label: 'Card', icon: 'card-outline' },
                  { id: 'netbanking', label: 'Net Banking', icon: 'business-outline' },
                  { id: 'wallet', label: 'Wallets', icon: 'wallet-outline' }
                ].map((tab) => (
                  <TouchableOpacity
                    key={tab.id}
                    onPress={() => setCheckoutTab(tab.id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 10,
                      borderWidth: 1.5,
                      borderColor: checkoutTab === tab.id ? colors.blue : colors.border,
                      backgroundColor: checkoutTab === tab.id ? (isDark ? '#1E3A5F' : '#EFF6FF') : (isDark ? '#111A22' : '#FFFFFF'),
                      marginRight: 8
                    }}
                  >
                    <Ionicons
                      name={tab.icon}
                      size={14}
                      color={checkoutTab === tab.id ? colors.blue : colors.muted}
                      style={{ marginRight: 5 }}
                    />
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: checkoutTab === tab.id ? colors.blue : colors.text
                      }}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Tab 1: UPI QR Simulation */}
              {checkoutTab === 'qr' && (
                <View
                  style={{
                    alignItems: 'center',
                    padding: 14,
                    backgroundColor: isDark ? '#111A22' : '#FFFFFF',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    marginBottom: 12
                  }}
                >
                  <Svg width={150} height={150} viewBox="0 0 160 160">
                    <Rect width="160" height="160" fill="#FFFFFF" rx="8" />
                    {/* Top-Left Finder */}
                    <Rect x="12" y="12" width="38" height="38" fill="#0F172A" rx="4" />
                    <Rect x="18" y="18" width="26" height="26" fill="#FFFFFF" rx="2" />
                    <Rect x="24" y="24" width="14" height="14" fill="#0F172A" rx="2" />
                    {/* Top-Right Finder */}
                    <Rect x="110" y="12" width="38" height="38" fill="#0F172A" rx="4" />
                    <Rect x="116" y="18" width="26" height="26" fill="#FFFFFF" rx="2" />
                    <Rect x="122" y="24" width="14" height="14" fill="#0F172A" rx="2" />
                    {/* Bottom-Left Finder */}
                    <Rect x="12" y="110" width="38" height="38" fill="#0F172A" rx="4" />
                    <Rect x="18" y="116" width="26" height="26" fill="#FFFFFF" rx="2" />
                    <Rect x="24" y="122" width="14" height="14" fill="#0F172A" rx="2" />
                    {/* Pixels Matrix */}
                    <Rect x="60" y="14" width="8" height="8" fill="#0F172A" />
                    <Rect x="76" y="14" width="16" height="8" fill="#0F172A" />
                    <Rect x="68" y="30" width="8" height="16" fill="#0F172A" />
                    <Rect x="86" y="30" width="8" height="8" fill="#0F172A" />
                    <Rect x="60" y="54" width="40" height="8" fill="#0F172A" />
                    <Rect x="14" y="60" width="40" height="8" fill="#0F172A" />
                    <Rect x="108" y="60" width="40" height="8" fill="#0F172A" />
                    <Rect x="60" y="70" width="12" height="20" fill="#0F172A" />
                    <Rect x="86" y="70" width="12" height="20" fill="#0F172A" />
                    <Rect x="60" y="98" width="40" height="8" fill="#0F172A" />
                    <Rect x="110" y="110" width="14" height="14" fill="#0F172A" />
                    <Rect x="132" y="110" width="14" height="14" fill="#0F172A" />
                    <Rect x="110" y="132" width="38" height="8" fill="#0F172A" />
                    <Rect x="60" y="120" width="14" height="20" fill="#0F172A" />
                    <Rect x="84" y="120" width="14" height="20" fill="#0F172A" />
                  </Svg>

                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
                    <Ionicons name="time-outline" size={15} color="#EF4444" style={{ marginRight: 4 }} />
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#EF4444' }}>
                      {lang === 'mr' ? 'QR कोड वैधता' : 'QR Expires in'}: {Math.floor(qrCountdown / 60)}:{(qrCountdown % 60).toString().padStart(2, '0')}
                    </Text>
                  </View>

                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>
                    UPI ID: abhyas.tracker@icici
                  </Text>
                  <Text style={{ fontSize: 10, color: colors.muted, marginTop: 2, textAlign: 'center' }}>
                    {lang === 'mr' ? 'कोणत्याही UPI ॲपवरून (GPay, PhonePe, Paytm) स्कॅन करा' : 'Scan with GPay, PhonePe, Paytm or BHIM UPI'}
                  </Text>
                </View>
              )}

              {/* Tab 2: UPI ID Simulation */}
              {checkoutTab === 'upi_id' && (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: isDark ? '#111A22' : '#FFFFFF',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    marginBottom: 12
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 6 }}>
                    {lang === 'mr' ? 'आपला UPI ID प्रविष्ट करा' : 'Enter UPI ID / VPA'}:
                  </Text>
                  <TextInput
                    value={upiIdInput}
                    onChangeText={setUpiIdInput}
                    placeholder="e.g. aspirant@okhdfcbank"
                    placeholderTextColor={colors.muted}
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      fontSize: 13,
                      color: colors.text,
                      backgroundColor: isDark ? '#1E293B' : '#F8FAFC',
                      marginBottom: 8
                    }}
                  />
                  {/* Quick Chips */}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {['@okhdfcbank', '@okaxis', '@paytm', '@ybl'].map((chip) => (
                      <TouchableOpacity
                        key={chip}
                        onPress={() => setUpiIdInput((prev) => (prev.split('@')[0] || 'aspirant') + chip)}
                        style={{
                          backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: colors.border
                        }}
                      >
                        <Text style={{ fontSize: 10, color: colors.blue, fontWeight: '700' }}>{chip}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Tab 3: Card Form Simulation */}
              {checkoutTab === 'card' && (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: isDark ? '#111A22' : '#FFFFFF',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    marginBottom: 12
                  }}
                >
                  {/* Card Number & Brand Badge */}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text }}>
                      {lang === 'mr' ? 'कार्ड क्रमांक' : 'Card Number'}:
                    </Text>
                    <View style={{ backgroundColor: '#2563EB', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                      <Text style={{ fontSize: 9, fontWeight: '900', color: '#FFFFFF' }}>{cardBrand}</Text>
                    </View>
                  </View>
                  <TextInput
                    value={cardNumber}
                    onChangeText={handleCardNumberChange}
                    keyboardType="numeric"
                    maxLength={19}
                    placeholder="4532 8820 1902 4431"
                    placeholderTextColor={colors.muted}
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      fontSize: 13,
                      color: colors.text,
                      backgroundColor: isDark ? '#1E293B' : '#F8FAFC',
                      marginBottom: 8
                    }}
                  />

                  {/* Cardholder Name */}
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 4 }}>
                    {lang === 'mr' ? 'कार्डधारकाचे नाव' : 'Cardholder Name'}:
                  </Text>
                  <TextInput
                    value={cardHolder}
                    onChangeText={setCardHolder}
                    placeholder="Full Name"
                    placeholderTextColor={colors.muted}
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      fontSize: 13,
                      color: colors.text,
                      backgroundColor: isDark ? '#1E293B' : '#F8FAFC',
                      marginBottom: 8
                    }}
                  />

                  {/* Expiry & CVV Row */}
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 4 }}>
                        {lang === 'mr' ? 'कालबाह्यता (MM/YY)' : 'Expiry (MM/YY)'}:
                      </Text>
                      <TextInput
                        value={cardExpiry}
                        onChangeText={handleExpiryChange}
                        keyboardType="numeric"
                        maxLength={5}
                        placeholder="12/28"
                        placeholderTextColor={colors.muted}
                        style={{
                          borderWidth: 1,
                          borderColor: colors.border,
                          borderRadius: 10,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          fontSize: 13,
                          color: colors.text,
                          backgroundColor: isDark ? '#1E293B' : '#F8FAFC'
                        }}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 4 }}>
                        CVV:
                      </Text>
                      <TextInput
                        value={cardCvv}
                        onChangeText={(t) => setCardCvv(t.replace(/[^0-9]/g, '').slice(0, 3))}
                        keyboardType="numeric"
                        maxLength={3}
                        secureTextEntry
                        placeholder="•••"
                        placeholderTextColor={colors.muted}
                        style={{
                          borderWidth: 1,
                          borderColor: colors.border,
                          borderRadius: 10,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          fontSize: 13,
                          color: colors.text,
                          backgroundColor: isDark ? '#1E293B' : '#F8FAFC'
                        }}
                      />
                    </View>
                  </View>

                  <Text style={{ fontSize: 9.5, color: colors.muted, marginTop: 6, fontStyle: 'italic' }}>
                    🔒 {lang === 'mr' ? 'चाचणी सिम्युलेशन: CVV व कार्ड तपशील कधीही साठवले जात नाहीत.' : 'Test Simulation: Full card numbers and CVV are never stored or transmitted.'}
                  </Text>
                </View>
              )}

              {/* Tab 4: Net Banking Simulation */}
              {checkoutTab === 'netbanking' && (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: isDark ? '#111A22' : '#FFFFFF',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    marginBottom: 12
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 8 }}>
                    {lang === 'mr' ? 'बँक निवडा' : 'Select Bank'}:
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {NET_BANKING_BANKS.map((b) => (
                      <TouchableOpacity
                        key={b.id}
                        onPress={() => setSelectedBank(b.id)}
                        style={{
                          width: '48%',
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 8,
                          paddingHorizontal: 10,
                          borderRadius: 10,
                          borderWidth: 1.5,
                          borderColor: selectedBank === b.id ? colors.blue : colors.border,
                          backgroundColor: selectedBank === b.id ? (isDark ? '#1E3A5F' : '#EFF6FF') : (isDark ? '#1E293B' : '#F8FAFC')
                        }}
                      >
                        <Ionicons
                          name={selectedBank === b.id ? 'checkmark-circle' : 'business-outline'}
                          size={15}
                          color={selectedBank === b.id ? colors.blue : colors.muted}
                          style={{ marginRight: 6 }}
                        />
                        <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, flex: 1 }} numberOfLines={1}>
                          {b.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Tab 5: Wallets Simulation */}
              {checkoutTab === 'wallet' && (
                <View
                  style={{
                    padding: 12,
                    backgroundColor: isDark ? '#111A22' : '#FFFFFF',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    marginBottom: 12
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text, marginBottom: 8 }}>
                    {lang === 'mr' ? 'वॉलेट निवडा' : 'Select Wallet'}:
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {WALLET_PROVIDERS.map((w) => (
                      <TouchableOpacity
                        key={w.id}
                        onPress={() => setSelectedWallet(w.id)}
                        style={{
                          width: '48%',
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 10,
                          paddingHorizontal: 10,
                          borderRadius: 10,
                          borderWidth: 1.5,
                          borderColor: selectedWallet === w.id ? colors.blue : colors.border,
                          backgroundColor: selectedWallet === w.id ? (isDark ? '#1E3A5F' : '#EFF6FF') : (isDark ? '#1E293B' : '#F8FAFC')
                        }}
                      >
                        <Ionicons
                          name={selectedWallet === w.id ? 'checkmark-circle' : 'wallet-outline'}
                          size={16}
                          color={selectedWallet === w.id ? colors.blue : colors.muted}
                          style={{ marginRight: 6 }}
                        />
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.text }}>
                          {w.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Selectable Test Outcome Selector (5 Outcomes) */}
              <View
                style={{
                  marginVertical: 8,
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                  borderWidth: 1,
                  borderColor: colors.border
                }}
              >
                <Text style={{ fontSize: 10.5, fontWeight: 'bold', color: colors.muted, marginBottom: 6 }}>
                  {lang === 'mr' ? 'पेमेंट चाचणी निकाल (Select Outcome for Test):' : 'Payment Test Outcome (Select Simulation Result):'}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {[
                    { id: 'success', label: '✓ Success', color: '#10B981' },
                    { id: 'failed', label: '✗ Decline', color: '#EF4444' },
                    { id: 'cancelled', label: '⊘ Cancel', color: '#F59E0B' },
                    { id: 'expired', label: '⏱ Timeout', color: '#6B7280' },
                    { id: 'pending', label: '⏳ Pending', color: '#EAB308' }
                  ].map((mode) => (
                    <TouchableOpacity
                      key={mode.id}
                      onPress={() => setSimulationMode(mode.id)}
                      style={{
                        paddingVertical: 5,
                        paddingHorizontal: 8,
                        borderRadius: 8,
                        alignItems: 'center',
                        backgroundColor: simulationMode === mode.id ? mode.color : 'transparent',
                        borderWidth: 1,
                        borderColor: simulationMode === mode.id ? mode.color : colors.border
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: 'bold',
                          color: simulationMode === mode.id ? '#FFFFFF' : colors.text
                        }}
                      >
                        {mode.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Confirm & Pay Button */}
              <TouchableOpacity
                style={[
                  styles.confirmPaymentBtn,
                  { backgroundColor: paymentProcessing ? '#94A3B8' : colors.blue, marginTop: 4 }
                ]}
                disabled={paymentProcessing}
                activeOpacity={0.85}
                onPress={handleConfirmPayment}
              >
                {paymentProcessing ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={styles.confirmPaymentInner}>
                    <Ionicons name="lock-closed" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.confirmPaymentBtnText}>
                      {t('payNow', 'Pay {amount}').replace('{amount}', selectedPlan?.priceLabel || '₹0')}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>

              <Text style={[styles.modalSecureNotice, { color: colors.muted, marginTop: 8 }]}>
                {t('secureCheckoutNotice', '256-Bit SSL Encrypted • Cancel Anytime in App')}
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ================= ACTIVE PLAN DETAILS MODAL ================= */}
      <Modal
        visible={detailsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDetailsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.checkoutModalSheet, { backgroundColor: colors.cardBg, borderColor: colors.border, maxHeight: '85%' }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalSheetTitle, { color: colors.text }]}>
                  {lang === 'mr' ? 'सक्रिय प्लॅन तपशील' : 'Active Plan Details'}
                </Text>
                <Text style={[styles.modalSheetSub, { color: colors.muted }]}>
                  {activeSubDetails?.planName || activePlanName}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setDetailsModalVisible(false)} style={styles.modalCloseButton}>
                <Ionicons name="close" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ marginVertical: 8 }}>
              <View style={[styles.orderSummaryCard, { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border, marginBottom: 12 }]}>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'वर्गणी श्रेणी' : 'Category'}</Text>
                  <Text style={[styles.summaryValue, { color: colors.text, fontWeight: '700' }]}>
                    {activeSubDetails?.category ? activeSubDetails.category.toUpperCase() : 'PREMIUM'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'स्थिती' : 'Status'}</Text>
                  <Text style={{ fontWeight: '800', color: activeSubDetails?.status === 'active' ? '#10B981' : '#F59E0B' }}>
                    {(activeSubDetails?.status || 'active').toUpperCase()}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'वैधता दिनांक' : 'Valid Until'}</Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>{expiryDate || '1 Year'}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'दिवस शिल्लक' : 'Days Remaining'}</Text>
                  <Text style={[styles.summaryValue, { color: colors.blue, fontWeight: '700' }]}>
                    {activeSubDetails?.daysRemaining !== undefined ? `${activeSubDetails.daysRemaining} days` : 'Active'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'पेमेंट पद्धत' : 'Payment Method'}</Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>
                    {(activeSubDetails?.paymentMethod || 'Simulated Payment').toUpperCase()}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>{lang === 'mr' ? 'व्यवहार आयडी' : 'Txn Reference'}</Text>
                  <Text style={{ fontSize: 10, color: colors.muted, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' }}>
                    {activeSubDetails?.transactionId || activeSubDetails?.paymentId || 'N/A'}
                  </Text>
                </View>
              </View>

              <Text style={{ fontSize: 13, fontWeight: '800', color: colors.text, marginBottom: 8 }}>
                {lang === 'mr' ? 'समाविष्ट प्रीमियम वैशिष्ट्ये' : 'Included Premium Features'}:
              </Text>
              {(activeSubDetails?.features || [
                'Study timer & Pomodoro stopwatch',
                'UPSC & MPSC syllabus checklist',
                'AI Abhyas Mitra mentor',
                'Daily study goals & planner',
                'Cloud backup & multi-device sync'
              ]).map((feat, idx) => (
                <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                  <Ionicons name="checkmark-circle" size={15} color="#10B981" style={{ marginRight: 6 }} />
                  <Text style={{ fontSize: 12, color: colors.text, flex: 1 }}>{feat}</Text>
                </View>
              ))}
            </ScrollView>

            <TouchableOpacity
              style={[styles.confirmPaymentBtn, { backgroundColor: colors.blue, marginTop: 8 }]}
              onPress={() => setDetailsModalVisible(false)}
            >
              <Text style={styles.confirmPaymentBtnText}>{lang === 'mr' ? 'समजले' : 'Done'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= PAYMENT RECEIPT MODAL ================= */}
      <Modal
        visible={receiptModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReceiptModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.checkoutModalSheet, { backgroundColor: colors.cardBg, borderColor: colors.border, maxHeight: '85%' }]}>
            {/* Receipt Header */}
            <View style={{ alignItems: 'center', paddingBottom: 10, borderBottomWidth: 1, borderColor: colors.border }}>
              <Ionicons name="checkmark-circle" size={40} color="#10B981" style={{ marginBottom: 4 }} />
              <Text style={{ fontSize: 16, fontWeight: '900', color: colors.text }}>
                ABHYAS STUDY HOURS TRACKER
              </Text>
              <Text style={{ fontSize: 11, color: colors.muted }}>
                OFFICIAL PAYMENT RECEIPT
              </Text>
            </View>

            <ScrollView style={{ marginVertical: 10 }}>
              <View style={[styles.orderSummaryCard, { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border }]}>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Receipt Ref:</Text>
                  <Text style={{ fontSize: 10.5, fontWeight: 'bold', color: colors.text, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' }}>
                    {activeSubDetails?.transactionId || activeSubDetails?.paymentId || 'REC-10029'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Billed To:</Text>
                  <Text style={[styles.summaryValue, { color: colors.text, fontWeight: '700' }]}>
                    {user?.name || 'Aspirant'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Email:</Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>
                    {user?.email || 'aspirant@abhyas.app'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Subscribed Plan:</Text>
                  <Text style={[styles.summaryValue, { color: colors.text, fontWeight: '700' }]}>
                    {activeSubDetails?.planName || activePlanName}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Valid Until:</Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>
                    {expiryDate || '1 Year'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.muted }]}>Payment Mode:</Text>
                  <Text style={[styles.summaryValue, { color: colors.text }]}>
                    {(activeSubDetails?.paymentMethod || 'Simulated Payment').toUpperCase()}
                  </Text>
                </View>

                <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />

                <View style={styles.summaryRowTotal}>
                  <Text style={[styles.summaryTotalLabel, { color: colors.text }]}>Amount Paid:</Text>
                  <Text style={[styles.summaryTotalVal, { color: '#10B981' }]}>
                    {activeSubDetails?.pricePaid ? `₹${Math.round(activeSubDetails.pricePaid / 100).toLocaleString('en-IN')}` : '₹0'}
                  </Text>
                </View>
              </View>

              <View
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: '#10B98115',
                  borderWidth: 1,
                  borderColor: '#10B98140',
                  marginTop: 6
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: '800', color: '#047857', textAlign: 'center' }}>
                  STATUS: PAID & VERIFIED
                </Text>
                <Text style={{ fontSize: 10, color: colors.muted, textAlign: 'center', marginTop: 2 }}>
                  GST Compliant Educational Services • 256-Bit Verified Transaction
                </Text>
              </View>
            </ScrollView>

            <TouchableOpacity
              style={[styles.confirmPaymentBtn, { backgroundColor: colors.blue }]}
              onPress={() => setReceiptModalVisible(false)}
            >
              <Text style={styles.confirmPaymentBtnText}>{lang === 'mr' ? 'पावती बंद करा' : 'Close Receipt'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= ACTIVATION CELEBRATION MODAL ================= */}
      <Modal
        visible={successModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSuccessModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.successCard, { backgroundColor: colors.cardBg, borderColor: colors.green }]}>
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark-circle" size={68} color="#10B981" />
            </View>

            <Text style={[styles.successTitle, { color: colors.text }]}>
              {t('premiumActivatedTitle', 'Premium Officer Activated!')}
            </Text>

            <Text style={[styles.successDesc, { color: colors.muted }]}>
              {t(
                'premiumActivatedDesc',
                'Congratulations! Your account has been upgraded to Premium Officer All-Access. Full civil services study tools are now unlocked.'
              )}
            </Text>

            <View style={[styles.successInfoBox, { backgroundColor: isDark ? '#14382C' : '#ECFDF5' }]}>
              <Text style={[styles.successPlanName, { color: '#047857' }]}>
                {selectedPlan?.title || activePlanName}
              </Text>
              <Text style={[styles.successValidText, { color: '#059669' }]}>
                {t('subscriptionActiveUntil', 'Active until {date}').replace(
                  '{date}',
                  expiryDate || '1 Year'
                )}
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.startStudyingBtn, { backgroundColor: colors.blue }]}
              onPress={() => {
                setSuccessModalVisible(false);
                if (onSelectTab) onSelectTab('Dashboard');
              }}
            >
              <Text style={styles.startStudyingBtnText}>
                {t('startStudyingBtn', 'Start Studying with Premium')}
              </Text>
              <Ionicons name="arrow-forward" size={16} color="#FFFFFF" style={{ marginLeft: 6 }} />
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= MANAGE SUBSCRIPTION MODAL ================= */}
      <Modal
        visible={manageModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setManageModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.manageModalSheet, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalSheetTitle, { color: colors.text }]}>
                  {t('manageSubscription', 'Manage Subscription')}
                </Text>
                <Text style={[styles.modalSheetSub, { color: colors.muted }]}>
                  {lang === 'mr' ? 'आपले सक्रिय सबस्क्रिप्शन तपशील व पर्याय' : 'Your current active subscription details'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setManageModalVisible(false)}
                style={styles.modalCloseButton}
              >
                <Ionicons name="close" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>

            <View style={[styles.manageInfoBox, { backgroundColor: isDark ? '#111A22' : '#F8FAFC', borderColor: colors.border }]}>
              <View style={styles.manageInfoRow}>
                <Text style={[styles.manageInfoLabel, { color: colors.muted }]}>
                  {t('activePlanLabel', 'Current Active Plan')}
                </Text>
                <Text style={[styles.manageInfoVal, { color: colors.text }]}>
                  {activePlanName}
                </Text>
              </View>
              <View style={styles.manageInfoRow}>
                <Text style={[styles.manageInfoLabel, { color: colors.muted }]}>
                  {lang === 'mr' ? 'स्थिती' : 'Status'}
                </Text>
                <View style={[styles.activePillSmall, { backgroundColor: '#10B981' }]}>
                  <Text style={styles.activePillSmallText}>ACTIVE</Text>
                </View>
              </View>
              <View style={styles.manageInfoRow}>
                <Text style={[styles.manageInfoLabel, { color: colors.muted }]}>
                  {lang === 'mr' ? 'वैधता दिनांक' : 'Valid Until'}
                </Text>
                <Text style={[styles.manageInfoVal, { color: colors.text }]}>
                  {expiryDate || '1 Year'}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.manageActionBtn, { borderColor: colors.blue }]}
              onPress={() => {
                setManageModalVisible(false);
                setCheckoutModalVisible(true);
              }}
            >
              <Ionicons name="swap-horizontal" size={18} color={colors.blue} style={{ marginRight: 8 }} />
              <Text style={[styles.manageActionBtnText, { color: colors.blue }]}>
                {t('changePlan', 'Change Plan')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.manageActionBtn, { borderColor: colors.blue }]}
              onPress={handleOpenPaymentHistory}
            >
              <Ionicons name="receipt-outline" size={18} color={colors.blue} style={{ marginRight: 8 }} />
              <Text style={[styles.manageActionBtnText, { color: colors.blue }]}>
                {lang === 'mr' ? 'पेमेंट व्यवहार इतिहास' : 'Payment History'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.manageActionBtn, { borderColor: colors.teal }]}
              onPress={handleRestorePurchases}
            >
              <Ionicons name="refresh" size={18} color={colors.teal} style={{ marginRight: 8 }} />
              <Text style={[styles.manageActionBtnText, { color: colors.teal }]}>
                {t('restorePurchases', 'Restore Purchases')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.manageActionBtn, { borderColor: '#EF4444' }]}
              onPress={handleCancelSubscription}
            >
              <Ionicons name="close-circle-outline" size={18} color="#EF4444" style={{ marginRight: 8 }} />
              <Text style={[styles.manageActionBtnText, { color: '#EF4444' }]}>
                {t('cancelSubscription', 'Cancel Subscription')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= PAYMENT HISTORY MODAL ================= */}
      <Modal
        visible={historyModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setHistoryModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.checkoutModalSheet, { backgroundColor: colors.cardBg, borderColor: colors.border, maxHeight: '80%' }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalSheetTitle, { color: colors.text }]}>
                  {lang === 'mr' ? 'पेमेंट व्यवहार इतिहास' : 'Payment History'}
                </Text>
                <Text style={[styles.modalSheetSub, { color: colors.muted }]}>
                  {lang === 'mr' ? 'आपले सर्व सबस्क्रिप्शन व्यवहार' : 'All past subscription transactions'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setHistoryModalVisible(false)} style={styles.modalCloseButton}>
                <Ionicons name="close" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>

            {loadingHistory ? (
              <View style={{ padding: 30, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.blue} />
                <Text style={{ marginTop: 10, color: colors.muted, fontSize: 13 }}>
                  {lang === 'mr' ? 'इतिहास लोड करत आहे...' : 'Loading history...'}
                </Text>
              </View>
            ) : paymentHistory.length === 0 ? (
              <View style={{ padding: 30, alignItems: 'center' }}>
                <Ionicons name="receipt-outline" size={40} color={colors.muted} style={{ opacity: 0.5, marginBottom: 8 }} />
                <Text style={{ color: colors.text, fontWeight: 'bold', fontSize: 15 }}>
                  {lang === 'mr' ? 'कोणतेही पेमेंट आढळले नाही' : 'No Payment Records'}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4, textAlign: 'center' }}>
                  {lang === 'mr' ? 'आपण अद्याप कोणतेही प्रीमियम पेमेंट केलेले नाही.' : 'You have not made any premium subscription payments yet.'}
                </Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 320, marginVertical: 10 }}>
                {paymentHistory.map((p, idx) => (
                  <View
                    key={p.id || idx}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: 12,
                      paddingHorizontal: 14,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: isDark ? '#111A22' : '#F8FAFC',
                      marginBottom: 8
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: 'bold', fontSize: 13, color: colors.text }}>
                        {p.planName || 'Premium Plan'}
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
                        {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : 'Recent'} • {p.paymentMethod || 'UPI'}
                      </Text>
                      <Text style={{ fontSize: 10, color: colors.muted, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', marginTop: 1 }}>
                        {p.orderId || p.id}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', marginLeft: 10 }}>
                      <Text style={{ fontWeight: 'bold', fontSize: 14, color: colors.text }}>
                        {p.amount ? `₹${p.amount >= 10000 ? Math.round(p.amount / 100) : p.amount}` : '₹0'}
                      </Text>
                      <View
                        style={{
                          marginTop: 4,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 8,
                          backgroundColor:
                            p.status === 'success' ? '#10B98120' : p.status === 'failed' ? '#EF444420' : '#F59E0B20'
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: 'bold',
                            color:
                              p.status === 'success' ? '#10B981' : p.status === 'failed' ? '#EF4444' : '#F59E0B'
                          }}
                        >
                          {(p.status || 'success').toUpperCase()}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity
              style={[styles.confirmPaymentBtn, { backgroundColor: colors.blue, marginTop: 10 }]}
              onPress={() => setHistoryModalVisible(false)}
            >
              <Text style={styles.confirmPaymentBtnText}>
                {lang === 'mr' ? 'बंद करा' : 'Close'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= TERMS & PRIVACY MODAL ================= */}
      <Modal
        visible={termsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setTermsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.termsModalSheet, { backgroundColor: colors.cardBg, borderColor: colors.border }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={[styles.modalSheetTitle, { color: colors.text }]}>
                {t('termsAndPrivacy', 'Terms & Conditions • Privacy Policy')}
              </Text>
              <TouchableOpacity
                onPress={() => setTermsModalVisible(false)}
                style={styles.modalCloseButton}
              >
                <Ionicons name="close" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              <Text style={[styles.termsHeading, { color: colors.text }]}>
                1. Subscription & Auto-Renewal
              </Text>
              <Text style={[styles.termsParagraph, { color: colors.muted }]}>
                Subscriptions automatically renew unless auto-renew is turned off at least 24 hours before the end of the current billing cycle. You may manage or cancel your subscription at any time through your Google Play Store account settings or in-app management interface.
              </Text>

              <Text style={[styles.termsHeading, { color: colors.text }]}>
                2. Free Access Guarantee
              </Text>
              <Text style={[styles.termsParagraph, { color: colors.muted }]}>
                Abhyas Tracker will always maintain core study timer, basic stopwatch tracking, and essential syllabus checklists free for all civil services aspirants. Premium unlocks advanced analytics, unlimited history, cloud backup, and AI mentor features.
              </Text>

              <Text style={[styles.termsHeading, { color: colors.text }]}>
                3. Privacy & Data Security
              </Text>
              <Text style={[styles.termsParagraph, { color: colors.muted }]}>
                Your personal study data, logs, and account details are stored securely using 256-bit encryption. We never sell or share your study records with third parties.
              </Text>
            </ScrollView>

            <TouchableOpacity
              style={[styles.termsCloseBtn, { backgroundColor: colors.blue }]}
              onPress={() => setTermsModalVisible(false)}
            >
              <Text style={styles.termsCloseBtnText}>
                {lang === 'mr' ? 'समजले व मान्य आहे' : 'I Understand & Agree'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1
  },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1
  },
  topHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  topHeaderTitle: {
    fontSize: 18,
    fontWeight: '700'
  },
  topHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 90
  },

  // Standard Card Container (Clean Light Theme)
  standardCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2
  },

  // Active Status Row
  activeStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  activeStatusLeft: {
    flex: 1,
    marginRight: 10
  },
  activeStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    alignSelf: 'flex-start',
    marginBottom: 4
  },
  activeStatusBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    marginLeft: 4,
    letterSpacing: 0.5
  },
  activePlanTitle: {
    fontSize: 15,
    fontWeight: '800'
  },
  activePlanExpiry: {
    fontSize: 12,
    marginTop: 2
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1
  },
  manageBtnText: {
    fontSize: 12,
    fontWeight: '700'
  },

  // Hero Card
  heroCard: {
    alignItems: 'center',
    paddingVertical: 20
  },
  crownCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    marginBottom: 12
  },
  heroHeading: {
    fontSize: 21,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 6,
    letterSpacing: -0.3
  },
  heroSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 8,
    marginBottom: 14
  },
  heroPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8
  },
  heroStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12
  },
  heroStatusPillText: {
    fontSize: 11,
    fontWeight: '700'
  },

  // =========================================================================
  // ================= PRICE LIST COLLECTION (FULL WIDTH RESPONSIVE) =========
  // =========================================================================
  refContainer: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 22,
    paddingHorizontal: 16,
    marginVertical: 12,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2
  },
  refHeaderWrap: {
    alignItems: 'center',
    marginBottom: 18,
    paddingHorizontal: 8
  },
  refTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  refTitleBold: {
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 1.2
  },
  refTitleLight: {
    fontSize: 20,
    fontWeight: '400',
    letterSpacing: 1.5,
    opacity: 0.8
  },
  refSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 4,
    textAlign: 'center'
  },
  refSwipeHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginTop: 8
  },
  refSwipeHintText: {
    fontSize: 11,
    fontWeight: '700'
  },

  // Wide layout: Responsive wrap for tablet / desktop screens
  refCardsRowWide: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'stretch',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 16,
    paddingVertical: 8
  },

  // Plan name & description in card top white section
  refCardPlanName: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 4,
    paddingHorizontal: 6
  },
  refCardPlanNameFeatured: {
    color: '#78350F',
    fontSize: 16,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 4,
    paddingHorizontal: 6
  },
  refCardDescText: {
    color: '#64748B',
    fontSize: 10.5,
    fontWeight: '500',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 14,
    paddingHorizontal: 8
  },

  // Mobile layout: Smooth horizontal scroll for phone screens
  refCardsRowMobile: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 8,
    gap: 14
  },

  // Wide cards: Flexes to fill the entire container width!
  refCardWide: {
    flex: 1,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3
  },
  refCardPremiumWide: {
    flex: 1.06,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#D97706',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    shadowColor: '#D97706',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 10,
    elevation: 6
  },

  // Mobile cards: Fixed comfortable width for mobile phones
  refCardMobile: {
    width: 288,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 5,
    elevation: 3
  },
  refCardPremiumMobile: {
    width: 304,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#D97706',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    shadowColor: '#D97706',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5
  },

  refCardTopWhite: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  refCardCategoryBasic: {
    color: '#4B5563',
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 4
  },
  refCardCategoryStandard: {
    color: '#4B5563',
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 4
  },
  refCardPriceText: {
    color: '#0F172A',
    fontSize: 32,
    fontWeight: '900'
  },
  refCardDurationText: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2
  },
  refCardDurationTextGold: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2
  },

  // Premium Top
  refCardTopWhiteFeatured: {
    backgroundColor: '#FFFFFF',
    paddingTop: 14,
    paddingBottom: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  refGoldPillWrapper: {
    width: 118,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6
  },
  refGoldPillText: {
    color: '#451A03',
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.2
  },
  refCardPriceTextFeatured: {
    color: '#0F172A',
    fontSize: 36,
    fontWeight: '900'
  },

  // Bottom Colored Containers (Responsive Height & Width)
  refCardBottomContainer: {
    width: '100%',
    minHeight: 328,
    paddingHorizontal: 18,
    paddingTop: 36,
    paddingBottom: 16,
    justifyContent: 'space-between',
    position: 'relative'
  },
  refFeaturesList: {
    gap: 8,
    marginBottom: 16
  },
  refFeatureItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start'
  },
  refCheckIcon: {
    marginRight: 6,
    marginTop: 1
  },
  refFeatureTextWhite: {
    color: '#FFFFFF',
    fontSize: 11.5,
    lineHeight: 16,
    flex: 1,
    fontWeight: '500'
  },
  refFeatureTextDark: {
    color: '#1A0C02',
    fontSize: 11.5,
    lineHeight: 16,
    flex: 1,
    fontWeight: '600'
  },
  refFeatureTextSlate: {
    color: '#0F172A',
    fontSize: 11.5,
    lineHeight: 16,
    flex: 1,
    fontWeight: '600'
  },

  // Buttons matching Reference
  refBasicBuyBtn: {
    backgroundColor: '#D946EF', // Vibrant Magenta pill button
    borderRadius: 24,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#D946EF',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3
  },
  refBasicBuyBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.8
  },
  refDarkBuyBtn: {
    backgroundColor: '#1E293B', // Solid Charcoal/Navy pill button
    borderRadius: 24,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3
  },
  refDarkBuyBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.8
  },

  // Reassurance Guarantee Row
  refFreeGuaranteeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 16,
    width: '100%'
  },
  refFreeGuaranteeText: {
    fontSize: 11.5,
    fontWeight: '700',
    textAlign: 'center'
  },

  // Prominent Upgrade Button
  prominentUpgradeBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 18,
    marginTop: 16,
    marginBottom: 10,
    shadowColor: '#1D4ED8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4
  },
  upgradeBtnInner: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  upgradeBtnTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF'
  },
  upgradeBtnSub: {
    fontSize: 12,
    color: '#FFFFFFCC',
    marginTop: 2
  },
  upgradeBtnArrow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12
  },
  autoRenewNotice: {
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 16,
    paddingHorizontal: 12
  },

  // Legal Links
  legalLinksRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
    flexWrap: 'wrap'
  },
  legalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4
  },
  legalBtnText: {
    fontSize: 12,
    fontWeight: '600'
  },
  legalDot: {
    marginHorizontal: 8,
    fontSize: 12
  },

  // Comparison Matrix Card
  cardSectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 3
  },
  cardSectionSub: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 14
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 4
  },
  tableColFeature: {
    flex: 2,
    fontSize: 12
  },
  tableColFree: {
    flex: 1.5,
    fontSize: 11,
    textAlign: 'center'
  },
  tableColPremium: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center'
  },
  tableDataRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderRadius: 6
  },

  // Testimonials
  testimonialItemBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10
  },
  testimonialTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6
  },
  avatarCircleSmall: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatarInitialSmall: {
    fontSize: 14,
    fontWeight: '800'
  },
  testimonialAuthorName: {
    fontSize: 12,
    fontWeight: '800'
  },
  testimonialAuthorExam: {
    fontSize: 10,
    fontWeight: '600'
  },
  testimonialQuoteText: {
    fontSize: 11.5,
    lineHeight: 17,
    fontStyle: 'italic'
  },

  // FAQs
  faqItemCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 8
  },
  faqHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  faqQuestionText: {
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
    marginRight: 8
  },
  faqAnswerText: {
    fontSize: 11.5,
    lineHeight: 17,
    marginTop: 8
  },

  // Modal Overlay
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
    alignItems: 'center'
  },
  checkoutModalSheet: {
    width: '100%',
    maxWidth: 540,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16
  },
  modalSheetTitle: {
    fontSize: 18,
    fontWeight: '800'
  },
  modalSheetSub: {
    fontSize: 12,
    marginTop: 2
  },
  modalCloseButton: {
    padding: 4
  },
  orderSummaryCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6
  },
  summaryLabel: {
    fontSize: 12
  },
  summaryValue: {
    fontSize: 12,
    fontWeight: '600'
  },
  summaryDivider: {
    height: 1,
    marginVertical: 8
  },
  summaryRowTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  summaryTotalLabel: {
    fontSize: 15,
    fontWeight: '800'
  },
  summaryTotalVal: {
    fontSize: 20,
    fontWeight: '900'
  },

  // Payment modes
  paymentModesBox: {
    marginBottom: 14
  },
  paymentModesLabel: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 6
  },
  paymentBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6
  },
  payModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8
  },
  payModeText: {
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 4
  },
  confirmPaymentBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8
  },
  confirmPaymentInner: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  confirmPaymentBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800'
  },
  modalSecureNotice: {
    fontSize: 11,
    textAlign: 'center'
  },

  // Success Modal
  successCard: {
    width: '90%',
    maxWidth: 420,
    borderRadius: 22,
    borderWidth: 2,
    padding: 24,
    alignItems: 'center',
    margin: 'auto'
  },
  successIconCircle: {
    marginBottom: 12
  },
  successTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8
  },
  successDesc: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 16
  },
  successInfoBox: {
    width: '100%',
    padding: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 18
  },
  successPlanName: {
    fontSize: 14,
    fontWeight: '800'
  },
  successValidText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2
  },
  startStudyingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12
  },
  startStudyingBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700'
  },

  // Manage Modal
  manageModalSheet: {
    width: '100%',
    maxWidth: 540,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24
  },
  manageInfoBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 16
  },
  manageInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8
  },
  manageInfoLabel: {
    fontSize: 12
  },
  manageInfoVal: {
    fontSize: 13,
    fontWeight: '700'
  },
  activePillSmall: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10
  },
  activePillSmallText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800'
  },
  manageActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    marginBottom: 10
  },
  manageActionBtnText: {
    fontSize: 13,
    fontWeight: '700'
  },

  // Terms Modal
  termsModalSheet: {
    width: '100%',
    maxWidth: 540,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24
  },
  termsHeading: {
    fontSize: 13,
    fontWeight: '800',
    marginTop: 10,
    marginBottom: 4
  },
  termsParagraph: {
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 10
  },
  termsCloseBtn: {
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center'
  },
  termsCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700'
  }
});
