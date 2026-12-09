'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { 
  Calendar as CalendarIcon, 
  ChevronLeft, 
  ChevronRight, 
  Plus, 
  Copy, 
  ClipboardPaste, 
  UserX, 
  Clock, 
  Users, 
  Sparkles, 
  Check, 
  Trash2, 
  RefreshCw,
  School,
  Pin,
} from 'lucide-react';
import { createClient } from '@supabase/supabase-js';
import { ClassItem, StudentBasicInfo, SuggestionItem } from './types';
import ClassModal from './ClassModal';
import ClassDetail from './ClassDetail';
import AbsenteeModal from './AbsenteeModal';
import ScheduleInlineModal from './ScheduleInlineModal';
import { 
  ScheduleItem, 
  SCHEDULES_STORAGE_KEY, 
  COLOR_PRESETS, 
  isDateInScheduleRange 
} from '@/lib/scheduleTypes';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const LOCAL_STORAGE_KEY = 'eduest_classes_v1';
const CLIPBOARD_STORAGE_KEY = 'eduest_class_clipboard_v1';
const REASONS_STORAGE_KEY = 'eduest_custom_reasons_v1';
const ACTIONS_STORAGE_KEY = 'eduest_custom_actions_v1';

const DEFAULT_REASONS: SuggestionItem[] = [
  { id: 'r1', text: '감기 / 몸살', count: 12 },
  { id: 'r2', text: '병원 진료', count: 10 },
  { id: 'r3', text: '가족 행사', count: 8 },
  { id: 'r4', text: '학교 시험 / 행사', count: 7 },
  { id: 'r5', text: '개인 사정', count: 6 },
  { id: 'r6', text: '무단 결석', count: 5 },
];

const DEFAULT_ACTIONS: SuggestionItem[] = [
  { id: 'a1', text: '보충 수업 일정 배정', count: 12 },
  { id: 'a2', text: '온라인 강의 녹화본 전달', count: 10 },
  { id: 'a3', text: '학부모 유선 안내 완료', count: 8 },
  { id: 'a4', text: '다음 수업 전 개별 클리닉', count: 7 },
  { id: 'a5', text: '숙제 프린트 별도 발송', count: 6 },
];

