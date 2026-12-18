import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  AlertTriangle, Archive, ArrowRight, Bell, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronRight, Clock3, GraduationCap, LayoutDashboard, Monitor, Moon, Sun, ListChecks, LogOut, Menu, Play, Plus, QrCode, Search, Share2, Pencil, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Users, WifiOff, X,
} from 'lucide-react';
import { API_BASE, apiRequest, formatCountdown } from '../api';
import ClassSetupWizard from './ClassSetupWizard';
import LecturerSettings from './LecturerSettings';
import Modal from './Modal';
import BulkMarkModal from './BulkMarkModal';
import DeleteCourseModal from './DeleteCourseModal';
import AtRiskPanel from './AtRiskPanel';
import { formatRate, rateTone, zambiaDateKey } from '../utils/format';
import StatCard from './StatCard';
import AttendanceChart from './AttendanceChart';
import ArchivesPanel from './ArchivesPanel';
import DashboardDetailModal from './DashboardDetailModal';
import { disableLecturerNotifications } from '../notifications/push';
import AlertToasts from './AlertToasts';
import AlertSettings from './AlertSettings';
import { describeAlert, getAlertPrefs, saveAlertPrefs, showSilentSystemAlert } from '../utils/liveAlerts';
import { getThemePreference, onThemeChange, setThemePreference } from '../utils/theme';

const navItems = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'courses', label: 'My courses', icon: BookOpen },
  { id: 'live-classroom', label: 'Live session', icon: Users },
  { id: 'at-risk', label: 'Needs attention', icon: AlertTriangle },
  { id: 'recent-sessions', label: 'Session archives', icon: Archive },
  { id: 'attendance-overview', label: 'Attendance insights', icon: ChartNoAxesCombined },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const accents = ['var(--course-accent-1)', 'var(--course-accent-2)', 'var(--course-accent-3)', 'var(--course-accent-4)'];
const OFFLINE_MARKS_STORAGE_KEY = 'zeddemoc_pending_manual_marks';

