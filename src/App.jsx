import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapApp }  from '@capacitor/app'
import { supabase }        from './supabase.js'
import { useSEO }          from './useSEO.js'

import { handleCheckoutReturn } from './payments.js'
import { checkHealth, syncSubscriptions } from './api.js'
import { initNotifications, rescheduleIdleNudge } from './notifications.js'
import { toast }            from './toast.js'
import Navbar              from './components/Navbar.jsx'
import Footer              from './components/Footer.jsx'
import ToastHost           from './components/ToastHost.jsx'
import CookieConsent       from './components/CookieConsent.jsx'
import InstallPrompt       from './components/InstallPrompt.jsx'
import { fetchMyAccess }   from './access/accessApi.js'   // module access (super admin / domain admin)
import { SERVER_MODE } from './supabase.js'   // web + VITE_AUTH_MODE=server → auth/data through the Node server
import { insertResult, topicStats, roleFromTable, syncPlanOnServer } from './data/userData.js'
import { shouldShowWelcome } from './components/welcomeGuideRules.js'
const SetPasswordScreen = lazy(() => import('./components/admin/SetPasswordScreen.jsx'))   // admin on a temporary password

// Landing page loads eagerly (first paint); everything else is code-split and
// loaded on demand so the initial bundle stays tiny and the site loads fast.
import LandingPage         from './pages/LandingPage.jsx'
const AboutPage          = lazy(() => import('./pages/AboutPage.jsx'))
const CoursesPage        = lazy(() => import('./pages/CoursesPage.jsx'))
const ContactPage        = lazy(() => import('./pages/ContactPage.jsx'))
const PrivacyPage        = lazy(() => import('./pages/PrivacyPage.jsx'))
const TermsPage          = lazy(() => import('./pages/TermsPage.jsx'))
const RefundPage         = lazy(() => import('./pages/RefundPage.jsx'))
const DisclaimerPage     = lazy(() => import('./pages/DisclaimerPage.jsx'))
const CookiesPage        = lazy(() => import('./pages/CookiesPage.jsx'))
const CutoffsPage        = lazy(() => import('./pages/CutoffsPage.jsx'))
const PreviousPapersPage = lazy(() => import('./pages/PreviousPapersPage.jsx'))
const ExamsPage          = lazy(() => import('./pages/ExamsPage.jsx'))
const BlogPage           = lazy(() => import('./pages/BlogPage.jsx'))
const AuthScreen         = lazy(() => import('./pages/AuthScreen.jsx'))
const ResetPasswordPage  = lazy(() => import('./pages/ResetPasswordPage.jsx'))
const AdminPage          = lazy(() => import('./pages/AdminPage.jsx'))
const NotFoundPage       = lazy(() => import('./pages/NotFoundPage.jsx'))
const Dashboard          = lazy(() => import('./pages/Dashboard.jsx'))
const PracticePage       = lazy(() => import('./pages/PracticePage.jsx'))
const PredictionExplainer= lazy(() => import('./pages/PredictionExplainer.jsx'))
const HomeScreen         = lazy(() => import('./pages/HomeScreen.jsx'))
const ExamScreen         = lazy(() => import('./pages/ExamScreen.jsx'))
const ResultScreen       = lazy(() => import('./pages/ResultScreen.jsx'))
const OnboardingWizard   = lazy(() => import('./pages/OnboardingWizard.jsx'))
const WelcomeGuide       = lazy(() => import('./components/WelcomeGuide.jsx'))   // first-time guide for new web users
const PaymentComingSoon  = lazy(() => import('./pages/PaymentComingSoon.jsx'))
const TopicPractice      = lazy(() => import('./pages/TopicPractice.jsx'))
const USExamsPage             = lazy(() => import('./pages/USExamsPage.jsx'))
const USPredictionExplainer   = lazy(() => import('./pages/USPredictionExplainer.jsx'))
const USResultScreen          = lazy(() => import('./pages/USResultScreen.jsx'))
const CurrentAffairsPage      = lazy(() => import('./pages/CurrentAffairsPage.jsx'))
const SyllabusPage            = lazy(() => import('./pages/SyllabusPage.jsx'))
const ExamDatesPage           = lazy(() => import('./pages/ExamDatesPage.jsx'))
const CategorySelectionPage   = lazy(() => import('./pages/CategorySelectionPage.jsx'))

// Build-time flag set when building for APK (VITE_IS_NATIVE=true npm run build)
const isNative = import.meta.env.VITE_IS_NATIVE === 'true'

// Sections rendered by the LandingPage (single-page tabs)
const LANDING_TABS  = ['home','about','success','career']
const PUBLIC_PAGES  = [
  ...LANDING_TABS,
  'courses','contact','privacy','terms','refund','disclaimer','cookies',
  'auth','cutoffs','papers',
  'exams','exams-banking','exams-insurance','exams-ssc','exams-railway','exams-engineering','exams-medical',
  'blog','us-exams','us-score-prediction','current-affairs','syllabus','exam-dates',
]

// Real URL path ↔ page name mapping (enables indexable URLs for each page)
const PAGE_PATH = {
  home:'/', about:'/about', success:'/success', career:'/career', blog:'/blog',
  courses:'/courses', contact:'/contact', privacy:'/privacy', terms:'/terms',
  refund:'/refund', disclaimer:'/disclaimer', cookies:'/cookies',
  cutoffs:'/cutoffs', papers:'/papers', exams:'/exams',
  'exams-banking':'/exams/banking', 'exams-insurance':'/exams/insurance',
  'exams-ssc':'/exams/ssc', 'exams-railway':'/exams/railway',
  'exams-engineering':'/exams/engineering', 'exams-medical':'/exams/medical',
  auth:'/auth', 'reset-password':'/reset-password',
  dashboard:'/dashboard', practice:'/practice', 'topic-practice':'/topic-practice', examhome:'/examhome',
  exam:'/exam', result:'/result', payment:'/payment',
  admin:'/admin', 'how-prediction-works':'/how-prediction-works',
  'us-exams':'/us-exams', 'us-score-prediction':'/us-score-prediction',
  'current-affairs':'/current-affairs',
  'syllabus':'/syllabus', 'exam-dates':'/exam-dates',
}
const PATH_PAGE = Object.fromEntries(Object.entries(PAGE_PATH).map(([k,v]) => [v,k]))
const pathToPage = (p) => PATH_PAGE[p] || (p === '/' ? 'home' : null)
const pageToPath = (p) => PAGE_PATH[p] || '/'
// QA FIX #2: friendly names for protected destinations, shown on the auth screen so the
// user knows why they were asked to sign in.
const PROTECTED_LABELS = {
  mocktest: 'Full Mock Tests', 'topic-practice': 'Topic-wise Practice',
  dashboard: 'your Dashboard', examhome: 'Mock Tests',
  results: 'your Results', performance: 'your Performance', prediction: 'Score Prediction',
  planner: 'your Study Plan', studyplan: 'your Study Plan', subscriptions: 'Subscriptions',
  profile: 'your Profile', settings: 'Settings', billing: 'Billing',
  'how-prediction-works': 'Score Prediction',
}
const IDLE_TIMEOUT  = 15 * 60 * 1000
const IDLE_WARNING  = 60 * 1000