export default function ClassManagerMain({ canEdit = true }: { canEdit?: boolean } = {}) {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [allStudents, setAllStudents] = useState<StudentBasicInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Suggestions state
  const [reasons, setReasons] = useState<SuggestionItem[]>(DEFAULT_REASONS);
  const [actions, setActions] = useState<SuggestionItem[]>(DEFAULT_ACTIONS);

  // Calendar State
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  });

  // Navigation View: activeClassId or null (Calendar)
  const [activeClassId, setActiveClassId] = useState<string | null>(null);

  // Modals
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassItem | null>(null);
  const [isAbsenteeModalOpen, setIsAbsenteeModalOpen] = useState(false);
  const [absenteeReportDate, setAbsenteeReportDate] = useState<string>(selectedDate);

  // Clipboard buffer
  const [clipboardClasses, setClipboardClasses] = useState<ClassItem[]>([]);

  // Toast
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'info' | 'warn' } | null>(null);

  // Schedules State (학사일정 & 주요일정 연동)
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [scheduleModalDate, setScheduleModalDate] = useState<string>(selectedDate);

  const showToast = (text: string, type: 'success' | 'info' | 'warn' = 'info') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  };

  const handleSaveSchedules = async (updated: ScheduleItem[]) => {
    setSchedules(updated);
    localStorage.setItem(SCHEDULES_STORAGE_KEY, JSON.stringify(updated));
    try {
      await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedules: updated }),
      });
      showToast('✨ 일정이 저장되었습니다!', 'success');
    } catch (e) {
      console.error('Failed to save schedules:', e);
      showToast('클라우드 저장 실패 (로컬에 보관됨)', 'warn');
    }
  };

  // 1. Fetch Students
  const fetchStudents = async () => {
    try {
      const { data, error } = await supabase
        .from('students')
        .select('id, name, grade')
        .order('name');
      if (data && !error) {
        setAllStudents(data);
      }
    } catch (e) {
      console.error('Failed to load students:', e);
    }
  };

  // 2. Fetch Classes and Suggestions from Cloud & LocalStorage
  const fetchClassesAndSuggestions = async () => {
    try {
      setLoading(true);
      // First read local cache for 0ms render
      let cachedClasses: ClassItem[] = [];
      const localClasses = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (localClasses) {
        try {
          const parsed = JSON.parse(localClasses);
          if (Array.isArray(parsed)) {
            cachedClasses = parsed;
            setClasses(cachedClasses);
          }
        } catch (_) {}
      }

      const localReasons = localStorage.getItem(REASONS_STORAGE_KEY);
      if (localReasons) {
        try {
          const parsed = JSON.parse(localReasons);
          if (Array.isArray(parsed) && parsed.length > 0) setReasons(parsed);
        } catch (_) {}
      }

      const localActions = localStorage.getItem(ACTIONS_STORAGE_KEY);
      if (localActions) {
        try {
          const parsed = JSON.parse(localActions);
          if (Array.isArray(parsed) && parsed.length > 0) setActions(parsed);
        } catch (_) {}
      }

      const clip = localStorage.getItem(CLIPBOARD_STORAGE_KEY);
      if (clip) {
        try {
          setClipboardClasses(JSON.parse(clip));
        } catch (_) {}
      }

      // Fetch from API
      const res = await fetch('/api/classes');
      if (res.ok) {
        const data = await res.json();
        const serverClasses: ClassItem[] = Array.isArray(data.classes) ? data.classes : [];

        let finalClasses = serverClasses;

        // 🛡️ SAFE MERGE STRATEGY (절대 데이터 유실 방지):
        // 1. 서버가 빈 배열을 반환했지만 로컬 캐시에 등록된 수업이 있는 경우
        //    -> 절대 로컬 데이터를 날리지 않고, 로컬 데이터를 보존하며 서버로 즉시 업로드!
        if (serverClasses.length === 0 && cachedClasses.length > 0) {
          finalClasses = cachedClasses;
          saveToCloud(cachedClasses);
        } else if (serverClasses.length > 0 && cachedClasses.length > 0) {
          // 2. 서버에 수업이 있고 로컬에도 수업이 있는 경우
          //    -> 서버에 아직 반영되지 않은 로컬 신규 수업이 있다면 합쳐서 서버에 재동기화!
          const serverIdSet = new Set(serverClasses.map(c => c.id));
          const localOnly = cachedClasses.filter(c => !serverIdSet.has(c.id));
          if (localOnly.length > 0) {
            finalClasses = [...serverClasses, ...localOnly];
            saveToCloud(finalClasses);
          }
        }

        setClasses(finalClasses);
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(finalClasses));

        if (Array.isArray(data.custom_reasons) && data.custom_reasons.length > 0) {
          setReasons(data.custom_reasons);
          localStorage.setItem(REASONS_STORAGE_KEY, JSON.stringify(data.custom_reasons));
        }
        if (Array.isArray(data.custom_actions) && data.custom_actions.length > 0) {
          setActions(data.custom_actions);
          localStorage.setItem(ACTIONS_STORAGE_KEY, JSON.stringify(data.custom_actions));
        }
      }

      // 📅 학사일정 및 주요일정 로드 (캐시 우선 & API 동기화)
      const localSched = localStorage.getItem(SCHEDULES_STORAGE_KEY);
      if (localSched) {
        try {
          const parsed = JSON.parse(localSched);
          if (Array.isArray(parsed)) setSchedules(parsed);
        } catch (_) {}
      }

      try {
        const schedRes = await fetch('/api/schedules');
        if (schedRes.ok) {
          const schedData = await schedRes.json();
          if (Array.isArray(schedData.schedules)) {
            setSchedules(schedData.schedules);
            localStorage.setItem(SCHEDULES_STORAGE_KEY, JSON.stringify(schedData.schedules));
          }
        }
      } catch (_) {}
    } catch (err) {
      console.error('Error fetching classes:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStudents();
    fetchClassesAndSuggestions();
  }, []);

  // Save classes & suggestions to cloud & localStorage
  const saveToCloud = useCallback(async (
    newClasses: ClassItem[],
    newReasons?: SuggestionItem[],
    newActions?: SuggestionItem[]
  ) => {
    if (!canEdit) {
      showToast('읽기 전용 모드에서는 수업/출석 데이터를 저장할 수 없습니다.', 'warn');
      return;
    }
    const curReasons = newReasons || reasons;
    const curActions = newActions || actions;

    setClasses(newClasses);
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(newClasses));
    if (newReasons) {
      setReasons(newReasons);
      localStorage.setItem(REASONS_STORAGE_KEY, JSON.stringify(newReasons));
    }
    if (newActions) {
      setActions(newActions);
      localStorage.setItem(ACTIONS_STORAGE_KEY, JSON.stringify(newActions));
    }

    try {
      setSaving(true);
      const res = await fetch('/api/classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classes: newClasses,
          custom_reasons: curReasons,
          custom_actions: curActions,
        }),
      });
      if (!res.ok) {
        console.error('Save to server returned non-OK status:', res.status);
      }
    } catch (err) {
      console.error('Failed to save data to cloud:', err);
    } finally {
      setSaving(false);
    }
  }, [reasons, actions, canEdit]);

  const handleSaveReasons = (updatedReasons: SuggestionItem[]) => {
    setReasons(updatedReasons);
    localStorage.setItem(REASONS_STORAGE_KEY, JSON.stringify(updatedReasons));
    saveToCloud(classes, updatedReasons, actions);
  };

  const handleSaveActions = (updatedActions: SuggestionItem[]) => {
    setActions(updatedActions);
    localStorage.setItem(ACTIONS_STORAGE_KEY, JSON.stringify(updatedActions));
    saveToCloud(classes, reasons, updatedActions);
  };

  // Add or Update Class
  const handleSaveClassModal = (data: {
    id?: string;
    date: string;
    name: string;
    time: string;
    student_ids: string[];
  }) => {
    if (data.id) {
      // Edit
      const updated = classes.map(c => {
        if (c.id === data.id) {
          const updatedAttendance = { ...(c.students_attendance || {}) };
          data.student_ids.forEach(sid => {
            if (!updatedAttendance[sid]) {
              const studentInfo = allStudents.find(s => s.id === sid);
              updatedAttendance[sid] = {
                student_id: sid,
                student_name: studentInfo?.name || '',
                student_grade: studentInfo?.grade || '',
                status: 'UNCHECKED',
                homework_check: 'UNCHECKED',
              };
            }
          });

          return {
            ...c,
            name: data.name,
            time: data.time,
            student_ids: data.student_ids,
            students_attendance: updatedAttendance,
            updated_at: new Date().toISOString(),
          };
        }
        return c;
      });
      saveToCloud(updated);
      showToast(`'${data.name}' 수업이 수정되었습니다.`, 'success');
    } else {
      // Create new
      const initialAttendance: Record<string, any> = {};
      data.student_ids.forEach(sid => {
        const studentInfo = allStudents.find(s => s.id === sid);
        initialAttendance[sid] = {
          student_id: sid,
          student_name: studentInfo?.name || '',
          student_grade: studentInfo?.grade || '',
          status: 'UNCHECKED',
          homework_check: 'UNCHECKED',
        };
      });

      const newClass: ClassItem = {
        id: crypto.randomUUID(),
        date: data.date,
        name: data.name,
        time: data.time,
        student_ids: data.student_ids,
        students_attendance: initialAttendance,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const updated = [...classes, newClass];
      saveToCloud(updated);
      showToast(`'${data.name}' 수업이 등록되었습니다.`, 'success');
    }
  };

  // Delete Class
  const handleDeleteClass = (classId: string) => {
    const updated = classes.filter(c => c.id !== classId);
    saveToCloud(updated);
    if (activeClassId === classId) {
      setActiveClassId(null);
    }
    showToast('수업이 삭제되었습니다.', 'info');
  };

  // Update Single Class
  const handleUpdateClass = (updatedClass: ClassItem) => {
    const next = classes.map(c => (c.id === updatedClass.id ? updatedClass : c));
    saveToCloud(next);
  };

  // Copy and Paste Functionality
  const handleCopyDateClasses = useCallback((targetDate: string) => {
    const targetClasses = classes.filter(c => c.date === targetDate);
    if (targetClasses.length === 0) {
      showToast(`선택한 날짜(${targetDate})에 복사할 수업이 없습니다.`, 'warn');
      return;
    }

    setClipboardClasses(targetClasses);
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(targetClasses));
    showToast(
      `📋 [${targetDate}]의 수업 ${targetClasses.length}개가 복사되었습니다! 붙여넣을 날짜를 클릭하고 Ctrl+V를 누르세요.`,
      'success'
    );
  }, [classes]);

  // Delete all classes on target date (via Del key or UI button)
  const handleDeleteDateClasses = useCallback((targetDate: string) => {
    const targetClasses = classes.filter(c => c.date === targetDate);
    if (targetClasses.length === 0) {
      showToast(`선택한 날짜(${targetDate})에 삭제할 수업이 없습니다.`, 'warn');
      return;
    }

    const classNames = targetClasses.map(c => `'${c.name}'`).join(', ');
    const confirmMessage = targetClasses.length === 1
      ? `선택한 날짜(${targetDate})의 ${classNames} 수업을 삭제하시겠습니까?`
      : `선택한 날짜(${targetDate})의 수업 ${targetClasses.length}개(${classNames})를 모두 삭제하시겠습니까?`;

    if (!window.confirm(confirmMessage)) return;

    const updated = classes.filter(c => c.date !== targetDate);
    saveToCloud(updated);
    showToast(`🗑️ [${targetDate}]의 수업 ${targetClasses.length}개가 삭제되었습니다.`, 'info');
  }, [classes, saveToCloud]);

  const handlePasteClassesToDate = useCallback((targetDate: string) => {
    if (!clipboardClasses || clipboardClasses.length === 0) {
      showToast('복사된 수업이 없습니다. 먼저 복사할 날짜를 선택하고 Ctrl+C를 누르세요.', 'warn');
      return;
    }

    // 🌟 스마트 중복 방지 시스템:
    // 이미 해당 날짜에 동일한 이름의 수업이 존재하면 제외하고 신규 수업만 스마트하게 추가!
    const existingOnTarget = classes.filter(c => c.date === targetDate);
    const normalize = (str: string) => (str || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const existingNameSet = new Set(existingOnTarget.map(c => normalize(c.name)));

    const classesToAdd: ClassItem[] = [];
    const duplicateNames: string[] = [];

    clipboardClasses.forEach(c => {
      const normName = normalize(c.name);
      if (existingNameSet.has(normName)) {
        duplicateNames.push(c.name);
      } else {
        existingNameSet.add(normName); // 클립보드 내 동일 수업 중복도 함께 방지
        classesToAdd.push(c);
      }
    });

    if (classesToAdd.length === 0) {
      const dupListStr = duplicateNames.map(n => `'${n}'`).join(', ');
      showToast(
        `⚠️ [${targetDate}]에 이미 동일한 수업(${dupListStr})이 모두 등록되어 있어 추가되지 않았습니다.`,
        'warn'
      );
      return;
    }

    const newItems: ClassItem[] = classesToAdd.map(c => {
      const freshAttendance: Record<string, any> = {};
      (c.student_ids || []).forEach(sid => {
        const studentInfo = allStudents.find(s => s.id === sid);
        const existingRecord = c.students_attendance?.[sid];
        freshAttendance[sid] = {
          student_id: sid,
          student_name: existingRecord?.student_name || studentInfo?.name || '',
          student_grade: existingRecord?.student_grade || studentInfo?.grade || '',
          status: 'UNCHECKED',
          absent_reason: '',
          action_notes: '',
          previous_homework: existingRecord?.today_homework || existingRecord?.previous_homework || '',
          previous_homework_due_date: existingRecord?.today_homework_due_date || '',
          homework_check: 'UNCHECKED',
          today_homework: '',
          today_homework_due_date: '',
          updated_at: new Date().toISOString(),
        };
      });

      return {
        id: crypto.randomUUID(),
        date: targetDate,
        name: c.name,
        time: c.time,
        student_ids: [...c.student_ids],
        students_attendance: freshAttendance,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    });

    const updated = [...classes, ...newItems];
    saveToCloud(updated);

    if (duplicateNames.length > 0) {
      const dupListStr = duplicateNames.map(n => `'${n}'`).join(', ');
      showToast(
        `✨ [${targetDate}]에 수업 ${newItems.length}개가 등록되었습니다! (이미 존재하는 ${dupListStr} 제외)`,
        'success'
      );
    } else {
      showToast(
        `✅ [${targetDate}]에 수업 ${newItems.length}개가 성공적으로 복사 및 등록되었습니다!`,
        'success'
      );
    }
  }, [clipboardClasses, classes, allStudents, saveToCloud]);

  // Global Keyboard listener for Ctrl+C, Ctrl+V, Del, and Navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeElem = document.activeElement;
      const isInput =
        activeElem?.tagName === 'INPUT' ||
        activeElem?.tagName === 'TEXTAREA' ||
        (activeElem as HTMLElement)?.isContentEditable;

      if (isInput) return;
      if (isClassModalOpen || isAbsenteeModalOpen || activeClassId || isScheduleModalOpen) return;

      // ⌨️ 키보드 방향키 날짜 이동
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const [y, m, d] = selectedDate.split('-').map(Number);
        const curr = new Date(y, m - 1, d);

        if (e.key === 'ArrowLeft') curr.setDate(curr.getDate() - 1);
        if (e.key === 'ArrowRight') curr.setDate(curr.getDate() + 1);
        if (e.key === 'ArrowUp') curr.setDate(curr.getDate() - 7);
        if (e.key === 'ArrowDown') curr.setDate(curr.getDate() + 7);

        const newDateStr = `${curr.getFullYear()}-${String(curr.getMonth() + 1).padStart(2, '0')}-${String(curr.getDate()).padStart(2, '0')}`;
        setSelectedDate(newDateStr);

        // 월 변경 자동 동기화
        if (curr.getMonth() !== currentDate.getMonth() || curr.getFullYear() !== currentDate.getFullYear()) {
          setCurrentDate(new Date(curr.getFullYear(), curr.getMonth(), 1));
        }
        return;
      }

      // Enter 키로 수업 빠른 등록
      if (e.key === 'Enter') {
        if (!canEdit) return;
        e.preventDefault();
        setEditingClass(null);
        setIsClassModalOpen(true);
        return;
      }

      // ⌨️ Del 키로 해당 날짜 전체 수업 삭제
      if (e.key === 'Delete' || e.key === 'Del') {
        if (!canEdit) return;
        e.preventDefault();
        handleDeleteDateClasses(selectedDate);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopyDateClasses(selectedDate);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (!canEdit) return;
        e.preventDefault();
        handlePasteClassesToDate(selectedDate);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedDate,
    currentDate,
    handleCopyDateClasses,
    handlePasteClassesToDate,
    handleDeleteDateClasses,
    isClassModalOpen,
    isAbsenteeModalOpen,
    isScheduleModalOpen,
    activeClassId,
    canEdit,
  ]);

  // Calendar Date Calculations
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const goToToday = () => {
    const today = new Date();
    setCurrentDate(today);
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setSelectedDate(dateStr);
  };

  // Generate calendar days
  const calendarDays = useMemo(() => {
    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthTotalDays = new Date(year, month, 0).getDate();

    const days: {
      dateString: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      isSunday: boolean;
      isSaturday: boolean;
    }[] = [];

    // Prev month overflow days
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const d = prevMonthTotalDays - i;
      const pYear = month === 0 ? year - 1 : year;
      const pMonth = month === 0 ? 12 : month;
      const dateString = `${pYear}-${String(pMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayOfWeek = new Date(pYear, pMonth - 1, d).getDay();
      days.push({
        dateString,
        dayNumber: d,
        isCurrentMonth: false,
        isSunday: dayOfWeek === 0,
        isSaturday: dayOfWeek === 6,
      });
    }

    // Current month days
    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayOfWeek = new Date(year, month, d).getDay();
      days.push({
        dateString,
        dayNumber: d,
        isCurrentMonth: true,
        isSunday: dayOfWeek === 0,
        isSaturday: dayOfWeek === 6,
      });
    }

    // Next month overflow days
    const totalSlots = Math.ceil(days.length / 7) * 7;
    const remaining = totalSlots - days.length;
    for (let d = 1; d <= remaining; d++) {
      const nYear = month === 11 ? year + 1 : year;
      const nMonth = month === 11 ? 1 : month + 2;
      const dateString = `${nYear}-${String(nMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayOfWeek = new Date(nYear, nMonth - 1, d).getDay();
      days.push({
        dateString,
        dayNumber: d,
        isCurrentMonth: false,
        isSunday: dayOfWeek === 0,
        isSaturday: dayOfWeek === 6,
      });
    }

    return days;
  }, [year, month]);

  const todayStr = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  // Map classes by date for fast lookup
  const classesByDate = useMemo(() => {
    const map: Record<string, ClassItem[]> = {};
    classes.forEach(c => {
      if (!map[c.date]) map[c.date] = [];
      map[c.date].push(c);
    });
    return map;
  }, [classes]);

  // Selected class for Detail view
  const activeClass = useMemo(() => {
    return classes.find(c => c.id === activeClassId) || null;
  }, [classes, activeClassId]);

  const selectedDateClasses = classesByDate[selectedDate] || [];
  const selectedDateAbsentCount = selectedDateClasses.reduce((acc, c) => {
    const abs = Object.values(c.students_attendance || {}).filter(r => r.status === 'ABSENT').length;
    return acc + abs;
  }, 0);

  return (
    <div className="h-full flex flex-col bg-slate-50 overflow-hidden font-sans relative">
      {activeClass ? (
        /* ✅ 수업 상세 화면 */
        <ClassDetail
          classItem={activeClass}
          allClasses={classes}
          allStudents={allStudents}
          onBack={() => setActiveClassId(null)}
          onUpdateClass={handleUpdateClass}
          onUpdateAllClasses={saveToCloud}
          onDeleteClass={handleDeleteClass}
          onEditClassInfo={c => {
            setEditingClass(c);
            setIsClassModalOpen(true);
          }}
          reasons={reasons}
          actions={actions}
          onUpdateReasons={handleSaveReasons}
          onUpdateActions={handleSaveActions}
        />
      ) : (
        /* ✅ 달력 캘린더 화면 */
        <div className="h-full flex flex-col overflow-hidden">
          {/* 1. 상단 컨트롤 바 */}
          <div className="bg-white border-b border-slate-200 px-8 py-4 flex flex-wrap items-center justify-between gap-4 shadow-xs flex-shrink-0 z-10">
            {/* 달력 월 이동 네비게이션 */}
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  onClick={prevMonth}
                  className="p-2 hover:bg-white text-slate-600 hover:text-slate-900 rounded-lg transition-all"
                  title="이전 달"
                >
                  <ChevronLeft size={18} />
                </button>
                <span className="px-3 text-lg font-black text-slate-900 min-w-[140px] text-center">
                  {year}년 {month + 1}월
                </span>
                <button
                  onClick={nextMonth}
                  className="p-2 hover:bg-white text-slate-600 hover:text-slate-900 rounded-lg transition-all"
                  title="다음 달"
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              <button
                onClick={goToToday}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all"
              >
                오늘
              </button>

              {saving && (
                <span className="text-xs text-indigo-600 font-bold flex items-center gap-1.5 animate-pulse">
                  <RefreshCw size={13} className="animate-spin" /> 동기화 중...
                </span>
              )}
            </div>

            {/* 선택된 날짜 단축키 툴바 & 액션 */}
            <div className="flex items-center gap-2.5">
              <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 bg-indigo-50/70 border border-indigo-100 rounded-xl text-xs text-indigo-900 font-medium">
                <span className="font-bold text-indigo-700">선택된 날짜:</span>
                <span className="font-black text-indigo-950">{selectedDate}</span>
                <span className="text-slate-400">|</span>
                <span className="text-slate-600 font-bold">수업 {selectedDateClasses.length}개</span>
              </div>

              {/* 복사 버튼 (Ctrl+C) */}
              <button
                onClick={() => handleCopyDateClasses(selectedDate)}
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-slate-700 rounded-xl text-xs font-bold transition-all shadow-xs"
                title="선택된 날짜의 수업 복사 (Ctrl+C)"
              >
                <Copy size={14} className="text-indigo-600" />
                수업 복사 <span className="text-[10px] text-slate-400 font-mono">Ctrl+C</span>
              </button>

              {/* 붙여넣기 버튼 (Ctrl+V) */}
              <button
                onClick={() => handlePasteClassesToDate(selectedDate)}
                disabled={clipboardClasses.length === 0}
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-slate-700 disabled:opacity-40 disabled:pointer-events-none rounded-xl text-xs font-bold transition-all shadow-xs"
                title="복사한 수업을 선택된 날짜에 붙여넣기 (Ctrl+V)"
              >
                <ClipboardPaste size={14} className="text-emerald-600" />
                붙여넣기 <span className="text-[10px] text-slate-400 font-mono">Ctrl+V</span>
                {clipboardClasses.length > 0 && (
                  <span className="w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] flex items-center justify-center font-bold">
                    {clipboardClasses.length}
                  </span>
                )}
              </button>

              {/* 수업 삭제 버튼 (Del) */}
              <button
                onClick={() => handleDeleteDateClasses(selectedDate)}
                disabled={selectedDateClasses.length === 0}
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:border-rose-300 hover:bg-rose-50/50 text-slate-700 hover:text-rose-600 disabled:opacity-40 disabled:pointer-events-none rounded-xl text-xs font-bold transition-all shadow-xs"
                title="선택된 날짜의 수업 삭제 (Del)"
              >
                <Trash2 size={14} className="text-rose-500" />
                수업 삭제 <span className="text-[10px] text-slate-400 font-mono">Del</span>
              </button>

              {/* 수업 등록 버튼 */}
              <button
                onClick={() => {
                  setEditingClass(null);
                  setIsClassModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md shadow-indigo-200 transition-all"
              >
                <Plus size={16} />
                수업 등록
              </button>
            </div>
          </div>

          {/* 2. 단축키 안내 배너 */}
          <div className="bg-slate-100/80 border-b border-slate-200 px-8 py-2 flex items-center justify-between text-xs text-slate-600 flex-shrink-0">
            <div className="flex items-center gap-3">
              <span className="font-bold flex items-center gap-1 text-slate-700">
                💡 단축키 가이드:
              </span>
              <span>방향키 <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono font-bold text-[11px]">← ↑ ↓ →</kbd> 날짜 이동, <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono font-bold text-[11px]">Enter</kbd> 수업 등록 |</span>
              <span><kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono font-bold text-[11px]">Ctrl + C</kbd> 복사,</span>
              <span><kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono font-bold text-[11px]">Ctrl + V</kbd> 스마트 붙여넣기(중복 방지) |</span>
              <span><kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono font-bold text-[11px]">Del</kbd> 수업 삭제</span>
            </div>
            {clipboardClasses.length > 0 && (
              <div className="text-emerald-700 font-bold flex items-center gap-1">
                <Check size={14} /> 복사된 수업: {clipboardClasses.length}개 대기 중
              </div>
            )}
          </div>

          {/* Toast Notification */}
          {toastMessage && (
            <div className="fixed top-24 right-8 z-50 animate-in slide-in-from-top-3 fade-in duration-200">
              <div
                className={`px-4 py-3 rounded-2xl shadow-xl border flex items-center gap-2.5 text-sm font-bold ${
                  toastMessage.type === 'success'
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : toastMessage.type === 'warn'
                    ? 'bg-amber-500 text-white border-amber-400'
                    : 'bg-slate-900 text-white border-slate-800'
                }`}
              >
                <Sparkles size={16} />
                <span>{toastMessage.text}</span>
              </div>
            </div>
          )}

          {/* 3. 달력 그리드 영역 */}
          <div className="flex-1 flex flex-col p-6 overflow-hidden">
            <div className="flex-1 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
              {/* 요일 헤더 (일 ~ 토) */}
              <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/70 text-center py-2.5 text-xs font-black flex-shrink-0">
                <div className="text-rose-500">일 (SUN)</div>
                <div className="text-slate-700">월 (MON)</div>
                <div className="text-slate-700">화 (TUE)</div>
                <div className="text-slate-700">수 (WED)</div>
                <div className="text-slate-700">목 (THU)</div>
                <div className="text-slate-700">금 (FRI)</div>
                <div className="text-indigo-600">토 (SAT)</div>
              </div>

              {/* 달력 날짜 셀 그리드 */}
              <div className="flex-1 grid grid-cols-7 grid-rows-5 md:grid-rows-6 divide-x divide-y divide-slate-100 overflow-y-auto">
                {calendarDays.map((dayItem, idx) => {
                  const dayClasses = classesByDate[dayItem.dateString] || [];
                  const isSelected = selectedDate === dayItem.dateString;
                  const isToday = todayStr === dayItem.dateString;

                  // 📅 학사일정 및 주요일정 필터링
                  const daySchedules = schedules.filter(s => isDateInScheduleRange(dayItem.dateString, s.startDate, s.endDate));
                  const dayAcademicSchedules = daySchedules.filter(s => s.type === 'ACADEMIC');
                  const daySpecialSchedules = daySchedules.filter(s => s.type === 'SPECIAL');

                  // Total absent count for all classes on this date
                  const dayAbsentCount = dayClasses.reduce((acc, c) => {
                    const count = Object.values(c.students_attendance || {}).filter(
                      r => r.status === 'ABSENT'
                    ).length;
                    return acc + count;
                  }, 0);

                  return (
                    <div
                      key={`${dayItem.dateString}-${idx}`}
                      onClick={() => setSelectedDate(dayItem.dateString)}
                      className={`min-h-[125px] p-2 flex flex-col transition-all cursor-pointer relative group ${
                        isSelected
                          ? 'bg-indigo-50/40 ring-2 ring-indigo-500 ring-inset z-10'
                          : !dayItem.isCurrentMonth
                          ? 'bg-slate-50/40 opacity-40 hover:opacity-80'
                          : 'hover:bg-slate-50/80 bg-white'
                      }`}
                    >
                      {/* 날짜 번호 및 상단 + 버튼 & 일정 미니 배지 */}
                      <div className="flex items-center justify-between mb-1.5 flex-shrink-0">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`w-7 h-7 flex items-center justify-center rounded-xl text-xs font-black transition-all shrink-0 ${
                              isToday
                                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200'
                                : isSelected
                                ? 'bg-indigo-100 text-indigo-900 font-extrabold'
                                : dayItem.isSunday
                                ? 'text-rose-500'
                                : dayItem.isSaturday
                                ? 'text-indigo-600'
                                : 'text-slate-700'
                            }`}
                          >
                            {dayItem.dayNumber}
                          </span>
                          {isToday && (
                            <span className="text-[10px] font-black text-indigo-600 shrink-0">오늘</span>
                          )}

                          {/* 🏫 학사일정 미니 뱃지 (학교 시험) */}
                          {dayAcademicSchedules.slice(0, 1).map(ac => {
                            const preset = COLOR_PRESETS[ac.color] || COLOR_PRESETS.yellow;
                            return (
                              <button
                                key={ac.id}
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setScheduleModalDate(dayItem.dateString);
                                  setIsScheduleModalOpen(true);
                                }}
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black border flex items-center gap-0.5 transition-all hover:scale-105 cursor-pointer max-w-[85px] truncate shadow-2xs ${preset.lightBg} ${preset.border} ${preset.badgeText}`}
                                title={`[학사일정] ${ac.title}\n클릭 시 상세 확인 & 바로 수정!`}
                              >
                                <School size={10} className="shrink-0 text-rose-500" />
                                <span className="truncate">{ac.schoolName || '시험'}</span>
                              </button>
                            );
                          })}

                          {/* 📌 주요일정 미니 포스트잇 핀 아이콘 */}
                          {daySpecialSchedules.length > 0 && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setScheduleModalDate(dayItem.dateString);
                                setIsScheduleModalOpen(true);
                              }}
                              className={`w-5 h-5 rounded-md flex items-center justify-center transition-all hover:scale-110 cursor-pointer shrink-0 shadow-2xs ${
                                daySpecialSchedules[0].effect ? `effect-${daySpecialSchedules[0].effect}` : ''
                              } bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300`}
                              title={`[주요일정] ${daySpecialSchedules.map(s => s.title).join(', ')}\n클릭 시 메모 확인 & 바로 수정!`}
                            >
                              <Pin size={10} className="fill-amber-600 text-amber-700" />
                            </button>
                          )}
                        </div>

                        {/* 빠른 수업 추가 버튼 */}
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setSelectedDate(dayItem.dateString);
                              setEditingClass(null);
                              setIsClassModalOpen(true);
                            }}
                            className="w-6 h-6 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 flex items-center justify-center transition-all"
                            title="이 날짜에 수업 추가"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>

                      {/* 해당 일자의 수업 카드 리스트 */}
                      <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
                        {dayClasses.map(c => {
                          const absentNum = Object.values(c.students_attendance || {}).filter(
                            r => r.status === 'ABSENT'
                          ).length;

                          return (
                            <div
                              key={c.id}
                              onClick={e => {
                                e.stopPropagation();
                                setActiveClassId(c.id);
                              }}
                              className="bg-white border border-slate-200 hover:border-indigo-400 hover:shadow-xs p-1.5 rounded-lg text-left transition-all cursor-pointer group/card"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-black text-slate-800 truncate group-hover/card:text-indigo-600">
                                  {c.name}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className="text-[10px] text-slate-400 font-medium">
                                    {c.time.split('~')[0]?.trim()}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      if (confirm(`'${c.name}' 수업을 삭제하시겠습니까?`)) {
                                        handleDeleteClass(c.id);
                                      }
                                    }}
                                    className="opacity-0 group-hover/card:opacity-100 p-0.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded transition-all"
                                    title="이 수업 삭제"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </div>
                              <div className="flex items-center justify-between mt-1 text-[10px] text-slate-500">
                                <span className="flex items-center gap-1 font-bold">
                                  <Users size={11} className="text-slate-400" />
                                  {c.student_ids?.length || 0}명
                                </span>
                                {absentNum > 0 ? (
                                  <span className="text-rose-600 font-bold bg-rose-50 px-1 rounded">
                                    결석 {absentNum}
                                  </span>
                                ) : (
                                  <span className="text-emerald-600 font-medium">
                                    전원출석
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* 🌟 [사용자 요청] 수업이 있는 달력의 칸 아래에 결석생 보고 버튼 배치 */}
                      {dayClasses.length > 0 && (
                        <div className="mt-1.5 pt-1 border-t border-slate-100 flex-shrink-0">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setAbsenteeReportDate(dayItem.dateString);
                              setIsAbsenteeModalOpen(true);
                            }}
                            className={`w-full py-1 px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                              dayAbsentCount > 0
                                ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 shadow-xs'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                            title={`${dayItem.dateString} 전체 수업 결석생 보고서 열기`}
                          >
                            <UserX size={12} className={dayAbsentCount > 0 ? 'text-rose-600' : 'text-slate-400'} />
                            <span>결석생 보고</span>
                            {dayAbsentCount > 0 ? (
                              <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black">
                                {dayAbsentCount}명
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 font-normal">
                                (0명)
                              </span>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 수업 등록 / 수정 모달 (상세화면 위에서도 최상단 z-50에 정상 팝업) */}
      <ClassModal
        isOpen={isClassModalOpen}
        onClose={() => {
          setIsClassModalOpen(false);
          setEditingClass(null);
        }}
        date={editingClass?.date || selectedDate}
        initialClass={editingClass}
        onSave={handleSaveClassModal}
        allStudents={allStudents}
      />

      {/* 🌟 결석생 보고 모달 (달력 칸 클릭 시 그 날짜 전체 수업 결석생 팝업) */}
      <AbsenteeModal
        isOpen={isAbsenteeModalOpen}
        onClose={() => setIsAbsenteeModalOpen(false)}
        date={absenteeReportDate}
        classes={classes}
      />

      {/* 🌟 학사일정 & 주요일정 인라인 확인 / 수정 팝업 모달 */}
      <ScheduleInlineModal
        isOpen={isScheduleModalOpen}
        onClose={() => setIsScheduleModalOpen(false)}
        dateString={scheduleModalDate}
        schedules={schedules.filter(s => isDateInScheduleRange(scheduleModalDate, s.startDate, s.endDate))}
        allSchedules={schedules}
        onUpdateAllSchedules={handleSaveSchedules}
      />
    </div>
  );
}