export default function LecturerDashboard({ token, lecturer, onLogout }) {
  const offlineMarksStorageKey = OFFLINE_MARKS_STORAGE_KEY + '_' + lecturer.id;
  const [overview, setOverview] = useState(null);
  const [classes, setClasses] = useState([]);
  const [archives, setArchives] = useState([]);
  const [activeSession, setActiveSession] = useState(() => {
    try {
      const cached = localStorage.getItem('zeddemoc_active_session');
      return cached ? JSON.parse(cached) : null;
    } catch { return null; }
  });
  const [liveRecords, setLiveRecords] = useState([]);
  const [liveAlertsConnected, setLiveAlertsConnected] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [rangeDays, setRangeDays] = useState(7);
  const rangeDaysRef = useRef(rangeDays);
  rangeDaysRef.current = rangeDays;
  const [query, setQuery] = useState('');
  const [sortByYear, setSortByYear] = useState(false);
  const [activeSection, setActiveSection] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [showWizard, setShowWizard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [theme, setTheme] = useState(getThemePreference);
  useEffect(() => onThemeChange(setTheme), []);
  const [geofenceRadius, setGeofenceRadius] = useState(100);
  const [sessionDuration, setSessionDuration] = useState(120);
  const [editingClass, setEditingClass] = useState(null);
  const [showSessionPicker, setShowSessionPicker] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [alertPrefs, setAlertPrefs] = useState(getAlertPrefs);
  const alertPrefsRef = useRef(alertPrefs);
  const [toasts, setToasts] = useState([]);
  const [recentAlerts, setRecentAlerts] = useState([]);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [dashboardDetail, setDashboardDetail] = useState(null);
  const [historySessions, setHistorySessions] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [selectedHistoryDate, setSelectedHistoryDate] = useState(() => zambiaDateKey());
  const [courseMetrics, setCourseMetrics] = useState(null);
  const [deletingCourse, setDeletingCourse] = useState(null);
  const [showBulkMark, setShowBulkMark] = useState(false);
  const historyRequestRef = useRef(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [offlineStudentId, setOfflineStudentId] = useState('');
  const [offlineFullName, setOfflineFullName] = useState('');
  const [offlineStatus, setOfflineStatus] = useState('ATTENDED');
  const [pendingOfflineMarks, setPendingOfflineMarks] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(offlineMarksStorageKey) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  });
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [isSyncingOfflineMarks, setIsSyncingOfflineMarks] = useState(false);
  const [isSavingOfflineMark, setIsSavingOfflineMark] = useState(false);
  const offlineMarkSyncRef = useRef(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiCourseId, setAiCourseId] = useState('');
  const [aiResponse, setAiResponse] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);

  const today = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lusaka',
  }).format(new Date());

  async function refreshDashboard(days = rangeDays) {
    try {
      const [overviewData, archiveData, activeData] = await Promise.all([
        apiRequest(`/classes/overview?days=${days}`, {}, token),
        apiRequest('/sessions/archives/list', {}, token),
        apiRequest('/sessions/active', {}, token),
      ]);
      setOverview(overviewData);
      setClasses(overviewData.classes || []);
      setArchives(archiveData.archives || []);
      localStorage.setItem('zeddemoc_overview', JSON.stringify(overviewData));

      if (activeData.session && activeData.remainingSeconds > 0) {
        setActiveSession(activeData.session);
        setLiveRecords(activeData.session.records || []);
        setRemainingSeconds(activeData.remainingSeconds);
        localStorage.setItem('zeddemoc_active_session', JSON.stringify(activeData.session));
      } else {
        setActiveSession(null);
        setLiveRecords([]);
        localStorage.removeItem('zeddemoc_active_session');
      }
      setError('');
    } catch (err) {
      try {
        const cached = localStorage.getItem('zeddemoc_overview');
        if (cached) {
          const data = JSON.parse(cached);
          setOverview(data);
          setClasses(data.classes || []);
          setStatusMsg('Offline mode: showing the latest saved dashboard data.');
        } else {
          setError(err.message);
        }
      } catch {
        setError(err.message);
      }
    }
  }

  useEffect(() => {
    refreshDashboard(7);
  }, [token]);

  useEffect(() => {
    const socketOrigin = new URL(API_BASE, window.location.origin).origin;
    const socket = io(socketOrigin, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });

    // Silent alerts: a visual pop-up while the dashboard is in view, a silent system
    // notification while it is hidden (if allowed). Nothing here ever plays a sound.
    function handleAttendanceAlert(type) {
      return (event) => {
        if (!event?.studentName || !event?.sessionId) return;
        const alert = { ...event, type, key: `${type}-${event.sessionId}-${event.studentId}-${Date.now()}` };
        setRecentAlerts((list) => [alert, ...list].slice(0, 30));
        setUnreadAlerts((count) => count + 1);
        const prefs = alertPrefsRef.current;
        if (document.hidden && prefs.background) showSilentSystemAlert(alert);
        else if (prefs.popups) setToasts((list) => [...list, alert].slice(-4));
        refreshDashboard(rangeDaysRef.current);
      };
    }
    const handleCheckIn = handleAttendanceAlert('checked-in');
    const handleCheckOut = handleAttendanceAlert('checked-out');

    function handleConnect() {
      setLiveAlertsConnected(true);
      refreshDashboard(rangeDaysRef.current);
    }

    socket.on('connect', handleConnect);
    socket.on('disconnect', () => setLiveAlertsConnected(false));
    socket.on('connect_error', () => setLiveAlertsConnected(false));
    socket.on('attendance:checked-in', handleCheckIn);
    socket.on('attendance:checked-out', handleCheckOut);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('attendance:checked-in', handleCheckIn);
      socket.off('attendance:checked-out', handleCheckOut);
      socket.disconnect();
    };
  }, [token]);

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      flushPendingOfflineMarks();
    }
    function handleOffline() {
      setIsOnline(false);
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setIsOnline(navigator.onLine);
    if (navigator.onLine) flushPendingOfflineMarks();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [token, rangeDays]);

  useEffect(() => {
    if (!activeSession) return undefined;

    const tick = () => {
      const seconds = Math.max(0, Math.floor((new Date(activeSession.expiresAt).getTime() - Date.now()) / 1000));
      setRemainingSeconds(seconds);
      if (seconds === 0) {
        localStorage.removeItem('zeddemoc_active_session');
        refreshDashboard(rangeDays);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    const poll = setInterval(async () => {
      try {
        const data = await apiRequest(`/sessions/${activeSession.id}/live`, {}, token);
        setLiveRecords(data.session.records || []);
        setRemainingSeconds(data.remainingSeconds);
        if (!data.session.isActive || data.remainingSeconds <= 0) refreshDashboard(rangeDays);
      } catch {
        // Keep the locally calculated expiry countdown while offline.
      }
    }, 5000);

    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [activeSession?.id, token, rangeDays]);

  const visibleClasses = useMemo(() => {
    return [...classes]
      .filter((course) => `${course.courseName} ${course.className} ${course.yearOfStudy}`.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => sortByYear
        ? a.yearOfStudy - b.yearOfStudy
        : a.courseName.localeCompare(b.courseName));
  }, [classes, query, sortByYear]);

  const liveRecordsWithPending = useMemo(() => {
    const forSession = pendingOfflineMarks.filter((mark) => activeSession && mark.sessionId === activeSession.id);
    const latestByStudent = new Map();
    forSession.forEach((mark) => latestByStudent.set(mark.studentId, mark));
    const knownStudentIds = new Set();
    const merged = liveRecords.map((record) => {
      const studentId = record.student?.studentId || '';
      knownStudentIds.add(studentId);
      const pending = latestByStudent.get(studentId);
      return pending ? { ...record, status: pending.status, manualLecturerEdit: true, pendingSync: true } : record;
    });
    for (const mark of latestByStudent.values()) {
      if (knownStudentIds.has(mark.studentId)) continue;
      merged.push({
        id: 'pending-' + mark.clientId,
        student: { studentId: mark.studentId, fullName: mark.fullName },
        status: mark.status,
        checkInTime: mark.queuedAt,
        totalMinutesInRange: mark.status === 'ATTENDED' ? sessionDuration : 0,
        minutesOutOfRange: 0,
        manualLecturerEdit: true,
        pendingSync: true,
      });
    }
    return merged;
  }, [activeSession?.id, liveRecords, pendingOfflineMarks, sessionDuration]);

  const historyCheckIns = useMemo(() => historySessions
    .flatMap((session) => session.records.map((record) => ({ ...record, session })))
    .sort((a, b) => new Date(b.checkInTime) - new Date(a.checkInTime)), [historySessions]);
  const summary = overview?.summary || {};
  // First load only: show placeholders until data (or an error) arrives.
  const dashLoading = !overview && !error;
  const chartDays = overview?.attendanceByDay || [];

  function visitSection(id) {
    setActiveSection(id);
    setMenuOpen(false);
    if (id === 'settings') {
      setShowSettings(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const wasInSettings = showSettings;
    setShowSettings(false);
    const scrollToTarget = () => {
      if (id === 'overview') window.scrollTo({ top: 0, behavior: 'smooth' });
      else document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    // The dashboard sections must be on screen again before we can scroll to them.
    if (wasInSettings) setTimeout(scrollToTarget, 60);
    else scrollToTarget();
  }

  useEffect(() => {
    let cancelled = false;
    apiRequest('/settings', {}, token)
      .then((data) => {
        if (cancelled) return;
        setGeofenceRadius(data.geofenceRadiusMeters);
        if (data.sessionDurationMinutes) setSessionDuration(data.sessionDurationMinutes);
      })
      .catch(() => { /* keep the 100m / 120-minute defaults if settings can't load */ });
    return () => { cancelled = true; };
  }, [token]);

  function handleStartSession(course) {
    setError('');
    setStatusMsg(`Getting classroom location for the ${geofenceRadius}m attendance boundary…`);
    if (!navigator.geolocation) {
      setError('Location services are not available in this browser.');
      setStatusMsg('');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const data = await apiRequest('/sessions/start', {
            method: 'POST',
            body: JSON.stringify({
              classId: course.id,
              centerLat: position.coords.latitude,
              centerLng: position.coords.longitude,
              clientOrigin: window.location.origin,
            }),
          }, token);
          setActiveSession(data.session);
          setLiveRecords([]);
          setRemainingSeconds(Math.max(0, Math.floor((new Date(data.session.expiresAt).getTime() - Date.now()) / 1000)) || sessionDuration * 60);
          localStorage.setItem('zeddemoc_active_session', JSON.stringify(data.session));
          setShowSessionPicker(false);
          setShowQrModal(true);
          setStatusMsg(`Live session started for ${course.courseName}.`);
          refreshDashboard(rangeDays);
        } catch (err) {
          setError(err.message);
          setStatusMsg('');
        }
      },
      () => {
        setError('Location permission is required to set the classroom geofence.');
        setStatusMsg('');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function handleCancelSession() {
    if (!activeSession || !window.confirm('Cancel this active class session?')) return;
    try {
      const result = await apiRequest(`/sessions/${activeSession.id}/cancel`, { method: 'DELETE' }, token);
      setStatusMsg(result.message);
      setShowQrModal(false);
      await refreshDashboard(rangeDays);
    } catch (err) { setError(err.message); }
  }

  async function handleEndSession() {
    if (!activeSession || !window.confirm('End this session and create its attendance archive?')) return;
    try {
      const result = await apiRequest(`/sessions/${activeSession.id}/end`, { method: 'POST' }, token);
      setStatusMsg(`Session archived: ${result.archive?.fileName || 'complete'}`);
      setShowQrModal(false);
      await refreshDashboard(rangeDays);
    } catch (err) { setError(err.message); }
  }

  function readPendingOfflineMarks() {
    try {
      const saved = JSON.parse(localStorage.getItem(offlineMarksStorageKey) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  }

  function persistPendingOfflineMarks(queue) {
    localStorage.setItem(offlineMarksStorageKey, JSON.stringify(queue));
    setPendingOfflineMarks(queue);
  }

  function queueOfflineMark(mark) {
    const queue = readPendingOfflineMarks();
    if (queue.length >= 500) throw new Error('This device has 500 unsynced attendance changes. Reconnect and sync before adding more.');
    const queuedMark = {
      ...mark,
      clientId: Date.now() + '-' + Math.random().toString(36).slice(2),
      queuedAt: new Date().toISOString(),
    };
    persistPendingOfflineMarks([...queue, queuedMark]);
    return queuedMark;
  }

  async function flushPendingOfflineMarks() {
    if (!navigator.onLine || offlineMarkSyncRef.current) return;
    const firstQueue = readPendingOfflineMarks();
    if (firstQueue.length === 0) {
      setPendingOfflineMarks([]);
      return;
    }

    offlineMarkSyncRef.current = true;
    setIsSyncingOfflineMarks(true);
    let syncedCount = 0;
    try {
      while (true) {
        const queue = readPendingOfflineMarks();
        if (queue.length === 0) break;
        const sessionId = queue[0].sessionId;
        const batch = queue.filter((mark) => mark.sessionId === sessionId);
        await apiRequest('/sessions/' + encodeURIComponent(sessionId) + '/offline-marks/sync', {
          method: 'POST',
          body: JSON.stringify({
            marks: batch.map(({ studentId, fullName, status }) => ({ studentId, fullName, status })),
          }),
        }, token);
        const syncedIds = new Set(batch.map((mark) => mark.clientId));
        persistPendingOfflineMarks(readPendingOfflineMarks().filter((mark) => !syncedIds.has(mark.clientId)));
        syncedCount += batch.length;
      }

      setError('');
      setStatusMsg(syncedCount + ' queued manual attendance change(s) synced.');
      refreshDashboard(rangeDays);
    } catch (err) {
      setError('Could not sync queued attendance changes: ' + err.message);
    } finally {
      offlineMarkSyncRef.current = false;
      setIsSyncingOfflineMarks(false);
    }
  }

  async function handleOfflineSave(event) {
    event.preventDefault();
    if (!activeSession) return;
    setError('');

    const mark = {
      sessionId: activeSession.id,
      studentId: offlineStudentId.trim(),
      fullName: offlineFullName.trim(),
      status: offlineStatus,
    };

    function clearManualForm() {
      setOfflineStudentId('');
      setOfflineFullName('');
    }

    if (!navigator.onLine) {
      try {
        queueOfflineMark(mark);
        clearManualForm();
        setStatusMsg('Attendance saved on this device. It will sync when the connection returns.');
      } catch (err) { setError(err.message); }
      return;
    }

    if (readPendingOfflineMarks().length > 0) {
      await flushPendingOfflineMarks();
      if (readPendingOfflineMarks().length > 0) {
        try {
          queueOfflineMark(mark);
          clearManualForm();
          setStatusMsg('Attendance queued behind earlier changes and will sync when they finish.');
        } catch (err) { setError(err.message); }
        return;
      }
    }

    setIsSavingOfflineMark(true);
    try {
      await apiRequest('/sessions/' + encodeURIComponent(activeSession.id) + '/offline-mark', {
        method: 'POST',
        body: JSON.stringify({ studentId: mark.studentId, fullName: mark.fullName, status: mark.status }),
      }, token);
      clearManualForm();
      setStatusMsg('Manual attendance record saved.');
      try {
        const data = await apiRequest('/sessions/' + encodeURIComponent(activeSession.id) + '/live', {}, token);
        setLiveRecords(data.session.records || []);
      } catch { /* The saved record will appear on the next live refresh. */ }
      refreshDashboard(rangeDays);
    } catch (err) {
      if (err.message.startsWith('Cannot reach ZEDCLASS') || !navigator.onLine) {
        setIsOnline(false);
        try {
          queueOfflineMark(mark);
          clearManualForm();
          setStatusMsg('Attendance saved on this device. It will sync when the connection returns.');
        } catch (queueError) { setError(queueError.message); }
      } else {
        setError(err.message);
      }
    } finally {
      setIsSavingOfflineMark(false);
    }
  }

  async function handleAskAi(prompt = aiPrompt, topic = null, classId = aiCourseId) {
    if (!prompt.trim()) return;
    setAiLoading(true);
    setError('');
    try {
      const data = await apiRequest('/ai/query', {
        method: 'POST',
        body: JSON.stringify({ prompt, ...(topic ? { topic } : {}), ...(classId ? { classId } : {}) }),
      }, token);
      setAiResponse(data);
      setAiPrompt('');
    } catch (err) { setError(err.message); }
    finally { setAiLoading(false); }
  }

  function updateAlertPrefs(next) {
    alertPrefsRef.current = next;
    setAlertPrefs(next);
    saveAlertPrefs(next);
  }

  const dismissToast = useCallback((key) => setToasts((list) => list.filter((item) => item.key !== key)), []);

  function openNotifications() {
    setShowNotifications(true);
    setUnreadAlerts(0);
  }

  async function handleDashboardLogout() {
    try {
      await disableLecturerNotifications(token, lecturer.id);
    } catch {
      // Keep sign-out available if offline; the server token can be removed next time.
    }
    onLogout();
  }

  async function handleDownloadArchive(archive) {
    try {
      const response = await fetch(`${API_BASE}/sessions/archives/${archive.id}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Could not download this archive.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = archive.fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) { setError(err.message); }
  }

  function shareSession() {
    if (!activeSession) return;
    const message = encodeURIComponent(
      `ZEDCLASS attendance: ${activeSession.class.courseName} — ${activeSession.class.className}\n` +
      `Open this link from the lecture venue: ${activeSession.fallbackUrl}`,
    );
    window.open(`https://wa.me/?text=${message}`, '_blank', 'noopener,noreferrer');
  }

  async function openSessionHistory(type, date = null) {
    if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const requestId = ++historyRequestRef.current;
    if (date) setSelectedHistoryDate(date);
    setDashboardDetail({ type });
    setHistorySessions([]);
    setHistoryError('');
    setHistoryLoading(true);
    try {
      const query = date
        ? `?date=${encodeURIComponent(date)}`
        : `?days=${rangeDays}`;
      const data = await apiRequest(`/sessions/history${query}`, {}, token);
      if (requestId === historyRequestRef.current) setHistorySessions(data.sessions || []);
    } catch (err) {
      if (requestId === historyRequestRef.current) setHistoryError(err.message);
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }

  function handleStatCardClick(type) {
    if (type === 'courses') {
      visitSection('courses');
    } else if (type === 'sessions' || type === 'checkins') {
      openSessionHistory(type);
    } else {
      setDashboardDetail({ type: 'average' });
    }
  }

  function openSessionDetail(session) {
    setDashboardDetail({ type: 'session', session });
  }

  async function openCourseInsights(course, focusStudentId = null) {
    const requestId = ++historyRequestRef.current;
    setAiCourseId(course.id);
    setDashboardDetail({ type: 'course', course, focusStudentId });
    setCourseMetrics(null);
    setHistoryError('');
    setHistoryLoading(true);
    try {
      const data = await apiRequest('/classes/' + encodeURIComponent(course.id) + '/metrics', {}, token);
      if (requestId === historyRequestRef.current) setCourseMetrics(data);
    } catch (err) {
      if (requestId === historyRequestRef.current) setHistoryError(err.message);
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }
  // Bulk marks use the same sync endpoint as the offline queue, and fall back to the queue
  // when the device is offline or earlier changes are still waiting to sync.
  async function submitBulkMarks(marks) {
    if (!activeSession) throw new Error('This class session has ended.');
    const queueAll = (note) => {
      for (const mark of marks) queueOfflineMark({ ...mark, sessionId: activeSession.id });
      setStatusMsg(marks.length + ' attendance change(s) ' + note);
    };
    if (!navigator.onLine) { queueAll('saved on this device. They will sync when the connection returns.'); return; }
    if (readPendingOfflineMarks().length > 0) {
      await flushPendingOfflineMarks();
      if (readPendingOfflineMarks().length > 0) { queueAll('queued behind earlier changes.'); return; }
    }
    try {
      const result = await apiRequest('/sessions/' + encodeURIComponent(activeSession.id) + '/offline-marks/sync', {
        method: 'POST',
        body: JSON.stringify({ marks }),
      }, token);
      setStatusMsg(result.syncedCount + ' student(s) marked.');
      try {
        const data = await apiRequest('/sessions/' + encodeURIComponent(activeSession.id) + '/live', {}, token);
        setLiveRecords(data.session.records || []);
      } catch { /* picked up by the next live refresh */ }
      refreshDashboard(rangeDays);
    } catch (err) {
      if (err.message.startsWith('Cannot reach ZEDCLASS') || !navigator.onLine) {
        setIsOnline(false);
        queueAll('saved on this device. They will sync when the connection returns.');
      } else {
        throw err;
      }
    }
  }

  function openAtRiskStudent(student) {
    const course = classes.find((c) => c.id === student.classId)
      || { id: student.classId, courseName: student.courseName, className: student.className };
    openCourseInsights(course, student.id);
  }

  function handleCourseDeleted(message) {
    setDeletingCourse(null);
    setDashboardDetail(null);
    setStatusMsg(message);
    refreshDashboard(rangeDays);
  }

  const showSetupWizard = () => {
    setEditingClass(null);
    setShowWizard(true);
  };

  function showCourseEditor(course) {
    setEditingClass(course);
    setShowWizard(true);
  }

  function handleWizardComplete() {
    setShowWizard(false);
    setEditingClass(null);
    refreshDashboard(rangeDays);
  }

  return (
    <div className="workspace-app workspace-lecturer">
      <header className="workspace-topbar">
        <div className="workspace-topbar-left">
          <button type="button" className="workspace-icon-button" aria-label="Open navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}><Menu size={24} /></button>
          <button type="button" className="workspace-topbar-brand" onClick={() => visitSection('overview')} title="Return to dashboard">ZED<span>CLASS</span></button>
          <span className="workspace-crumb-chevron">/</span><strong>Workspace</strong><ChevronRight size={17} className="workspace-crumb-chevron" /><span>Overview</span>
        </div>
        <div className="workspace-topbar-right">
          <button type="button" className="workspace-date workspace-date-button" onClick={() => openSessionHistory('date', selectedHistoryDate)} aria-label="Open attendance history for a date"><CalendarDays size={20} />{today}</button>
          <span className="workspace-topbar-divider" />
          <button type="button" className="workspace-icon-button workspace-bell" aria-label={unreadAlerts ? `Notifications, ${unreadAlerts} new` : 'Notifications'} onClick={openNotifications}><Bell size={22} />{unreadAlerts > 0 && <b>{unreadAlerts > 9 ? '9+' : unreadAlerts}</b>}</button>
          <button type="button" className="workspace-logout" onClick={handleDashboardLogout}><LogOut size={17} />Log out</button>
        </div>
      </header>

      {menuOpen && <button type="button" className="workspace-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className={`workspace-sidebar ${menuOpen ? 'is-open' : ''}`} aria-hidden={!menuOpen}>
        <div className="workspace-sidebar-brand">
          <span><GraduationCap size={25} /></span><strong>ZED<span>CLASS</span></strong>
          <button type="button" className="workspace-icon-button workspace-close-menu" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X size={21} /></button>
        </div>
        <p className="workspace-sidebar-label">WORKSPACE</p>
        <nav>
          {navItems.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} className={`workspace-nav-item ${activeSection === id ? 'is-active' : ''}`} onClick={() => visitSection(id)}>
              <Icon size={21} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="workspace-sidebar-theme">
          <span>Theme</span>
          <div role="radiogroup" aria-label="Theme">
            {[['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]].map(([value, label, Icon]) => (
              <button type="button" key={value} role="radio" aria-checked={theme === value} className={theme === value ? 'is-selected' : ''} onClick={() => setThemePreference(value)}>
                <Icon size={16} /><span>{label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="workspace-sidebar-note">
          <span><ShieldCheck size={22} /></span><strong>More teaching. Less admin.</strong>
          <p>Keep every class and student accounted for.</p>
          <button type="button" onClick={showSetupWizard}>Add a course <ArrowRight size={16} /></button>
        </div>
      </aside>

      <main className="workspace-main" id="overview">
        {showWizard ? (
          <div className="workspace-wizard-wrap">
            <button type="button" className="workspace-text-button" onClick={() => { setShowWizard(false); setEditingClass(null); }}>← Back to dashboard</button>
            <ClassSetupWizard
              token={token}
              existingCount={classes.length}
              editingClass={editingClass}
              onComplete={handleWizardComplete}
            />
          </div>
        ) : showSettings ? (
          <LecturerSettings
            token={token}
            lecturer={lecturer}
            savedRadius={geofenceRadius}
            onRadiusSaved={setGeofenceRadius}
            savedDuration={sessionDuration}
            onDurationSaved={setSessionDuration}
            activeSession={activeSession}
            alertPrefs={alertPrefs}
            onAlertPrefsChange={updateAlertPrefs}
            onLogout={handleDashboardLogout}
          />
        ) : (
          <>
            <section className="workspace-hero">
              <div>
                <p className="workspace-eyebrow"><i />YOUR TEACHING, AT A GLANCE</p>
                <h1>Welcome back, {lecturer.fullName?.split(' ')[0]}.</h1>
                <p className="workspace-hero-copy">Every course, every student, every session. All in one place.</p>
              </div>
              {classes.length < 5 && <button type="button" className="workspace-primary-button" onClick={showSetupWizard}><Plus size={22} />Add course</button>}
            </section>

            {error && <div className="workspace-alert is-error" role="alert">{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={18} /></button></div>}
            {statusMsg && <div className="workspace-alert" role="status">{statusMsg}<button onClick={() => setStatusMsg('')} aria-label="Dismiss"><X size={18} /></button></div>}
            {pendingOfflineMarks.length > 0 && (
              <div className="workspace-alert" role="status">
                <span>{isSyncingOfflineMarks ? 'Syncing manual attendance changes...' : pendingOfflineMarks.length + ' manual attendance change(s) saved on this device.'}</span>
                {isOnline && <button type="button" onClick={flushPendingOfflineMarks} disabled={isSyncingOfflineMarks}>Sync now</button>}
              </div>
            )}

                        <section className="workspace-stats" aria-label="Attendance summary">
              <StatCard loading={dashLoading} icon={BookOpen} title="My courses" value={String(summary.courseCount ?? classes.length).padStart(2, '0')} note={`${summary.availableCourseSlots ?? Math.max(0, 5 - classes.length)} course slots available`} tone="blue" onClick={() => handleStatCardClick('courses')} />
              <StatCard icon={CalendarDays} loading={dashLoading} title="Sessions held" value={String(summary.sessionsHeld || 0).padStart(2, '0')} note={`During the last ${rangeDays} days`} tone="purple" onClick={() => handleStatCardClick('sessions')} />
              <StatCard icon={Users} loading={dashLoading} title="Student check-ins" value={String(summary.totalCheckIns || 0).padStart(2, '0')} note={`${summary.attended || 0} completed attendance`} tone="teal" onClick={() => handleStatCardClick('checkins')} />
              <StatCard icon={ChartNoAxesCombined} loading={dashLoading} title="Average attendance" value={String(summary.averageCheckInsPerSession ?? 0)} note="Check-ins per session" tone="amber" onClick={() => handleStatCardClick('average')} />
            </section>
<section className="workspace-section" id="courses">
              <div className="workspace-section-heading">
                <h2>My courses <span>{classes.length} / 5</span></h2>
                <div className="workspace-course-tools">
                  <label className="workspace-search"><Search size={19} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses..." aria-label="Search courses" /></label>
                  <button type="button" className="workspace-filter-button" aria-label={`Sort by ${sortByYear ? 'course name' : 'year'}`} onClick={() => setSortByYear((value) => !value)}><SlidersHorizontal size={20} /></button>
                </div>
              </div>
              <div className="workspace-course-grid">
                {dashLoading && classes.length === 0 && [0, 1].map((i) => (
                  <div className="workspace-course workspace-course-skeleton" key={`sk-${i}`} aria-hidden="true">
                    <i className="workspace-skeleton-bar is-icon" /><i className="workspace-skeleton-bar is-title" /><i className="workspace-skeleton-bar" /><i className="workspace-skeleton-bar is-short" />
                  </div>
                ))}
                {visibleClasses.map((course, index) => (
                  <article
                    className="workspace-course workspace-course-clickable"
                    style={{ '--course-accent': accents[index % accents.length] }}
                    key={course.id}
                    tabIndex={0}
                    aria-label={'Open insights for ' + course.courseName}
                    onClick={(event) => { if (!event.target.closest('button')) openCourseInsights(course); }}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        openCourseInsights(course);
                      }
                    }}
                  >
                    <div className="workspace-course-top">
                      <span className="workspace-course-icon"><BookOpen size={29} /></span>
                      <span className="workspace-course-code">Year {course.yearOfStudy}</span>
                    </div>
                    <h3>{course.courseName}</h3>
                    <p className="workspace-course-meta">{course.className}<span>•</span>Year {course.yearOfStudy}</p>
                    <div className="workspace-course-sessions">
                      <span><CalendarDays size={18} />{course._count?.sessions || 0} sessions recorded</span>
                      <span>{course.calendarYear}</span>
                    </div>
                    <div className="workspace-course-rate">
                      <span className={`workspace-rate is-${rateTone(course.attendanceRate)}`}>{formatRate(course.attendanceRate)}</span>
                      <span>{course.attendanceRate === null || course.attendanceRate === undefined
                        ? 'Attendance appears after the first finished class'
                        : `attendance · ${course.studentCount} student${course.studentCount === 1 ? '' : 's'}`}</span>
                      {course.atRiskCount > 0 && <span className="workspace-course-risk"><AlertTriangle size={14} />{course.atRiskCount} below threshold</span>}
                    </div>
                    <div className="workspace-course-footer">
                      <button type="button" aria-label={`Edit ${course.courseName}`} onClick={() => showCourseEditor(course)}><Pencil size={15} />Edit</button>
                      <button type="button" className="workspace-course-delete" aria-label={`Delete ${course.courseName}`} onClick={() => setDeletingCourse(course)}><Trash2 size={15} />Delete</button>
                      <button type="button" onClick={() => openCourseInsights(course)}>View insights <ArrowRight size={18} /></button>
                      <button type="button" onClick={() => handleStartSession(course)}>Start class <ArrowRight size={18} /></button>
                    </div>
                  </article>
                ))}
                {visibleClasses.length === 0 && !dashLoading && (
                  <div className="workspace-empty-card">
                    <BookOpen size={27} />
                    <strong>{query ? 'No matching courses' : 'Your first course starts here'}</strong>
                    <p>{query ? 'Try another course name or year.' : 'Add a course to start taking attendance.'}</p>
                    {!query && <button type="button" className="workspace-text-button" onClick={showSetupWizard}><Plus size={18} />Add course</button>}
                  </div>
                )}
              </div>
              {classes.length < 5 && (
                <button type="button" className="workspace-add-course-tile" onClick={showSetupWizard}>
                  <span><Plus size={24} /></span><strong>Make room for another course</strong>
                  <small>{5 - classes.length} of 5 course slots available</small>
                </button>
              )}
            </section>

            <AtRiskPanel token={token} refreshKey={overview?.generatedAt} onOpenStudent={openAtRiskStudent} />

            <section className="workspace-live-panel" id="live-classroom">
              <div className="workspace-panel-heading">
                <h2>Live classroom</h2>
                <span className={'workspace-realtime-status ' + (liveAlertsConnected ? 'is-connected' : '')} aria-live="polite">
                  <i />{liveAlertsConnected ? 'Live alerts connected' : 'Live alerts reconnecting'}
                </span>
              </div>
              {activeSession ? (
                <div className="workspace-session-active">
                  <div className="workspace-session-top">
                    <div>
                      <span className="workspace-live-badge"><i />LIVE · {activeSession.radiusMeters ?? geofenceRadius}M GEOFENCE ACTIVE</span>
                      <h3>{activeSession.class.courseName} — {activeSession.class.className}</h3>
                      <p><Clock3 size={18} />QR expires in <strong>{formatCountdown(remainingSeconds)}</strong></p>
                    </div>
                    <div className="workspace-session-actions">
                      <button type="button" className="btn-secondary" onClick={() => setShowQrModal(true)}><QrCode size={17} />Show QR</button>
                      <button type="button" className="btn-whatsapp" onClick={shareSession}><Share2 size={17} />WhatsApp</button>
                      <button type="button" className="btn-secondary" onClick={handleEndSession}>End & archive</button>
                      <button type="button" className="workspace-danger-button" onClick={handleCancelSession}>Cancel class</button>
                    </div>
                  </div>

                  <div className="workspace-live-table-heading">
                    <h3><Users size={19} />Live attendance</h3>
                    <span>{liveRecordsWithPending.length} check-ins</span>
                    <button type="button" className="btn-secondary" onClick={() => setShowBulkMark(true)}><ListChecks size={16} />Mark from class list</button>
                  </div>
                  <div className="workspace-table-wrap">
                    <table className="workspace-table">
                      <thead><tr><th>Student ID</th><th>Student</th><th>Check-in</th><th>In range</th><th>Out of range</th><th>Status</th></tr></thead>
                      <tbody>
                        {liveRecordsWithPending.length === 0 ? (
                          <tr><td colSpan="6" className="workspace-table-empty">Waiting for students to check in from within the classroom geofence.</td></tr>
                        ) : liveRecordsWithPending.map((record) => (
                          <tr key={record.id}>
                            <td>{record.student.studentId}</td><td>{record.student.fullName}</td>
                            <td>{new Date(record.checkInTime).toLocaleTimeString('en-GB')}</td>
                            <td>{record.totalMinutesInRange} min</td><td>{record.minutesOutOfRange} min</td>
                            <td><span className={`badge badge-${record.status.toLowerCase()}`}>{record.status}</span>{record.pendingSync && <small style={{ display: 'block', color: 'var(--fg-amber-47)', marginTop: '4px' }}>Saved offline</small>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <details className="workspace-manual-edit">
                    <summary><WifiOff size={17} />Mark one student manually</summary>
                    <p style={{ color: 'var(--fg-blue-46)', fontSize: '0.88rem', margin: '8px 0 12px' }}>{isOnline ? 'Edits save to the server now. If the connection drops, they are kept on this device and synced later.' : 'You are offline. Edits are kept on this device and will sync when the connection returns.'}</p>
                    <form onSubmit={handleOfflineSave}>
                      <input className="input-field" placeholder="Student ID" value={offlineStudentId} onChange={(event) => setOfflineStudentId(event.target.value)} required />
                      <input className="input-field" placeholder="Student full name" value={offlineFullName} onChange={(event) => setOfflineFullName(event.target.value)} required />
                      <select className="input-field" value={offlineStatus} onChange={(event) => setOfflineStatus(event.target.value)}>
                        <option value="ATTENDED">Attended</option><option value="ATTENDING">Attending</option><option value="ABSENT">Absent</option>
                      </select>
                      <button type="submit" className="btn-secondary" disabled={isSavingOfflineMark}>{isSavingOfflineMark ? 'Saving...' : 'Save attendance'}</button>
                    </form>
                  </details>
                </div>
              ) : (
                <div className="workspace-live-empty">
                  <div className="workspace-classroom-art"><div className="workspace-paper"><i /><i /><i /><span /><span /><span /></div><span className="workspace-play"><Play size={20} fill="currentColor" /></span></div>
                  <h3>Your classroom is ready</h3>
                  <p>Choose a course to create a session QR code and start recording attendance.</p>
                  <button type="button" className="workspace-primary-button workspace-start-button" onClick={() => classes.length ? setShowSessionPicker(true) : setShowWizard(true)}><Play size={18} />Start a class</button>
                  <div className="workspace-session-rules"><span><Clock3 size={17} />{sessionDuration}-minute sessions</span><i>·</i><span><ShieldCheck size={17} />{geofenceRadius}m range</span></div>
                </div>
              )}
            </section>

            <section className="workspace-insights" id="attendance-overview">
              <Sparkles size={26} />
              <p className="workspace-insights-label">ATTENDANCE INTELLIGENCE</p>
              <h2>Your records have a story.</h2>
              <p>Ask about course totals, average attendance, minutes, absences, early exits, and completion times.</p>
              <div className="workspace-ai-controls">
                <select value={aiCourseId} onChange={(event) => setAiCourseId(event.target.value)} aria-label="Choose course for insights">
                  <option value="">All courses</option>
                  {classes.map((course) => <option key={course.id} value={course.id}>{course.courseName} — {course.className}</option>)}
                </select>
                <input value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') handleAskAi(); }} placeholder="Ask about attendance, e.g. how many left early?" />
                <button type="button" className="workspace-primary-button" disabled={aiLoading || !aiPrompt.trim()} onClick={() => handleAskAi()}>{aiLoading ? 'Checking…' : 'Ask'}<ArrowRight size={18} /></button>
              </div>
              <div className="workspace-ai-presets">
                <button type="button" onClick={() => handleAskAi('Full summary', 'summary')}>Full summary</button>
                <button type="button" onClick={() => handleAskAi('Time in class', 'completion')}>Time in class</button>
                <button type="button" onClick={() => handleAskAi('Absences and exits', 'absence')}>Absences & exits</button>
              </div>
              {aiResponse && (
                <div className="workspace-ai-answer" aria-live="polite">
                  <div><strong>{aiResponse.title || 'Attendance insights'}</strong><button type="button" onClick={() => setAiResponse(null)} aria-label="Clear insights"><X size={17} /></button></div>
                  {aiResponse.notice && <small className="workspace-ai-notice">{aiResponse.notice}</small>}
                  {aiResponse.points?.length
                    ? <ul className="workspace-ai-points">{aiResponse.points.map((point) => <li key={point}>{point}</li>)}</ul>
                    : <p>{aiResponse.answer}</p>}
                  {aiResponse.metrics && <div className="workspace-ai-metrics">
                    <span><strong>{aiResponse.metrics.totalSessions}</strong>Sessions</span>
                    <span><strong>{aiResponse.metrics.totalAttended}</strong>Attended</span>
                    <span><strong>{aiResponse.metrics.totalAbsent}</strong>Absent</span>
                    <span><strong>{aiResponse.metrics.attendanceRate ?? 0}%</strong>Attendance rate</span>
                  </div>}
                </div>
              )}
            </section>

            <AttendanceChart
              rangeDays={rangeDays}
              onRangeChange={(days) => { setRangeDays(days); refreshDashboard(days); }}
              chartDays={chartDays}
              loading={dashLoading}
            />

            <ArchivesPanel archives={archives} onDownload={handleDownloadArchive} loading={dashLoading} />
          </>
        )}
      </main>

      <button type="button" className="workspace-help" aria-label="Attendance help" onClick={() => setShowHelp(true)}>?</button>

      {dashboardDetail && (
        <DashboardDetailModal
          token={token}
          detail={dashboardDetail}
          onClose={() => setDashboardDetail(null)}
          classes={classes}
          summary={summary}
          rangeDays={rangeDays}
          selectedHistoryDate={selectedHistoryDate}
          historyLoading={historyLoading}
          historyError={historyError}
          historySessions={historySessions}
          historyCheckIns={historyCheckIns}
          courseMetrics={courseMetrics}
          onOpenHistory={openSessionHistory}
          onOpenSession={openSessionDetail}
          onDownloadArchive={handleDownloadArchive}
        />
      )}
      {deletingCourse && (
        <DeleteCourseModal token={token} course={deletingCourse} onDeleted={handleCourseDeleted} onClose={() => setDeletingCourse(null)} />
      )}
      {showBulkMark && activeSession && (
        <BulkMarkModal
          token={token}
          session={activeSession}
          liveRecords={liveRecordsWithPending}
          onSubmit={submitBulkMarks}
          onClose={() => setShowBulkMark(false)}
        />
      )}
      {showSessionPicker && (
        <Modal title="Choose a course to start" onClose={() => setShowSessionPicker(false)}>
          <p className="workspace-modal-copy">Your current location will become the centre of the {geofenceRadius}m attendance boundary. <button type="button" className="workspace-text-button" onClick={() => { setShowSessionPicker(false); visitSection('settings'); }}>Change range</button></p>
          <div className="workspace-picker-list">{classes.map((course) => (
            <button type="button" key={course.id} onClick={() => handleStartSession(course)}>
              <span><BookOpen size={20} /></span><strong>{course.courseName}</strong><small>{course.className} · Year {course.yearOfStudy}</small><ArrowRight size={18} />
            </button>
          ))}</div>
        </Modal>
      )}

      {showQrModal && activeSession && (
        <Modal title="Share session QR code" onClose={() => setShowQrModal(false)}>
          <div className="workspace-qr-content">
            <span className="workspace-live-badge"><i />{activeSession.radiusMeters ?? geofenceRadius}M CLASSROOM RANGE</span>
            <h3>{activeSession.class.courseName}</h3>
            <p>{activeSession.class.className} · Expires in <strong>{formatCountdown(remainingSeconds)}</strong></p>
            <img src={activeSession.qrCodeData} alt="QR code for the active ZEDCLASS attendance session" />
            <div className="workspace-fallback-link"><strong>Physical fallback link</strong><a href={activeSession.fallbackUrl} target="_blank" rel="noreferrer">{activeSession.fallbackUrl}</a></div>
            <button type="button" className="btn-whatsapp" onClick={shareSession}><Share2 size={17} />Share via WhatsApp</button>
          </div>
        </Modal>
      )}

      {showNotifications && (
        <Modal title="Notifications" onClose={() => setShowNotifications(false)}>
          <p className="workspace-modal-copy">{activeSession ? `Your ${activeSession.class.courseName} session is live. ${liveRecords.length} ${liveRecords.length === 1 ? 'student has' : 'students have'} checked in.` : 'You’re all caught up. Session and attendance updates will appear here.'}</p>

          {recentAlerts.length > 0 && (
            <ul className="alert-history">
              {recentAlerts.map((alert) => {
                const { tone, title, detail } = describeAlert(alert);
                return <li key={alert.key} className={`is-${tone}`}><strong>{title}</strong><span>{detail}</span></li>;
              })}
            </ul>
          )}
          <AlertSettings prefs={alertPrefs} onChange={updateAlertPrefs} />
        </Modal>
      )}

      <AlertToasts alerts={toasts} onDismiss={dismissToast} />

      {showHelp && (
        <Modal title="ZEDCLASS attendance help" onClose={() => setShowHelp(false)}>
          <ul className="workspace-help-list">
            <li>Start a class to create a unique session QR code.</li>
            <li>Students must allow location access and remain within your chosen attendance range (set in Settings, 100m by default) of the classroom.</li>
            <li>Sessions expire after {sessionDuration} minutes (60, 120 or 180, set in Settings). You can cancel or end and archive them at any time.</li>
            <li>Use Attendance Intelligence to query your recorded attendance data.</li>
          </ul>
        </Modal>
      )}
    </div>
  );
}