/* UI (TEMP, development): these accounts are treated as super_admin without a row in the
   Supabase `user_access` table (renamed from user_roles) — they land on the Admin panel after login and get admin access.
   Front-end only: Supabase row-level security still applies to admin data. Remove an email
   (or empty the list) to take the access away. */
const HARDCODED_SUPER_ADMINS = ['nagaraj2k06@gmail.com', 'arkaaserve@gmail.com', 'drn@arkaserve.com']
const isHardcodedSuperAdmin = (u) => HARDCODED_SUPER_ADMINS.includes((u?.email || '').trim().toLowerCase())

export default function App() {
  // In native APK: start at category-select on first launch, auth on subsequent launches
  const [page,        setPage]        = useState(() => {
    if (isNative) {
      try { return localStorage.getItem('mt-cat-done') ? 'auth' : 'category-select' } catch {}
      return 'auth'
    }
    return pathToPage(window.location.pathname) || 'home'
  })
  useEffect(() => { pageRef.current = page }, [page])
  useSEO(page)
  const [user,        setUser]        = useState(null)
  const [userRole,    setUserRole]    = useState('student')
  // Module access: exam domains a domain admin may manage (super admins: all). See src/access/.
  const [adminDomains, setAdminDomains] = useState([])
  const [mustChangePw, setMustChangePw] = useState(false)   // admin on a temporary password (from the admin access server)
  const isAdminRole = userRole === 'super_admin' || userRole === 'admin'   // can open the admin panel
  const [testData,    setTestData]    = useState(null)
  const [resultData,  setResultData]  = useState(null)
  const [resultFromPage, setResultFromPage] = useState('dashboard')
  const [authChecked, setAuthChecked] = useState(false)
  const [roleLoaded,  setRoleLoaded]  = useState(false)
  const [startMode,   setStartMode]   = useState('mock')
  const [startExamId, setStartExamId] = useState('')
  const [planData,      setPlanData]      = useState(null)
  const [paymentPlan,   setPaymentPlan]   = useState(null)
  const [dashTab,       setDashTab]       = useState('home')
  const [studentScores, setStudentScores] = useState({})
  const [resumeState,   setResumeState]   = useState(null)
  // QA FIX #4: context for the auth screen: { mode: 'login'|'signup', plan, notice }
  // (which tab to open, the plan picked on the landing page, why the user was redirected).
  const [authCtx,       setAuthCtx]       = useState({})

  const [darkMode, setDarkMode] = useState(() => {
    try { return localStorage.getItem('mt-dark') === '1' } catch { return false }
  })
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode)
    try { localStorage.setItem('mt-dark', darkMode ? '1' : '0') } catch {}
  }, [darkMode])
  // Day/night switch: put the `dark` class on the page BEFORE React re-renders. Pages pick their colours by
  // reading that class while rendering, so setting it only in the effect above (which runs after the render)
  // left most of the page in the old colours until some later re-render — the switch looked slow.
  const toggleDark = useCallback(() => {
    const next = !document.documentElement.classList.contains('dark')
    document.documentElement.classList.toggle('dark', next)
    setDarkMode(next)
  }, [])

  const [idleWarning,       setIdleWarning]       = useState(false)
  const [showProfilePopup,  setShowProfilePopup]  = useState(false)
  const [welcomeClosed,     setWelcomeClosed]     = useState(false)   // welcome guide finished this session
  const idleTimer    = useRef(null)
  const warningTimer = useRef(null)
  const notifInitDoneRef = useRef(false)   // prevent duplicate permission dialog
  const skipPushRef    = useRef(false)
  const historyMounted = useRef(false)
  const pendingNavRef    = useRef(null)
  const navClaimedRef   = useRef(false)  // first handler to navigate after login claims this
  const regionSavedRef  = useRef(false)  // prevent duplicate updateUser calls per session
  // Mirrors the `page` state for use inside stable callbacks (onAuthStateChange registered once).
  const pageRef = useRef(page)

  // Save the destination before redirecting to auth.
  // sessionStorage persists across OAuth page redirects; the ref covers same-session logins.
  const _savePendingNav = (target, examId, region) => {
    const v = { target, examId: examId || null, region: region || null }
    pendingNavRef.current = v
    navClaimedRef.current = false
    try { sessionStorage.setItem('postAuthNav', JSON.stringify(v)) } catch {}
  }

  const _consumePendingNav = () => {
    const fromRef = pendingNavRef.current
    if (fromRef) {
      pendingNavRef.current = null
      try { sessionStorage.removeItem('postAuthNav') } catch {}
      return fromRef
    }
    try {
      const raw = sessionStorage.getItem('postAuthNav')
      if (raw) { sessionStorage.removeItem('postAuthNav'); return JSON.parse(raw) }
    } catch {}
    return null
  }

  // Peek at the pending nav without consuming it (used before _navigateOnce eats it).
  const _peekPendingNav = () => {
    if (pendingNavRef.current) return pendingNavRef.current
    try {
      const raw = sessionStorage.getItem('postAuthNav')
      return raw ? JSON.parse(raw) : null
    } catch { return null }
  }

  // Tag the user's exam region in Supabase metadata once per session.
  // Call BEFORE _navigateOnce so the pending nav hasn't been consumed yet.
  // Rule: always save when exam_region is unset; overwrite only when the pending
  // context is explicitly 'us' (e.g. user just logged in from the US Exams page).
  const _saveExamRegion = (u) => {
    if (regionSavedRef.current) return
    const existingRegion = u?.user_metadata?.exam_region
    const pending = _peekPendingNav()
    const pendingRegion = pending?.region
    if (!existingRegion || pendingRegion === 'us') {
      regionSavedRef.current = true
      const regionToSave = pendingRegion || 'in'
      supabase.auth.updateUser({ data: { exam_region: regionToSave } }).then(({ data }) => {
        if (data?.user) setUser(data.user)
      })
    }
  }

  // First handler to navigate after login claims navClaimedRef.
  // Subsequent handlers (handleAuth, onAuthStateChange, getSession) skip.
  const _navigateOnce = async (u) => {
    if (navClaimedRef.current) return
    navClaimedRef.current = true

    // If the user is already on a valid authenticated page (e.g. refreshed /admin or /dashboard),
    // don't override it. Only navigate when on an entry/public page or when a pending nav exists.
    const ENTRY_PAGES = new Set(['home', 'auth', 'onboarding', 'category-select'])
    console.log('[_navigateOnce] pageRef.current=', pageRef.current, 'pending=', _peekPendingNav())
    if (!ENTRY_PAGES.has(pageRef.current) && !_peekPendingNav()) {
      console.log('[_navigateOnce] already on valid page — skipping nav')
      return
    }

    // Save pending_categories (selected pre-login) to Supabase if user doesn't have them yet
    let needsCategory = false
    if (isNative) {
      const existing = u?.user_metadata?.selected_categories
      if (!existing || !existing.length) {
        let pendingCats = []
        try {
          const raw = localStorage.getItem('mt-pending-cats')
          if (raw) {
            const cats = JSON.parse(raw)
            if (cats.length) {
              pendingCats = cats
              supabase.auth.updateUser({ data: { selected_categories: cats } }).then(({ data }) => {
                try { localStorage.removeItem('mt-pending-cats') } catch {}
                if (data?.user) setUser(data.user)
              })
            }
          }
        } catch {}
        // No exam domain saved and none picked on this phone before sign-in (e.g. a new account on a phone where
        // the first-launch category page was already done) → show the "Choose Your Exam Category" page first.
        needsCategory = !pendingCats.length
      }
    }

    const pending = _consumePendingNav()
    if (pending) {
      if (pending.target === 'mocktest') {
        setStartMode('mock'); setStartExamId(pending.examId || ''); setPage('examhome')
      } else {
        setPage(pending.target)
      }
      window.scrollTo(0, 0)
    } else {
      // Native only: first-time users choose their exam domain (full page), then the onboarding wizard
      if (needsCategory) {
        setPage('category-select')
      } else if (isNative && !u?.user_metadata?.onboarding_complete) {
        setPage('onboarding')
      } else {
        setDashTab('home'); setPage(await resolvePostAuthPage(u))
      }
    }
  }

  const clearTimers = useCallback(() => {
    if (idleTimer.current)    clearTimeout(idleTimer.current)
    if (warningTimer.current) clearTimeout(warningTimer.current)
  }, [])

  const handleLogout = useCallback(async () => {
    clearTimers()
    setIdleWarning(false)
    await supabase.auth.signOut()
    setUser(null)
    setUserRole('student')
    setPlanData(null)
    setDashTab('home')
    navClaimedRef.current = false
    regionSavedRef.current = false
    setPage(isNative ? 'auth' : 'home')
  }, [clearTimers])

  // Show profile completion popup once per INSTALL when the user logs in with an incomplete profile.
  // Uses localStorage (not sessionStorage) so the dismissal persists across cold starts on Android.
  useEffect(() => {
    if (!user) return
    if (shouldShowWelcome(user, { isNative })) return   // the welcome guide (with phone) comes first — never two pop-ups
    try { if (localStorage.getItem('profilePopupDismissed_' + user.id)) return } catch {}
    const m = user.user_metadata || {}
    const fields = [m.full_name, m.phone || m.mobile, m.dob, m.gender, m.category, m.target_exam, m.level, m.state]
    const filled = fields.filter(Boolean).length
    if (filled < fields.length) setShowProfilePopup(true)
  }, [user?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  // Schedule local notifications once per login session (Android only).
  // Skip for new users who haven't completed onboarding yet — the permission
  // dialog firing mid-onboarding confuses users. initNotifications() is called
  // explicitly from handleOnboardingDone / handleOnboardingSkip instead.
  // notifInitDoneRef guards against double-firing when handleOnboardingDone
  // calls setUser() and re-triggers this effect in the same session.
  useEffect(() => {
    if (!isNative || !user) return
    if (!user?.user_metadata?.onboarding_complete) return
    if (notifInitDoneRef.current) return
    notifInitDoneRef.current = true
    initNotifications()
  }, [user?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch role from user_access table (renamed from user_roles) whenever the logged-in user changes.
  // Falls back to 'student' on any error so the app never breaks.
  useEffect(() => {
    // Keep roleLoaded=false when user is null — only mark loaded after a real DB fetch.
    // This prevents a stale roleLoaded=true from a previous null-user run from letting
    // the admin guard fire before the role is actually fetched for the signed-in user.
    if (!user) { setUserRole('student'); setAdminDomains([]); setMustChangePw(false); setRoleLoaded(false); return }
    let cancelled = false
    ;(async () => {
      // 1) Module access: when the admin access server is configured (VITE_ACCESS_API_URL),
      //    it decides role (super_admin | admin | student) + the admin's domains.
      const access = await fetchMyAccess()
      if (cancelled) return
      if (access) {
        setUserRole(access.role || 'student'); setAdminDomains(access.domains || []); setMustChangePw(!!access.mustChangePassword); setRoleLoaded(true); return
      }
      // 2) Fallback (server not configured / unreachable) — previous behaviour, unchanged.
      setAdminDomains([])
      // UI (TEMP): hard-coded super admins — see HARDCODED_SUPER_ADMINS near the top of this file
      if (isHardcodedSuperAdmin(user)) { setUserRole('super_admin'); setRoleLoaded(true); return }
      roleFromTable(user.id)
        .then(({ data }) => { if (!cancelled) { setUserRole(data?.role || 'student'); setRoleLoaded(true) } })
        .catch(() => { if (!cancelled) { setUserRole('student'); setRoleLoaded(true) } })
    })()
    return () => { cancelled = true }
  }, [user?.id])

  const resetIdleTimer = useCallback(() => {
    if (!user) return
    clearTimers()
    setIdleWarning(false)
    warningTimer.current = setTimeout(() => setIdleWarning(true), IDLE_TIMEOUT - IDLE_WARNING)
    idleTimer.current    = setTimeout(() => handleLogout(),       IDLE_TIMEOUT)
  }, [user, clearTimers, handleLogout])

  // Warm up the backend on first load (Render free tier sleeps). Fire-and-forget
  // so the cold start overlaps with the user reading the page, not their first action.
  useEffect(() => { checkHealth().catch(() => {}) }, [])

  useEffect(() => {
    if (!user) { clearTimers(); setIdleWarning(false); return }
    const EVENTS = ['mousemove','mousedown','keydown','scroll','touchstart','click']
    EVENTS.forEach(e => window.addEventListener(e, resetIdleTimer, { passive: true }))
    resetIdleTimer()
    return () => {
      EVENTS.forEach(e => window.removeEventListener(e, resetIdleTimer))
      clearTimers()
    }
  }, [user, resetIdleTimer, clearTimers])

  useEffect(() => {
    const hash = window.location.hash
    // ONLY a password-recovery link should open the reset page. A normal
    // login/OAuth redirect also carries access_token in the hash — treating
    // that as recovery wrongly forced the reset page (and re-fired on Back).
    if (hash.includes('type=recovery')) {
      setPage('reset-password')
      setAuthChecked(true)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      const onAuthPage = window.location.pathname === '/auth' || window.location.hash === '#/auth'
      if (!onAuthPage && data.session?.user && data.session.user.email_confirmed_at) {
        const u = data.session.user
        setUser(u)
        _saveExamRegion(u)
        // If the user refreshed on a specific page (e.g. /admin, /dashboard), preserve it.
        // Only call _navigateOnce when on 'home' (URL didn't match a route) or there's a pending nav.
        if (pageRef.current === 'home' || _peekPendingNav()) {
          _navigateOnce(u)
        } else {
          navClaimedRef.current = true  // prevent onAuthStateChange from also navigating
        }
      } else if (onAuthPage && data.session?.user?.email_confirmed_at) {
        // Already logged in — redirect to Dashboard so they don't land on a blank auth page
        const u = data.session.user
        setUser(u)
        _saveExamRegion(u)
        _navigateOnce(u)
      }
      setAuthChecked(true)
      // Strip any leftover auth token from the URL so pressing Back can't
      // re-trigger auth handling / show a stale page.
      if (window.location.hash && (window.location.hash.includes('access_token') || window.location.hash.includes('error'))) {
        try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search) } catch {}
      }
    })
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      // On the auth page: auth events from background refreshes / stale sessions must never
      // auto-navigate. The auth page handles navigation explicitly via onAuth() callback.
      // In native the WebView URL is always "/" — use pageRef to detect the auth screen.
      const onAuthPage = isNative
        ? pageRef.current === 'auth'
        : window.location.pathname === '/auth'
      if (onAuthPage) {
        if (!session) { setUser(null); navClaimedRef.current = false; regionSavedRef.current = false }
        // SIGNED_IN means the user just completed OAuth/exchange — let it through to navigate.
        // Other events on the auth page (INITIAL_SESSION, TOKEN_REFRESHED, USER_UPDATED) are
        // background refreshes that must not auto-navigate away from the auth screen.
        if (event !== 'SIGNED_IN') return
      }
      // Process INITIAL_SESSION only when it carries a confirmed user (OAuth/magic-link
      // callback). Normally getSession() handles session restore, but if SIGNED_IN fired
      // during _initialize() before this listener registered, INITIAL_SESSION is the
      // only event we receive — skipping it would leave the user logged out.
      if (event === 'INITIAL_SESSION' && !session?.user?.email_confirmed_at) return
      if (session?.user) {
        // Skip unconfirmed email/password signups on web only.
        // Native app uses OAuth only (Google/Apple) — email is always confirmed, so skip this guard.
        if (!isNative && !session.user.email_confirmed_at) return
        setUser(session.user)
        _saveExamRegion(session.user)
        _navigateOnce(session.user)
      } else {
        setUser(null)
        navClaimedRef.current = false
        regionSavedRef.current = false
      }
    })
    return () => listener.subscription.unsubscribe()
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const resolvePostAuthPage = async (u) => {
    // Module access server (when configured): super admins AND domain admins land on the admin panel.
    const access = await fetchMyAccess()
    if (access) return ['admin', 'super_admin'].includes(access.role) ? 'admin' : 'dashboard'
    if (isHardcodedSuperAdmin(u)) return 'admin'   // UI (TEMP): hard-coded super admins go to the admin panel
    try {
      const { data } = await roleFromTable(u.id)
      if (data?.role === 'super_admin') return 'admin'
    } catch {}
    return 'dashboard'
  }

  // Failsafe for Google OAuth redirect: after OAuth the page lands at http://localhost:3000/
  // (page='home'). If the async Supabase handlers haven't fired _navigateOnce yet,
  // this effect catches it once authChecked=true and user is set.
  // navClaimedRef guards against double-navigation — if _navigateOnce already ran, this skips.
  useEffect(() => {
    if (!authChecked || !user || page !== 'home') return
    _saveExamRegion(user)
    _navigateOnce(user)
  }, [authChecked, user?.id, page])  // eslint-disable-line react-hooks/exhaustive-deps

  // Reconcile the plan from the authoritative subscriptions table (the DB is the
  // source of truth). If there's an active, non-expired subscription → stamp it
  // into the user's metadata; if there is NONE but metadata still claims a plan
  // → clear it (so an expired/removed subscription downgrades correctly).
  useEffect(() => {
    if (!user) return
    let cancelled = false
    ;(async () => {
      try {
        // Self-heal: verify any paid-but-pending sessions against Stripe first.
        try { await syncSubscriptions(user.id) } catch {}
        if (SERVER_MODE) {
          // Plan is stamped by the server from the subscriptions table (the browser can't set it).
          const fresh = await syncPlanOnServer()
          const a = user.user_metadata || {}, b = fresh?.user_metadata || {}
          if (!cancelled && fresh && (a.plan !== b.plan || a.subscription !== b.subscription || a.plan_expires !== b.plan_expires)) setUser(fresh)
          return
        }
        const { data, error } = await supabase
          .from('subscriptions')
          .select('plan, period_end')
          .eq('user_id', user.id).eq('status', 'active')
          .order('period_end', { ascending: false }).limit(1)
        if (cancelled || error) return   // on a read error, never change the plan

        const row    = data && data[0]
        const active = row && (!row.period_end || new Date(row.period_end) > new Date())
        const meta   = user.user_metadata || {}
        const curPlan = (meta.plan || meta.subscription || '').toLowerCase()
        const isProNow = curPlan && !['free', '', 'none'].includes(curPlan)

        if (active) {
          // Stamp only if it differs (avoids needless updates / loops).
          if (curPlan !== row.plan || meta.plan_expires !== row.period_end) {
            const { data: upd } = await supabase.auth.updateUser({ data: {
              plan: row.plan, subscription: row.plan, plan_expires: row.period_end,
            }})
            if (!cancelled && upd?.user) setUser(upd.user)
          }
        } else if (isProNow) {
          // No active subscription in the DB → downgrade the cached metadata.
          const { data: upd } = await supabase.auth.updateUser({ data: {
            plan: 'free', subscription: 'free', plan_expires: null,
          }})
          if (!cancelled && upd?.user) setUser(upd.user)
        }
      } catch {}
    })()
    return () => { cancelled = true }
  }, [user])

  // Fetch per-topic performance for TopicPractice score display.
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    topicStats(user.id)
      .then(({ data }) => {
        if (cancelled || !data) return
        const scores = {}
        data.forEach(row => {
          scores[row.topic] = {
            last:     Math.round(row.last_accuracy),
            best:     row.total_questions > 0 ? Math.round(row.correct / row.total_questions * 100) : Math.round(row.last_accuracy),
            sessions: row.attempts,
          }
        })
        setStudentScores(scores)
      })
    return () => { cancelled = true }
  }, [user?.id])

  // After returning from Cashfree (?sub=cf) or the Stripe fallback (?sub=success), verify on the server and activate the plan.
  useEffect(() => {
    if (!user) return
    if (!window.location.search.includes('sub=')) return
    handleCheckoutReturn(user).then(res => {
      if (res?.ok) {
        setDashTab('subscriptions')
        setPage('dashboard')
        toast(`Payment successful! Your ${res.plan} plan is now active.`, 'success')
      } else if (res?.cancelled) {
        setDashTab('subscriptions')
        setPage('dashboard')
        toast('Payment cancelled — no charge was made. You can try again anytime.', 'info')
      } else if (res?.pending) {
        setDashTab('subscriptions')
        setPage('dashboard')
        toast('Payment received! Your plan is being activated — this can take a minute. Refresh if it doesn’t appear shortly.', 'info')
      } else if (res?.error) {
        toast(res.error, 'error')
      }
    })
  }, [user])

  // ── Browser Back/Forward support ─────────────────────────────────────
  // The app is a single-URL state machine, so without this the browser Back
  // button just leaves the site. We push a history entry on each page change
  // and restore the page on popstate. Data-dependent screens (exam/result)
  // fall back to a safe page so Back can never land on a blank/crashing view.
  useEffect(() => {
    const onPop = (e) => {
      const target = e.state?.appPage || pathToPage(window.location.pathname)
      skipPushRef.current = true
      // Logged in: Back always returns to the Dashboard (never a blank/loading
      // page or a stranded public/test screen). Super-admin goes to admin page.
      if (user) { setPage(isAdminRole ? 'admin' : 'dashboard'); return }   // super admins + domain admins
      // Logged out: restore the previous page, else Home.
      setPage(target || 'home')
    }
    window.addEventListener('popstate', onPop)
    // seed state on the current entry so the first Back has somewhere to go.
    // Skip during an OAuth callback — replaceState('/')  would strip ?code= (PKCE)
    // or #access_token= (implicit) from the URL before Supabase's async lock
    // callback runs parseParametersFromURL, breaking the exchange.
    const isOAuthCallback = window.location.search.includes('code=') || window.location.hash.includes('access_token')
    if (!isOAuthCallback) {
      try { window.history.replaceState({ appPage: page }, '', pageToPath(page)) } catch {}
    }
    return () => window.removeEventListener('popstate', onPop)
  }, [user, testData, resultData])  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Android hardware back button (Capacitor) ──────────────────────────
  // Without this the Android back button either exits the app immediately or
  // does nothing. We intercept it and drive our own page stack.
  useEffect(() => {
    if (!isNative) return
    const atRootHandler = () => CapApp.exitApp()
    window.addEventListener('mt:at-root', atRootHandler)
    const appStateHandler = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) rescheduleIdleNudge()
    })
    const handler = CapApp.addListener('backButton', () => {
      const cur = pageRef.current
      if (cur === 'auth' || cur === 'onboarding' || cur === 'category-select') { CapApp.exitApp(); return }
      if (cur === 'dashboard' || cur === 'home') {
        // Delegate to Dashboard — it pops sub-views then tabs, then dispatches mt:at-root to exit
        window.dispatchEvent(new CustomEvent('mt:go-back'))
        return
      }
      if (cur === 'result') {
        // Delegate to ResultScreen — it pops its tab history, then calls onHome when exhausted
        window.dispatchEvent(new CustomEvent('mt:result-back'))
        return
      }
      if (cur === 'exam') {
        // Show exit confirmation inside ExamScreen instead of navigating away immediately
        window.dispatchEvent(new CustomEvent('mt:exam-back'))
        return
      }
      if (user) { setPage('dashboard'); window.scrollTo(0, 0) }
      else { setPage('auth') }
    })
    return () => {
      handler.then(h => h.remove()).catch(() => {})
      appStateHandler.then(h => h.remove()).catch(() => {})
      window.removeEventListener('mt:at-root', atRootHandler)
    }
  }, [user])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!historyMounted.current) { historyMounted.current = true; return }
    if (skipPushRef.current) { skipPushRef.current = false; return }  // change came from Back
    // Don't overwrite ?code= (PKCE) or #access_token (implicit) during OAuth callback
    if (window.location.search.includes('code=') || window.location.hash.includes('access_token')) return
    try { window.history.pushState({ appPage: page }, '', pageToPath(page)) } catch {}
  }, [page])

  // ── Free-trial gating ───────────────────────────────────────────────
  // After 7 days, a non-subscribed user can browse but cannot take tests.
  const userPlan     = (user?.user_metadata?.plan || user?.user_metadata?.subscription || 'free').toLowerCase()
  const isProUser    = !['free','','none'].includes(userPlan)
  const trialDaysUsed= user?.created_at ? Math.floor((Date.now() - new Date(user.created_at).getTime()) / 86400000) : 0
  const trialExpired = !!user && !isProUser && trialDaysUsed >= 7
  const guardTrial = () => {
    if (trialExpired) {
      setDashTab('subscriptions'); setPage('dashboard'); window.scrollTo(0,0)
      toast('Your 7-day free trial has ended. Subscribe to Pro or Ultimate to keep taking tests.', 'info')
      return false
    }
    return true
  }

  // QA FIX #4: `opts` (optional, only meaningful for target === 'auth'):
  //   { mode: 'login' | 'signup', plan: { days, label, sub } }
  const nav = (target, examId, opts) => {
    // In native mode, web-only marketing/landing pages should never render.
    // Redirect silently to dashboard instead of showing website content.
    const NATIVE_BLOCKED = new Set([...LANDING_TABS, 'courses', 'contact', 'blog', 'us-score-prediction'])
    if (isNative && NATIVE_BLOCKED.has(target)) {
      setDashTab('home'); setPage('dashboard'); return
    }

    // QA FIX #2: 'refund', 'disclaimer', 'cookies' added — they were missing, so the
    // footer links were treated as protected pages and redirected to the login page.
    const publicList = [...LANDING_TABS,'courses','contact','privacy','terms','refund','disclaimer','cookies','auth','practice','cutoffs','papers','exams','exams-banking','exams-insurance','exams-ssc','exams-railway','exams-engineering','exams-medical','blog','us-exams','us-score-prediction','current-affairs','examhome','syllabus','exam-dates']

    // QA FIX #4: remember which tab to open and the selected plan for the auth screen.
    if (target === 'auth') {
      const plan = opts?.plan || null
      setAuthCtx({ mode: opts?.mode || (plan ? 'signup' : 'login'), plan })
      try {
        if (plan) sessionStorage.setItem('selectedStudyPlan', JSON.stringify(plan))
        else sessionStorage.removeItem('selectedStudyPlan')
      } catch {}
    }

    // When user clicks "Sign In" from us-exams, preserve that context so
    // they return to the US Exams page (not the generic dashboard) after login.
    if (target === 'auth' && !user && page === 'us-exams') {
      _savePendingNav('us-exams', null, 'us')
    }


    if (!user && !publicList.includes(target)) {
      const region = (page === 'us-exams' || (examId && examId.startsWith('sat_'))) ? 'us' : 'in'
      _savePendingNav(target, examId, region)
      // QA FIX #2: explain why the user is on the login page (was a silent redirect).
      const label = PROTECTED_LABELS[target]
      setAuthCtx({ mode: 'login', notice: `Please log in or sign up to access ${label || 'this page'}.` })
      window.scrollTo({ top: 0, behavior: 'instant' })
      setPage('auth')
      return
    }
    if (target === 'mocktest' && !guardTrial()) return

    // Dashboard inner tabs reached from other pages (e.g. Practice sidebar)
    const DASH_TABS = { results:'performance', planner:'studyplan', studyplan:'studyplan',
                        subscriptions:'subscriptions', profile:'profile', settings:'settings',
                        explore:'explore', billing:'billing',
                        performance:'performance', prediction:'prediction' }
    // Super-admin never lands on the student dashboard
    if (isAdminRole && (target === 'dashboard' || DASH_TABS[target])) {   // admins live in the admin panel
      setPage('admin'); window.scrollTo(0, 0); return
    }

    if (DASH_TABS[target]) {
      setDashTab(DASH_TABS[target]); setPage('dashboard'); window.scrollTo(0, 0); return
    }
    if (target === 'dashboard') { setDashTab('home') }

    if (target === 'mocktest') {
      if (user) {
        setStartMode('mock')
        setStartExamId(examId || '')
        setPage('examhome')
      } else {
        setPage('auth')
      }
      window.scrollTo(0, 0)
      return
    }
    // QA FIX #4: 'instant' — the global `scroll-behavior: smooth` otherwise animates this
    // scroll, and it gets cut short when the shorter page mounts, leaving the
    // new page (e.g. the auth screen) partially scrolled down.
    window.scrollTo({ top: 0, behavior: 'instant' })
    setPage(target)
  }

  const handleAuth = (u) => {
    setUser(u)
    _saveExamRegion(u)
    _navigateOnce(u)
  }

  const handleOnboardingDone = (wizardOutput) => {
    setPlanData(wizardOutput)
    supabase.auth.getUser().then(({ data }) => {
      if (data?.user) setUser(data.user)
    })
    setPage('dashboard')
    if (isNative && !notifInitDoneRef.current) { notifInitDoneRef.current = true; initNotifications() }
  }

  const handleOnboardingSkip = () => {
    setPage('dashboard')
    if (isNative && !notifInitDoneRef.current) { notifInitDoneRef.current = true; initNotifications() }
  }

  // Pre-login category selection (first launch): store selections and proceed to auth
  const handleCategorySelectFirst = (cats) => {
    try {
      localStorage.setItem('mt-pending-cats', JSON.stringify(cats))
      localStorage.setItem('mt-cat-done', '1')
    } catch {}
    setPage('auth')
  }

  // Post-login category change: save directly to Supabase user metadata
  const handleCategorySelectChange = async (cats) => {
    try {
      const { data } = await supabase.auth.updateUser({ data: { selected_categories: cats } })
      if (data?.user) setUser(data.user)
    } catch {}
    // First-time user (chose the domain right after sign-in) → onboarding next; otherwise back to the dashboard.
    if (isNative && !user?.user_metadata?.onboarding_complete) { setPage('onboarding'); return }
    setDashTab('home')
    setPage('dashboard')
  }

  const startTest  = (data) => { if (!guardTrial()) return; setResumeState(null); setResultFromPage(page); setTestData(data); setPage('exam') }
  const resumeTest = () => {
    if (!guardTrial()) return
    try {
      const base = localStorage.getItem('mt-inprogress')
      if (!base) return
      const baseData = JSON.parse(base)
      const stateStr = localStorage.getItem('mt-inprogress-state')
      const state = stateStr ? JSON.parse(stateStr) : {}
      setTestData(baseData.testData)
      setResumeState({ answers: state.answers || {}, activeSection: state.activeSection || null, secsLeft: state.secsLeft || null })
      setResultFromPage('dashboard')
      setPage('exam')
    } catch {}
  }
  const showResult = async (data) => {
    setResultData(data)
    setPage('result')
    if (user) {
      try {
        const payload = {
          student_id:    user.id,
          exam:          data.exam          || 'bank_clerk_prelims',
          total_score:   Number(data.score         || 0),
          max_score:     Number(data.max_score      || 0),
          percentage:    Number(data.percentage     || 0),
          correct_count: Number(data.correct_count  || 0),
          wrong_count:   Number(data.wrong_count    || 0),
          skipped_count: Number(data.skipped_count  || 0),
          section_scores: data.section_stats || {},
          topic_scores:   {},
          weak_topics:    data.weak_topics   || [],
          strong_topics:  data.strong_topics || [],
          ai_feedback:    data.ai_feedback   || '',
          exam_readiness: Number(data.exam_readiness || 0),
          test_id_str:    data.test_id       || '',
          result_json:    data,               // full result for re-opening later
        }
        // (falls back to saving without result_json when the DB lacks that column — see src/data/userData.js)
        const { error } = await insertResult(payload)
        if (error) console.error('Save result error:', error.message)
        else if (import.meta.env.DEV) console.log('✓ Result saved:', data.exam)
      } catch(e) {
        console.error('Save result exception:', e.message)
      }
    }
  }

  // Re-open a previously saved attempt (review mode) from history
  const openSavedResult = (row) => {
    const full = row?.result_json
    if (full && typeof full === 'object') {
      setResultData(full)
    } else {
      // Old attempts saved before result_json existed — show summary only
      setResultData({
        exam: row.exam, score: row.total_score, max_score: row.max_score,
        percentage: row.percentage, correct_count: row.correct_count,
        wrong_count: row.wrong_count, skipped_count: row.skipped_count,
        weak_topics: row.weak_topics || [], strong_topics: row.strong_topics || [],
        ai_feedback: row.ai_feedback || '', exam_readiness: row.exam_readiness || 0,
        question_results: [], _noDetail: true,
      })
    }
    setResultFromPage(page)
    window.scrollTo(0, 0)
    setPage('result')
  }

  const goHome = () => { setTestData(null); setResultData(null); setResumeState(null); setPage('dashboard') }

  const userName = user?.user_metadata?.full_name
    || user?.email?.split('@')[0] || 'Student'

  const isPublic = PUBLIC_PAGES.includes(page)

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <div className="text-center">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center mx-auto mb-3" style={{background:'#F06535'}}>
            <span className="text-white font-bold text-sm">MT</span>
          </div>
          <div className="w-6 h-6 border-2 border-t-transparent rounded-full animate-spin mx-auto" style={{borderColor:'#F06535',borderTopColor:'transparent'}}></div>
        </div>
      </div>
    )
  }

  // Admin created by the super admin still on the TEMPORARY password → must set a permanent one first.
  // (Flag lives in Supabase app_metadata, which only the admin access server can change.)
  if (user && mustChangePw) {   // decided by the admin server (current), not the stored session
    return (
      <Suspense fallback={null}>
        <SetPasswordScreen user={user} onLogout={handleLogout}
          onDone={() => { setMustChangePw(false); toast('Password saved — welcome!', 'success') }}/>
      </Suspense>
    )
  }

  const appEnv = import.meta.env.VITE_APP_ENV

  const showEnvBanner = !!appEnv && appEnv !== 'production'

  return (
    // --env-banner-h: height of the dev/staging banner (0 in production). Full-screen layouts such as the
    // admin panel subtract it, so banner + layout = exactly one screen (no extra window scrollbar).
    <div className="min-h-screen flex flex-col dark:bg-gray-900 dark:text-gray-100" style={{ '--env-banner-h': showEnvBanner ? '22px' : '0px' }}>

      {/* Staging environment banner — only visible on non-production builds */}
      {showEnvBanner && (
        <div style={{ background: appEnv === 'staging' ? '#7c3aed' : '#1d4ed8', color: '#fff', textAlign: 'center', fontSize: 12, fontWeight: 700, padding: '4px 16px', height: 22, lineHeight: '14px', boxSizing: 'border-box', overflow: 'hidden', whiteSpace: 'nowrap', letterSpacing: '.05em', zIndex: 9998, position: 'relative' }}>
          {appEnv === 'staging' ? '⚠ STAGING BUILD — not for public use' : 'DEV BUILD — localhost'}
        </div>
      )}

      {/* Idle warning banner */}
      {idleWarning && user && (
        <div className="fixed top-0 left-0 right-0 z-[100] bg-amber-500 text-white px-5 py-3 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-3">
            <span className="text-lg">⏱</span>
            <span className="text-sm font-semibold">
              You've been inactive for a while. You'll be logged out in 60 seconds to keep your account secure.
            </span>
          </div>
          <button onClick={resetIdleTimer}
            className="flex-shrink-0 bg-white text-amber-600 text-sm font-bold px-4 py-1.5 rounded-lg hover:bg-amber-50 transition-colors ml-4">
            Stay Logged In
          </button>
        </div>
      )}


      {!isNative && isPublic && page !== 'auth' && page !== 'us-exams' && !page.startsWith('exams') && page !== 'cutoffs' && page !== 'papers' && (
        <Navbar currentPage={page} onNav={nav} user={user} onLogout={handleLogout} userRole={userRole} darkMode={darkMode} onToggleDark={toggleDark} />
      )}

      <main className="flex-1">
        <Suspense fallback={
          <div className="flex items-center justify-center py-32">
            <div className="w-8 h-8 border-4 rounded-full animate-spin"
              style={{ borderColor:'#fed7c2', borderTopColor:'#F06535' }}/>
          </div>
        }>
        {LANDING_TABS.includes(page) && <LandingPage key={page} onNav={nav} initialTab={page} />}
        {page === 'courses'        && <CoursesPage        onNav={nav} />}
        {page === 'contact'        && <ContactPage />}
        {page === 'privacy'        && <PrivacyPage />}
        {page === 'terms'          && <TermsPage />}
        {page === 'refund'         && <RefundPage />}
        {page === 'disclaimer'     && <DisclaimerPage />}
        {page === 'cookies'        && <CookiesPage />}
        {page === 'cutoffs'        && <CutoffsPage onNav={nav} user={user} onLogout={handleLogout} />}
        {page === 'papers'         && <PreviousPapersPage onNav={nav} user={user} onLogout={handleLogout} isNative={isNative} />}
        {page === 'exams'              && <ExamsPage onNav={nav} isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-banking'     && <ExamsPage onNav={nav} category="banking"     isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-insurance'   && <ExamsPage onNav={nav} category="insurance"   isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-ssc'         && <ExamsPage onNav={nav} category="ssc"         isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-railway'     && <ExamsPage onNav={nav} category="railway"     isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-engineering' && <ExamsPage onNav={nav} category="engineering" isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'exams-medical'     && <ExamsPage onNav={nav} category="medical"     isAdmin={userRole === 'super_admin'} user={user} onLogout={handleLogout} />}
        {page === 'blog'              && <BlogPage onNav={nav} />}
        {page === 'us-exams'          && <USExamsPage onNav={nav} user={user} onLogout={handleLogout} />}
        {page === 'current-affairs'   && <CurrentAffairsPage onNav={nav} />}
        {page === 'syllabus'          && <SyllabusPage onNav={nav} />}
        {page === 'exam-dates'        && <ExamDatesPage onNav={nav} />}
        {/* QA FIX #4: pass the tab, selected plan and redirect message to the auth screen. */}
        {page === 'auth' && !user  && <AuthScreen onAuth={handleAuth} onBack={() => setPage('home')} onNav={nav}
                                        initialMode={authCtx.mode} selectedPlan={authCtx.plan} notice={authCtx.notice} />}
        {page === 'onboarding' && isNative && user && (
          <OnboardingWizard
            user={user}
            onDone={handleOnboardingDone}
            onSkip={handleOnboardingSkip}
          />
        )}
        {/* isChanging only when the account already has categories: a first-time signed-in user gets the
            first-time wording ("Continue →"), changing from Profile gets "Save Changes". */}
        {page === 'category-select' && isNative && (
          <div style={{position:'fixed',inset:0,zIndex:9999,overflowY:'auto',WebkitOverflowScrolling:'touch'}}>
            <CategorySelectionPage
              initialCategories={user?.user_metadata?.selected_categories || []}
              isChanging={!!user && (user.user_metadata?.selected_categories || []).length > 0}
              onContinue={user ? handleCategorySelectChange : handleCategorySelectFirst}
            />
          </div>
        )}
        {page === 'reset-password' && <ResetPasswordPage onBack={() => setPage('auth')} />}
        {page === 'payment'        && (
          <PaymentComingSoon
            plan={paymentPlan || 'intermediate'}
            onBack={() => setPage('dashboard')}
          />
        )}
        {page === 'dashboard' && !isAdminRole && (
          <Dashboard
            user={user}
            isAdmin={false}
            planData={planData}
            initialTab={dashTab}
            examRegion={user?.user_metadata?.exam_region || 'in'}
            onStartTest={(mode, examId) => {
              if (!guardTrial()) return
              if (mode === 'mock') {
                try { sessionStorage.setItem('mt-hs-only-tab', 'mock') } catch {}
              }
              setStartMode(mode || 'mock')
              setStartExamId(examId || '')
              setPage('examhome')
            }}
            onLogout={handleLogout}
            onNav={nav}
            onOpenResult={openSavedResult}
            onTabChange={setDashTab}
            onResumeTest={resumeTest}
            darkMode={darkMode}                          // UI: header dark-mode switch
            onToggleDark={toggleDark}
          />
        )}
        {page === 'practice'       && (
          <PracticePage
            user={user}
            isAdmin={userRole === 'super_admin'}
            onStartTest={(mode, examId) => {
              if (!guardTrial()) return
              setStartMode(mode || 'mock')
              setStartExamId(examId || '')
              setPage('examhome')
            }}
            onLogout={handleLogout}
            onNav={nav}
          />
        )}
        {page === 'topic-practice' && (
          <TopicPractice
            onBack={() => setPage('dashboard')}
            onStartTest={(mode, engineKey, options) => {
              if (!guardTrial()) return
              setStartMode('topic')
              setStartExamId(engineKey || '')
              setPage('examhome')
            }}
            studentScores={studentScores}
            isNative={isNative}
          />
        )}
        {page === 'examhome'       && (
          <HomeScreen
            studentName={userName}
            user={user}
            onStart={startTest}
            onBack={() => setPage('dashboard')}
            onNav={nav}
            onLogout={handleLogout}
            startMode={startMode}
            startExamId={startExamId}
          />
        )}
        {page === 'exam'           && (
          <ExamScreen
            testData={testData}
            studentName={userName}
            onResult={showResult}
            onExit={goHome}
            onExitToHistory={() => { setTestData(null); setResultData(null); setResumeState(null); setDashTab('performance'); setPage('dashboard') }}
            resumeState={resumeState}
          />
        )}
        {page === 'result'         && (() => {
          // Route based on the exam type in the result, not the user's region setting.
          // This ensures any user can see the correct result screen for any exam they take.
          const isUSExamResult = resultData?.exam?.startsWith('sat') || resultData?.exam?.startsWith('act')
          return isUSExamResult
            ? <USResultScreen
                result={resultData}
                studentName={userName}
                onRetry={() => setPage('examhome')}
                onHome={() => setPage('us-exams')}
                onStartTest={startTest}
                user={user}
              />
            : <ResultScreen
                result={resultData}
                studentName={userName}
                onRetry={() => setPage('examhome')}
                onHome={user?.user_metadata?.exam_region === 'us' ? () => setPage('us-exams') : () => setPage(resultFromPage || 'dashboard')}
                onViewHistory={() => { setResultData(null); setDashTab('performance'); setPage('dashboard') }}
                onStartTest={startTest}
                user={user}
              />
        })()}
        {page === 'admin'          && authChecked && (!user || roleLoaded) && (isAdminRole
          ? <AdminPage onBack={() => setPage('dashboard')} onLogout={handleLogout}
              access={{ role: userRole, domains: adminDomains, email: user?.email }} />
          : (() => {
              // Not logged in → save 'admin' as pending nav so post-login routing lands here
              // Logged-in non-admin → redirect to dashboard
              nav(!user ? 'admin' : 'dashboard'); return null
            })()
        )}
		{page === 'how-prediction-works' && <PredictionExplainer user={user} onNav={nav} />}
        {page === 'us-score-prediction' && <USPredictionExplainer />}
        {/* QA FIX #2: 'refund', 'disclaimer', 'cookies', 'syllabus', 'exam-dates' added so the
            404 page no longer renders underneath those pages. */}
        {![
          ...LANDING_TABS,
          'courses','contact','privacy','terms','refund','disclaimer','cookies','cutoffs','papers',
          'exams','exams-banking','exams-insurance','exams-ssc','exams-railway','exams-engineering','exams-medical',
          'blog',
          'auth','onboarding','reset-password','payment','dashboard','practice','topic-practice','examhome','exam',
          'result','admin','how-prediction-works','us-exams','us-score-prediction','current-affairs',
          'syllabus','exam-dates','refund','disclaimer','cookies','category-select',
        ].includes(page) && <NotFoundPage onNav={nav} />}
        </Suspense>
      </main>

      {!isNative && isPublic && page !== 'auth' && page !== 'dashboard' && !page.startsWith('exams') && page !== 'cutoffs' && page !== 'papers' && <Footer onNav={nav} />}
      {!isNative && <CookieConsent />}
      <ToastHost />
      {!isNative && <InstallPrompt />}

      {/* ── First-time welcome guide (new web accounts): how to use MockTest + required mobile number ── */}
      {user && page === 'dashboard' && !welcomeClosed && shouldShowWelcome(user, { isNative }) && (
        <Suspense fallback={null}>
          <WelcomeGuide user={user} onDone={(u) => { setWelcomeClosed(true); if (u) setUser(u) }} />
        </Suspense>
      )}

      {/* ── Profile completion popup — only on dashboard, never over onboarding/auth ── */}
      {showProfilePopup && user && page === 'dashboard' && (
        <ProfileCompletePopup
          user={user}
          onClose={() => {
            setShowProfilePopup(false)
            try { localStorage.setItem('profilePopupDismissed_' + user.id, '1') } catch {}
            setPage('dashboard')
          }}
          onComplete={() => {
            setShowProfilePopup(false)
            try { localStorage.setItem('profilePopupDismissed_' + user.id, '1') } catch {}
            setPage('dashboard')
            window.scrollTo(0, 0)
            setTimeout(() => window.dispatchEvent(new CustomEvent('mt:switch-tab', { detail: { tab: 'profile' } })), 50)
          }}
        />
      )}

      {/* ── Floating WhatsApp button — web only, landing/public pages only ── */}
      {!user && !isNative && <>

      <style>{`
        .wa-float-text{display:inline}
        @media(max-width:640px){
          .wa-float{padding:13px!important;border-radius:50%!important}
          .wa-float-text{display:none!important}
        }
        @media(prefers-reduced-motion:reduce){
          .wa-float{transition:none!important}
        }
      `}</style>
      <a
        href="https://wa.me/919490284208"
        target="_blank"
        rel="noopener noreferrer"
        className="wa-float"
        style={{
          position:'fixed', bottom:'max(24px, calc(env(safe-area-inset-bottom, 0px) + 16px))', right:24, zIndex:9999,
          display:'flex', alignItems:'center', gap:10,
          background:'#25D366', color:'#fff',
          borderRadius:999, padding:'12px 20px 12px 14px',
          boxShadow:'0 4px 20px rgba(37,211,102,.45)',
          textDecoration:'none', fontFamily:"'Poppins','Inter',sans-serif",
          fontSize:15, fontWeight:700, letterSpacing:'.01em',
          transition:'transform .2s, box-shadow .2s',
        }}
        onMouseOver={e => { e.currentTarget.style.transform='scale(1.05)'; e.currentTarget.style.boxShadow='0 6px 28px rgba(37,211,102,.55)' }}
        onMouseOut={e => { e.currentTarget.style.transform='scale(1)'; e.currentTarget.style.boxShadow='0 4px 20px rgba(37,211,102,.45)' }}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="#fff">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
        </svg>
        <span className="wa-float-text">WhatsApp</span>
      </a>
      </>}
    </div>
  )
}

/* ── Profile Completion Popup ── */
const PROFILE_FIELDS = [
  { key: 'full_name',    label: 'Full Name' },
  { key: 'phone',        label: 'Mobile Number', altKey: 'mobile' },
  { key: 'dob',          label: 'Date of Birth' },
  { key: 'gender',       label: 'Gender' },
  { key: 'category',     label: 'Category' },
  { key: 'target_exam',  label: 'Target Exam' },
  { key: 'level',        label: 'Prep Level' },
  { key: 'state',        label: 'State' },
]

function ProfileCompletePopup({ user, onClose, onComplete }) {
  const m = user?.user_metadata || {}
  const missing = PROFILE_FIELDS.filter(f => !(m[f.key] || (f.altKey && m[f.altKey])))
  const filled  = PROFILE_FIELDS.length - missing.length
  const pct     = Math.round((filled / PROFILE_FIELDS.length) * 100)

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 10000,
      background: 'rgba(0,0,0,.60)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      // Promote to its own GPU compositing layer so the WebView does not repaint
      // the native Android status bar when the semi-transparent backdrop renders.
      transform: 'translateZ(0)', willChange: 'transform',
    }}>
      <div style={{
        background: '#fff', borderRadius: 20, padding: '32px 28px', maxWidth: 420, width: '100%',
        boxShadow: '0 20px 60px rgba(0,0,0,.18)', textAlign: 'center',
        fontFamily: "'Poppins','Inter','Segoe UI',system-ui,sans-serif",
      }}>
        {/* Progress ring */}
        <div style={{ position: 'relative', width: 88, height: 88, margin: '0 auto 20px' }}>
          <svg width="88" height="88" viewBox="0 0 88 88" style={{ transform: 'rotate(-90deg)' }}>
            <circle cx="44" cy="44" r="36" fill="none" stroke="#f3f4f6" strokeWidth="7"/>
            <circle cx="44" cy="44" r="36" fill="none" stroke="#F06535" strokeWidth="7"
              strokeDasharray={`${2 * Math.PI * 36 * pct / 100} ${2 * Math.PI * 36 * (1 - pct / 100)}`}
              strokeLinecap="round" style={{ transition: 'stroke-dasharray .5s ease' }}/>
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <span style={{ fontSize: 18, fontWeight: 800, color: '#111' }}>{pct}%</span>
          </div>
        </div>

        <h2 style={{ fontSize: 20, fontWeight: 800, color: '#111', marginBottom: 6 }}>
          Complete your profile
        </h2>
        <p style={{ color: '#6b7280', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>
          A complete profile helps us personalise your study plan and predict your exam readiness accurately.
        </p>

        {missing.length > 0 && (
          <div style={{ background: '#fafafa', border: '1px solid #f3f4f6', borderRadius: 12, padding: '12px 16px', marginBottom: 24, textAlign: 'left' }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 8 }}>
              Missing ({missing.length})
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {missing.map(f => (
                <span key={f.key} style={{
                  background: '#fff', border: '1px solid #e5e7eb', borderRadius: 6,
                  padding: '3px 10px', fontSize: 12, color: '#374151', fontWeight: 500,
                }}>{f.label}</span>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose}
            style={{
              flex: 1, padding: '11px 16px', borderRadius: 12, border: '1px solid #e5e7eb',
              background: '#fff', color: '#6b7280', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent',
            }}
            onMouseOver={e => e.currentTarget.style.background='#f9fafb'}
            onMouseOut={e => e.currentTarget.style.background='#fff'}>
            Skip for now
          </button>
          <button onClick={onComplete}
            style={{
              flex: 2, padding: '11px 16px', borderRadius: 12, border: 'none',
              background: '#F06535', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer',
              touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent',
            }}
            onMouseOver={e => e.currentTarget.style.background='#e5512f'}
            onMouseOut={e => e.currentTarget.style.background='#F06535'}>
            Complete Profile
          </button>
        </div>
      </div>
    </div>
  )
}
