'use client';

import React, { useState, useEffect, use, useRef, useCallback, useMemo } from 'react';
import { 
  Loader2, Database, Library, ArrowLeft, ArrowRight, ChevronRight, Lock, Zap, BookOpen, FileCheck, PlaySquare 
} from 'lucide-react';
import { useStudentData, checkContentHasStrategy } from './useStudentData';
import StudentHomeworkView from './StudentHomeworkView';
import StudentReviewExplorer from './StudentReviewExplorer';
import StudentTest2View from './StudentTest2View';
import StudentVideoView from './StudentVideoView';
import StudentTextbookView from './StudentTextbookView';
import { StudentReviewData, ReviewItem, ReviewFolder } from './types';
import { supabase } from '@/lib/supabase';
import { getProctoringChannel, subscribeProctoringRoom } from '@/lib/proctoringRoom';
import { useStudentSessionGuard } from '@/hooks/useStudentSessionGuard';
import DriveHtmlIframe from '@/components/DriveHtmlIframe';
import StudentDirectAlertOverlay, { DirectAlertSignal } from '@/components/StudentDirectAlertOverlay';
import { DirectAlertPayload } from '@/lib/directAlertTypes';
import { 
  HomeStudyRulesConfig, 
  isTimeExcluded, 
  ActivitySpan, 
  DEFAULT_HOME_STUDY_RULES 
} from '@/lib/homeStudyTypes';
import { LibrarySessionActivityItem } from '@/lib/libraryAnalyticsTypes';

const GAS_LIBRARY_PROXY = '/api/gas/library';

interface StudentMenuConfig {
  test: boolean;
  test2: boolean;
  homework: boolean;
  review: boolean;
  library: boolean;
  worksheet: boolean;
  textbook: boolean;
  video: boolean;
}

const DEFAULT_MENU_CONFIG: StudentMenuConfig = {
  test: true,
  test2: true,
  homework: true,
  review: true,
  library: true,
  worksheet: true,
  textbook: false,
  video: true,
};

/** `extractNumber`와 동일: `N번` 우선, 없으면 이름 안 첫 숫자열 — 없으면 null */
function primaryNumberFromFolderName(name: string): number | null {
  const 번 = name.match(/(\d+)번/);
  if (번) return parseInt(번[1], 10);
  const any = name.match(/(\d+)/);
  if (any) return parseInt(any[1], 10);
  return null;
}

/** 숫자 있으면 숫자 오름차순, 없으면 한글 가나다. 숫자 있는 항목을 앞에 둠. */
function sortLibraryDisplayFolders<T extends { name: string }>(folders: T[]): T[] {
  return [...folders].sort((a, b) => {
    const na = primaryNumberFromFolderName(a.name);
    const nb = primaryNumberFromFolderName(b.name);
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    return a.name.localeCompare(b.name, 'ko');
  });
}

/**
 * 폴더 접근 권한 판별:
 * 1. 폴더 본인의 drive_id가 unlocked_folders에 있으면 열림
 * 2. 하위 폴더(subFolders)가 있는 상위 폴더인 경우:
 *    하위 자손 폴더 중 최소 1개 이상이 unlocked_folders에 있으면 탐색 가능(열림)
 * 3. 하위 폴더가 없는 최종 회차 폴더인 경우:
 *    본인의 drive_id가 unlocked_folders에 있어야만 열림
 */
function isFolderAccessible(folder: any, unlockedFolders?: string[]): boolean {
  if (!unlockedFolders || unlockedFolders.length === 0) return false;
  const set = new Set(unlockedFolders);
  const folderId = folder.drive_id || folder.id;

  if (folderId && set.has(folderId)) {
    return true;
  }

  if (folder.subFolders && folder.subFolders.length > 0) {
    const hasUnlockedChild = (node: any): boolean => {
      const id = node.drive_id || node.id;
      if (id && set.has(id)) return true;
      if (node.subFolders && node.subFolders.length > 0) {
        return node.subFolders.some((child: any) => hasUnlockedChild(child));
      }
      return false;
    };
    return folder.subFolders.some((child: any) => hasUnlockedChild(child));
  }

  return false;
}

export default function StudentPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  
  const { 
    student, 
    allRecords, 
    cartridges, 
    examLibrary, 
    loading, 
    libraryLoading,
    dataCache, 
    strategyMap,
    fetchFileContent,
    prefetchItem,
    startStealthPrefetch, 
    scanStrategyForItems,
    extractNumber 
  } = useStudentData(resolvedParams.id);

  const [mode, setMode] = useState<'test' | 'homework' | 'review' | 'library' | 'worksheet' | 'textbook' | 'video'>('review');
  const [isTesting, setIsTesting] = useState(false);
  const [currentPath, setCurrentPath] = useState<any[]>([]);
  const [displayLibrary, setDisplayLibrary] = useState<any[]>([]);
  const [showReviewer, setShowReviewer] = useState(false);
  const [selectedList, setSelectedList] = useState<any[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [selectedTab, setSelectedTab] = useState<'problem' | 'board' | 'solution'>('problem');
  const [contentData, setContentData] = useState<string | null>(null);
  const [isContentLoading, setIsContentLoading] = useState(false);

  // 🌟 [사용자 요청] 10개 단위 문제 묶음 점프 탭 상태 관리
  const CHUNK_SIZE = 10;
  const [activeChunkIdx, setActiveChunkIdx] = useState<number>(0);

  const checkRecordHasStrategy = (record: any): boolean => {
    if (!record) return false;
    const fileId = record.solutionUrl || record.id;
    if (strategyMap && (strategyMap[record.id] === true || strategyMap[fileId] === true)) return true;
    if (strategyMap && (strategyMap[record.id] === false || strategyMap[fileId] === false)) return false;
    const cached = dataCache.current[`${record.id}_solution`] || dataCache.current[`${fileId}_solution`];
    if (cached) {
      return checkContentHasStrategy(cached);
    }
    return false;
  };

  const totalChunks = Math.ceil(selectedList.length / CHUNK_SIZE);
  const chunks = useMemo(() => {
    const list: Array<{
      chunkIdx: number;
      label: string;
      startIdx: number;
      endIdx: number;
      items: any[];
      hasStrategyCount: number;
      strategyQNums: string[];
    }> = [];
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, selectedList.length);
      const items = selectedList.slice(start, end);
      const stratItems = items.filter(it => checkRecordHasStrategy(it));
      const strategyQNums = stratItems.map(it => {
        const m = it.name.match(/(\d+)번/);
        return m ? `${m[1]}번` : it.name.replace(/\.html?$/i, '');
      });
      list.push({
        chunkIdx: i,
        label: `${start + 1} ~ ${end}`,
        startIdx: start,
        endIdx: end,
        items,
        hasStrategyCount: stratItems.length,
        strategyQNums,
      });
    }
    return list;
  }, [selectedList, totalChunks, strategyMap, dataCache]);

  const currentChunkData = chunks[activeChunkIdx] || chunks[0];
  const currentChunkItems = currentChunkData?.items || [];

  useEffect(() => {
    if (!selectedRecord || selectedList.length === 0) return;
    const recordIdx = selectedList.findIndex(r => r.id === selectedRecord.id);
    if (recordIdx >= 0) {
      const chunkIdx = Math.floor(recordIdx / CHUNK_SIZE);
      if (chunkIdx !== activeChunkIdx) {
        setActiveChunkIdx(chunkIdx);
      }
    }
  }, [selectedRecord, selectedList, activeChunkIdx]);

  const handleChunkClick = (chunk: (typeof chunks)[0]) => {
    setActiveChunkIdx(chunk.chunkIdx);
    if (chunk.items.length > 0) {
      const isSelectedInChunk = chunk.items.some(it => it.id === selectedRecord?.id);
      if (!isSelectedInChunk) {
        setSelectedRecord(chunk.items[0]);
        startStealthPrefetch(selectedList, chunk.startIdx, mode === 'library' ? 'html' : 'image');
      }
    }
  };

  // 🌟 [사용자 요청] 학생 복습 폴더 및 체크 항목 상태 관리
  const [reviewData, setReviewData] = useState<StudentReviewData>({ folders: [], items: [] });
  const [currentActiveFolder, setCurrentActiveFolder] = useState<any>(null);

  // 비번 잠금
  const [pwdVerified, setPwdVerified] = useState(false);
  const [pwdInput, setPwdInput] = useState('');
  const [pwdError, setPwdError] = useState(false);
  const [pwdErrorMsg, setPwdErrorMsg] = useState('');

  // 🌟 [사용자 요청] 선생님의 9분 무입력 자동로그아웃 개별/일괄 제어 상태 (true이면 9분 무입력 타이머 정지)
  const [isAutoLogoutDisabled, setIsAutoLogoutDisabled] = useState(false);

  // 🌟 [라이브러리 콘텐츠 분석 전용] 로그아웃 시 1회 플러시 호출을 위한 Ref
  const flushLibraryAnalyticsRef = useRef<(reason?: 'manual' | 'timeout' | 'exit') => void>(() => {});

  // 🛡️ 10분 무입력 자동 로그아웃 및 1계정 1로그인(단일 세션) 실시간 감지
  // 🌟 [시험 & 인강 & 선생님 자율설정 집중 모드]
  const { renderModals: renderSessionGuardModals } = useStudentSessionGuard({
    studentId: student?.id,
    studentName: student?.name,
    enabled: !!student?.id && (!student?.has_password && !student?.password || pwdVerified),
    pauseInactivityTimeout: mode === 'test' || mode === 'video' || isAutoLogoutDisabled,
    onLogout: (reason) => {
      // 🌟 [역연산 적용] 타임아웃 자동 로그아웃 시 방치 시간 차감 후 서버로 1회 전송
      flushLibraryAnalyticsRef.current(reason === 'timeout' ? 'timeout' : 'manual');
      setPwdVerified(false);
    },
  });

  // 🌟 [사용자 요청] 관리자(선생님)의 학생화면관리 설정에 따른 상단 메뉴 제어 상태
  const [menuConfig, setMenuConfig] = useState<StudentMenuConfig>(DEFAULT_MENU_CONFIG);

  useEffect(() => {
    // 1. 로컬 캐시 우선 반영 (깜빡임 최소화)
    const cached = localStorage.getItem('eduest_student_menu_config');
    if (cached) {
      try {
        setMenuConfig({ ...DEFAULT_MENU_CONFIG, ...JSON.parse(cached) });
      } catch (e) {}
    }

    // 2. 서버에서 최신 설정 가져오기
    fetch('/api/student/menu-config')
      .then(res => res.json())
      .then(data => {
        if (data?.config) {
          setMenuConfig(data.config);
          localStorage.setItem('eduest_student_menu_config', JSON.stringify(data.config));
        }
      })
      .catch(err => console.error('Menu config fetch error:', err));

    // 3. Supabase 단일 통합 실시간 채널 (메뉴 설정 + 세션가드 설정을 1개 채널로 통합해 동접/메시지 절감)
    const channel = supabase
      .channel('student_global_configs_realtime')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'exam_library',
        filter: 'drive_id=eq.student_menu_config_data',
      }, (payload: any) => {
        if (payload?.new?.file_data) {
          try {
            const parsed = JSON.parse(payload.new.file_data);
            const cfg: StudentMenuConfig = {
              test: parsed.test ?? true,
              test2: parsed.test2 ?? true,
              homework: parsed.homework ?? true,
              review: parsed.review ?? true,
              library: parsed.library ?? true,
              worksheet: parsed.worksheet ?? true,
              textbook: parsed.textbook ?? false,
              video: parsed.video ?? true,
            };
            setMenuConfig(cfg);
            localStorage.setItem('eduest_student_menu_config', JSON.stringify(cfg));
          } catch (e) {}
        }
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'exam_library',
        filter: 'drive_id=eq.student_session_guard_config_data',
      }, (payload: any) => {
        const curStudentId = studentMetaRef.current?.id;
        if (payload?.new?.file_data && curStudentId) {
          try {
            const parsed = JSON.parse(payload.new.file_data);
            if (Array.isArray(parsed.disabled_student_ids)) {
              setIsAutoLogoutDisabled(parsed.disabled_student_ids.includes(curStudentId));
            }
          } catch (e) {}
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // 🌟 [사용자 요청] 선생님의 9분 자동로그아웃 해제 여부 초기 조회
  useEffect(() => {
    if (!student?.id) return;

    fetch(`/api/student/session-guard-config?studentId=${student.id}`)
      .then(res => res.json())
      .then(data => {
        if (data?.success) {
          setIsAutoLogoutDisabled(Boolean(data.isDisabled));
        }
      })
      .catch(err => console.error('Session guard config fetch error:', err));
  }, [student?.id]);

  // 현재 모드가 관리자에 의해 비활성화된 경우, 남아있는 활성 메뉴 중 첫 번째로 자동 이동
  useEffect(() => {
    const isTestActive = menuConfig.test || menuConfig.test2;
    if (mode === 'test' && !isTestActive) {
      const preferredOrder: ('review' | 'homework' | 'library' | 'video')[] = ['review', 'homework', 'library', 'video'];
      const nextAvailable = preferredOrder.find(m => menuConfig[m]);
      if (nextAvailable) {
        setMode(nextAvailable);
      }
    } else if (mode !== 'test' && !menuConfig[mode]) {
      const preferredOrder: ('review' | 'homework' | 'test' | 'library' | 'video')[] = ['review', 'homework', 'test', 'library', 'video'];
      const nextAvailable = preferredOrder.find(m => m === 'test' ? isTestActive : menuConfig[m]);
      if (nextAvailable) {
        setMode(nextAvailable);
      }
    }
  }, [menuConfig, mode]);

  // 📡 [실시간 모니터링 센터] 일상 학습 활동 및 딴짓(자리 이탈) 실시간 추적 트래커
  const proctorChannelRef = useRef<any>(null);
  const debounceTimerRef = useRef<any>(null);
  const blurCheckTimerRef = useRef<any>(null);
  const enteredAtRef = useRef<number>(Date.now());
  const isAwayRef = useRef<boolean>(false);
  const awayStartedAtRef = useRef<number | undefined>(undefined);
  const [directAlertSignal, setDirectAlertSignal] = useState<DirectAlertSignal>(null);
  const [awayReturnEvent, setAwayReturnEvent] = useState<{ seq: number; awaySec: number } | null>(null);

  // 💡 [화면 꺼짐 강제 방지 (Screen Wake Lock)] 모니터링 대상자 또는 시험 모드 시 화면 꺼짐 강제 차단
  const wakeLockRef = useRef<any>(null);
  const [isWakeLockActive, setIsWakeLockActive] = useState<boolean>(false);
  const [isWakeLockEnforced, setIsWakeLockEnforced] = useState<boolean>(false);

  // 🎯 [실시간 감시 대상자 전용 가드] 감시 리스트에 등록된 학생만 핑/이탈/감시 교신 ON
  const [isMonitored, setIsMonitored] = useState<boolean>(false);
  const isMonitoredRef = useRef<boolean>(false);
  isMonitoredRef.current = isMonitored;
  const loadHomeStudyRulesRef = useRef<(() => void) | null>(null);

  const requestScreenWakeLock = useCallback(async () => {
    if (typeof window === 'undefined' || !('wakeLock' in navigator)) return;
    try {
      if (!wakeLockRef.current) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        setIsWakeLockActive(true);
        wakeLockRef.current.addEventListener('release', () => {
          wakeLockRef.current = null;
          setIsWakeLockActive(false);
        });
      }
    } catch (err) {
      // 탭 비활성화 또는 권한 제한 예외 무시
    }
  }, []);

  const releaseScreenWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setIsWakeLockActive(false);
    }
  }, []);

  // 모니터링 대상자(원격 강제)이거나 시험/영상 모드일 때 WakeLock 획득 및 유지
  useEffect(() => {
    const shouldKeepAwake = isWakeLockEnforced || mode === 'test' || mode === 'video';
    if (shouldKeepAwake) {
      requestScreenWakeLock();
    } else {
      releaseScreenWakeLock();
    }
  }, [isWakeLockEnforced, mode, requestScreenWakeLock, releaseScreenWakeLock]);

  // 가시성 복귀 시 자동 재획득 (W3C 권장 사양)
  useEffect(() => {
    const handleReacquire = () => {
      const shouldKeepAwake = isWakeLockEnforced || mode === 'test' || mode === 'video';
      if (document.visibilityState === 'visible' && shouldKeepAwake) {
        requestScreenWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleReacquire);
    window.addEventListener('focus', handleReacquire);
    return () => {
      document.removeEventListener('visibilitychange', handleReacquire);
      window.removeEventListener('focus', handleReacquire);
    };
  }, [isWakeLockEnforced, mode, requestScreenWakeLock]);

  // 🌟 [시험 응시 상태 연동] 자식 시험 컴포넌트(StudentTest2View)의 실시간 응시 상태
  const [testActivity, setTestActivity] = useState<{
    isTaking: boolean;
    isViewingResult?: boolean;
    examId?: string;
    examTitle?: string;
    bundleTitle?: string;
    round?: number;
    totalRounds?: number;
    isTreasure?: boolean;
    isInstallment?: boolean;
    setIndex?: number | null;
    totalSets?: number | null;
    setRound?: number | null;
    setTotalRounds?: number | null;
    score?: number;
    correctCount?: number;
    questionIdx?: number;
    totalQuestions?: number;
    isLockdownActive?: boolean;
    saveProgressToDb?: () => Promise<boolean>;
    exitToExamList?: () => void;
    pauseAndExitToMenu?: () => Promise<void>;
  }>({ isTaking: false });

  // 🌟 [오라버니 기획] 상단 슬라이드 다운 글로벌 메뉴 & DB 자동저장 모달 상태
  const [isTopMenuOpen, setIsTopMenuOpen] = useState<boolean>(false);
  const [isSavingModalOpen, setIsSavingModalOpen] = useState<boolean>(false);
  const [savingTargetMenu, setSavingTargetMenu] = useState<string>('');
  const [showLockdownAlertModal, setShowLockdownAlertModal] = useState<boolean>(false);

  const computeCurrentLocation = useCallback(() => {
    if (mode === 'test') {
      if (testActivity.isTaking) {
        return {
          title: `시험: ${testActivity.examTitle || '테스트 진행 중'}`,
          subDetail: testActivity.round ? `시험 응시 중 (${testActivity.round}회차)` : '시험 응시 중',
        };
      }
      if (testActivity.isViewingResult) {
        const hasInstallmentCoords =
          testActivity.isInstallment &&
          typeof testActivity.setIndex === 'number' &&
          typeof testActivity.setRound === 'number';
        const hasMultiRound =
          Boolean(testActivity.isTreasure) ||
          Boolean(testActivity.bundleTitle) ||
          (typeof testActivity.totalRounds === 'number' && testActivity.totalRounds > 1) ||
          (typeof testActivity.round === 'number' && testActivity.round > 1);
        const resultPrefix = hasInstallmentCoords
          ? `${testActivity.setIndex! + 1}묶음 ${testActivity.setRound}바퀴 `
          : hasMultiRound && testActivity.round
          ? `${testActivity.round}회차 `
          : '';
        const examLabel = `${testActivity.bundleTitle ? `[${testActivity.bundleTitle}] ` : ''}${testActivity.examTitle || '결과 열람'}`;
        return {
          title: `시험(Test) > ${resultPrefix}채점 결과 확인 중`,
          subDetail: examLabel,
        };
      }
      return {
        title: '시험(Test) > 시험지 목록 탐색 중',
        subDetail: '응시 대기',
      };
    }

    if (mode === 'video') {
      return {
        title: '유용한 영상강의 시청 중',
        subDetail: '동영상 학습',
      };
    }

    if (mode === 'worksheet') {
      return {
        title: '학습지 학습 중',
        subDetail: '보충 학습지',
      };
    }

    if (mode === 'textbook') {
      return {
        title: '내 교재 학습 중',
        subDetail: '배정 교재 열람',
      };
    }

    if (mode === 'library') {
      if (showReviewer) {
        const folderName = currentActiveFolder?.name || (currentPath.length > 0 ? currentPath[currentPath.length - 1].name : '라이브러리');
        const docName = selectedRecord?.name ? selectedRecord.name.replace(/\.html?$/i, '') : '문항 확인 중';
        const subDetail = selectedTab === 'solution' ? '해설 열람' : '문제 원본';
        return {
          title: `라이브러리 > [${folderName}] > ${docName}`,
          subDetail,
        };
      } else {
        const pathStr = currentPath.length > 0 ? currentPath.map((f: any) => f.name).join(' > ') : '홈 화면';
        return {
          title: `라이브러리 > ${pathStr}`,
          subDetail: '폴더 탐색 중',
        };
      }
    }

    if (mode === 'review') {
      if (showReviewer) {
        const docName = selectedRecord?.name ? selectedRecord.name.replace(/\.html?$/i, '') : '복습 문항';
        return {
          title: `복습(Review) > ${docName}`,
          subDetail: selectedTab === 'solution' ? '해설 복습' : '문제 원본',
        };
      } else {
        return {
          title: '복습(Review) > 오답노트 보관함',
          subDetail: undefined,
        };
      }
    }

    if (mode === 'homework') {
      return {
        title: '숙제(Homework) > 과제 목록 확인 중',
        subDetail: undefined,
      };
    }

    return {
      title: '에듀이스트 홈',
      subDetail: undefined,
    };
  }, [mode, showReviewer, currentActiveFolder, currentPath, selectedRecord, selectedTab, testActivity]);

  const sendActivityBroadcastRef = useRef<((forceImmediate?: boolean, overrideAway?: boolean) => void) | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const computeCurrentLocationRef = useRef(computeCurrentLocation);
  computeCurrentLocationRef.current = computeCurrentLocation;
  const studentMetaRef = useRef(student);
  studentMetaRef.current = student;
  const testActivityRef = useRef(testActivity);
  testActivityRef.current = testActivity;
  const lastLocationKeyRef = useRef<string>('');
  const isWakeLockActiveRef = useRef<boolean>(isWakeLockActive);
  isWakeLockActiveRef.current = isWakeLockActive;

  const sendActivityBroadcast = useCallback((forceImmediate = false, overrideAway?: boolean) => {
    if (!student?.id || !isMonitoredRef.current) return;
    const channel = proctorChannelRef.current || getProctoringChannel();
    if (channel && !proctorChannelRef.current) {
      proctorChannelRef.current = channel;
    }
    if (!channel) return;

    const buildPayload = () => {
      const curMode = modeRef.current;
      const curLoc = computeCurrentLocationRef.current();
      const curTestAct = testActivityRef.current;
      const curStudent = studentMetaRef.current || student;
      const currentIsAway = overrideAway !== undefined ? overrideAway : isAwayRef.current;
      const isTakingNow = curMode === 'test' && Boolean(curTestAct?.isTaking);
      const isViewingResultNow = curMode === 'test' && Boolean(curTestAct?.isViewingResult);
      const locKey = `${curMode}|${curLoc.title}|${curLoc.subDetail || ''}`;
      if (lastLocationKeyRef.current !== locKey) {
        lastLocationKeyRef.current = locKey;
        enteredAtRef.current = Date.now();
      }
      return {
        student_id: curStudent.id,
        student_name: curStudent.name,
        student_grade: curStudent.grade,
        mode: curMode,
        is_taking_test: isTakingNow,
        is_viewing_result: isViewingResultNow,
        exam_id: isTakingNow ? curTestAct?.examId : undefined,
        exam_title: isTakingNow || isViewingResultNow ? curTestAct?.examTitle : undefined,
        bundle_title: isTakingNow || isViewingResultNow ? curTestAct?.bundleTitle : undefined,
        round: isTakingNow || isViewingResultNow ? curTestAct?.round : undefined,
        total_rounds: isViewingResultNow ? curTestAct?.totalRounds : undefined,
        is_treasure: isViewingResultNow ? curTestAct?.isTreasure : undefined,
        is_installment: isTakingNow || isViewingResultNow ? curTestAct?.isInstallment : undefined,
        set_index: isTakingNow || isViewingResultNow ? curTestAct?.setIndex : undefined,
        total_sets: isTakingNow || isViewingResultNow ? curTestAct?.totalSets : undefined,
        set_round: isTakingNow || isViewingResultNow ? curTestAct?.setRound : undefined,
        set_total_rounds: isTakingNow || isViewingResultNow ? curTestAct?.setTotalRounds : undefined,
        result_score: isViewingResultNow ? curTestAct?.score : undefined,
        result_correct_count: isViewingResultNow ? curTestAct?.correctCount : undefined,
        result_total_questions: isViewingResultNow ? curTestAct?.totalQuestions : undefined,
        location_title: curLoc.title,
        sub_detail: curLoc.subDetail,
        is_away: currentIsAway,
        away_started_at: currentIsAway ? (awayStartedAtRef.current || Date.now()) : undefined,
        entered_at: enteredAtRef.current,
        updated_at: new Date().toISOString(),
        is_wake_lock_active: Boolean(wakeLockRef.current || isWakeLockActiveRef.current),
      };
    };

    // 즉시 전송인 경우 (이탈/복귀/메뉴전환/선생님 핑 응답)
    if (forceImmediate) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      channel.send({
        type: 'broadcast',
        event: 'activity_sync',
        payload: buildPayload(),
      });
      return;
    }

    // 세부 위치 변경 시 1.5초 디바운스 후 최신 상태 스냅샷 전송
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      if (!isMonitoredRef.current) return;
      const targetChan = proctorChannelRef.current || getProctoringChannel();
      if (targetChan) {
        targetChan.send({
          type: 'broadcast',
          event: 'activity_sync',
          payload: buildPayload(),
        });
      }
    }, 1500);
  }, [student]);

  sendActivityBroadcastRef.current = sendActivityBroadcast;

  // 실시간 채널 연결 및 감시 대상자 전용 딴짓/이탈 감지 이벤트
  useEffect(() => {
    if (!student?.id) return;
    const currentStudentId = student.id;
    let isCancelled = false;

    proctorChannelRef.current = getProctoringChannel();

    // 최초 진입 시 DB 공용 감시 명단에서 현재 학생이 실시간 감시 대상인지 1회 확인
    fetch(`/api/monitoring/targets?studentId=${encodeURIComponent(currentStudentId)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (isCancelled || !data?.success) return;
        const monitored = Boolean(data.isMonitored);
        isMonitoredRef.current = monitored;
        setIsMonitored(monitored);
        setIsWakeLockEnforced(monitored);
        if (monitored) {
          sendActivityBroadcastRef.current?.(true);
        }
      })
      .catch(() => {});

    const applyMonitoringState = (isTarget: boolean, enforceWakeLock = true) => {
      const wasMonitored = isMonitoredRef.current;
      isMonitoredRef.current = isTarget;
      setIsMonitored(isTarget);
      setIsWakeLockEnforced(isTarget && enforceWakeLock);

      if (!isTarget) {
        isAwayRef.current = false;
        awayStartedAtRef.current = undefined;
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
      } else if (!wasMonitored) {
        sendActivityBroadcastRef.current?.(true);
      }
    };

    const unsubscribeRoom = subscribeProctoringRoom(
      {
        // 선생님 화면에서 전체 상태 동기화 요청(Ping) 시: 대상 목록에 포함된 학생만 회신!
        ping_students: (payload: any) => {
          const p = payload?.payload;
          if (p && Array.isArray(p.target_student_ids)) {
            const isTarget = p.target_student_ids.includes(currentStudentId);
            applyMonitoringState(isTarget, Boolean(p.enforce_wake_lock ?? true));
            if (isTarget) {
              sendActivityBroadcastRef.current?.(true);
            }
          } else if (isMonitoredRef.current) {
            sendActivityBroadcastRef.current?.(true);
          }
        },
        // 💡 [실시간 모니터링 연동] 선생님의 감시 리스트 추가/제거 즉시 ON/OFF 전환
        sync_monitored_targets: (payload: any) => {
          const p = payload?.payload;
          if (p && Array.isArray(p.target_student_ids)) {
            const isTarget = p.target_student_ids.includes(currentStudentId);
            applyMonitoringState(isTarget, Boolean(p.enforce_wake_lock ?? true));
          }
        },
        // 🏡 가정학습 제외 규칙 변경 시 즉시 재조회 (60초 폴링 대체)
        home_study_rules_updated: () => {
          loadHomeStudyRulesRef.current?.();
        },
        // 🌟 [사용자 요청] 선생님의 9분 자동로그아웃 실시간 토글 브로드캐스트 수신
        toggle_student_session_guard: (payload: any) => {
          const p = payload?.payload;
          if (!p) return;
          if (p.action === 'DISABLE_ALL') {
            setIsAutoLogoutDisabled(true);
          } else if (p.action === 'ENABLE_ALL') {
            setIsAutoLogoutDisabled(false);
          } else if (p.student_id === currentStudentId) {
            setIsAutoLogoutDisabled(Boolean(p.disabled));
          }
        },
        // 🚨 [무음 다이렉트 경고] 선생님 실시간 경고 발송/해제 수신
        direct_alert_send: (payload: any) => {
          const p = payload?.payload;
          if (!p) return;
          const list: DirectAlertPayload[] = Array.isArray(p.alerts) ? p.alerts : p.alert ? [p.alert] : [];
          const mine = list.find((item) => item.student_id === currentStudentId);
          if (mine) {
            setDirectAlertSignal((prev) => ({
              type: 'send',
              alert: mine,
              seq: (prev?.seq || 0) + 1,
            }));
          }
        },
        direct_alert_clear: (payload: any) => {
          const p = payload?.payload;
          if (!p) return;
          const ids: string[] = Array.isArray(p.student_ids)
            ? p.student_ids
            : p.student_id
            ? [p.student_id]
            : [];
          if (ids.includes(currentStudentId)) {
            setDirectAlertSignal((prev) => ({
              type: 'clear',
              seq: (prev?.seq || 0) + 1,
            }));
          }
        },
      },
      () => {
        if (isMonitoredRef.current) {
          sendActivityBroadcastRef.current?.(true);
        }
      }
    );

    // 감시 대상자인 경우에만 25초 주기 heartbeat 송신 (비대상자는 네트워크 0)
    const activityHeartbeat = setInterval(() => {
      if (!isMonitoredRef.current) return;
      if (modeRef.current === 'test' && testActivityRef.current?.isTaking) return;
      sendActivityBroadcastRef.current?.(true);
    }, 25000);

    const handleReturnFromAway = () => {
      if (!isMonitoredRef.current) {
        awayStartedAtRef.current = undefined;
        return;
      }
      const curStudent = studentMetaRef.current;
      if (awayStartedAtRef.current && curStudent?.id) {
        const durationSec = Math.round((Date.now() - awayStartedAtRef.current) / 1000);
        const startedIso = new Date(awayStartedAtRef.current).toISOString();
        const endedIso = new Date().toISOString();
        awayStartedAtRef.current = undefined;

        // 복귀 매복 경고 및 집중 검증 위반 체크 트리거
        setAwayReturnEvent((prev) => ({
          seq: (prev?.seq || 0) + 1,
          awaySec: durationSec,
        }));

        if (durationSec >= 3) {
          const loc = computeCurrentLocationRef.current();
          fetch('/api/monitoring/away-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'create',
              log: {
                student_id: curStudent.id,
                student_name: curStudent.name,
                student_grade: curStudent.grade,
                started_at: startedIso,
                ended_at: endedIso,
                duration_sec: durationSec,
                context: modeRef.current,
                location_title: loc.title,
              },
            }),
          })
            .then((r) => r.json())
            .then((res) => {
              const targetChan = proctorChannelRef.current || getProctoringChannel();
              if (res.success && res.log && targetChan) {
                targetChan.send({
                  type: 'broadcast',
                  event: 'away_log_created',
                  payload: res.log,
                });
              }
            })
            .catch(() => {});
        }
      }
    };

    // 딴짓 / 외부 사이트 이탈 감지 (감시 대상자 & mode !== 'test' 일 때만)
    const handleVisibilityChange = () => {
      if (!isMonitoredRef.current || modeRef.current === 'test') return;

      if (document.hidden) {
        if (blurCheckTimerRef.current) clearTimeout(blurCheckTimerRef.current);
        isAwayRef.current = true;
        awayStartedAtRef.current = Date.now();
        sendActivityBroadcastRef.current?.(true, true);
      } else {
        if (blurCheckTimerRef.current) clearTimeout(blurCheckTimerRef.current);
        handleReturnFromAway();
        isAwayRef.current = false;
        sendActivityBroadcastRef.current?.(true, false);
      }
    };

    const handleBlur = () => {
      if (!isMonitoredRef.current || modeRef.current === 'test') return;
      
      // 🌟 [중요] 동영상(YouTube iframe / 내장 플레이어) 클릭 시 발생하는 window.blur 방어
      if (blurCheckTimerRef.current) clearTimeout(blurCheckTimerRef.current);
      blurCheckTimerRef.current = setTimeout(() => {
        if (!isMonitoredRef.current) return;
        if (typeof document !== 'undefined' && document.activeElement && document.activeElement.tagName === 'IFRAME') {
          return;
        }
        if (typeof document !== 'undefined' && !document.hidden && modeRef.current === 'video') {
          return;
        }
        if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) {
          isAwayRef.current = true;
          if (!awayStartedAtRef.current) awayStartedAtRef.current = Date.now();
          sendActivityBroadcastRef.current?.(true, true);
        }
      }, 150);
    };

    const handleFocus = () => {
      if (!isMonitoredRef.current || modeRef.current === 'test') return;
      if (blurCheckTimerRef.current) clearTimeout(blurCheckTimerRef.current);
      handleReturnFromAway();
      isAwayRef.current = false;
      sendActivityBroadcastRef.current?.(true, false);
    };

    const handleBeforeUnload = () => {
      if (!isMonitoredRef.current) return;
      const targetChan = proctorChannelRef.current || getProctoringChannel();
      const curStudent = studentMetaRef.current;
      if (targetChan && curStudent?.id) {
        targetChan.send({
          type: 'broadcast',
          event: 'activity_sync',
          payload: {
            student_id: curStudent.id,
            student_name: curStudent.name,
            student_grade: curStudent.grade,
            mode: 'idle',
            location_title: '오프라인 (종료)',
            is_away: true,
            away_started_at: Date.now(),
            entered_at: Date.now(),
            updated_at: new Date().toISOString(),
          },
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      isCancelled = true;
      clearInterval(activityHeartbeat);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (blurCheckTimerRef.current) clearTimeout(blurCheckTimerRef.current);
      unsubscribeRoom();
    };
  }, [student?.id]);

  // 🌟 [실시간 메뉴 이동 동기화] 감시 대상자인 경우에만 모드/시험 전환 즉시 알림
  useEffect(() => {
    if (student?.id && isMonitored) {
      sendActivityBroadcast(true);
    }
  }, [
    student?.id,
    isMonitored,
    mode,
    testActivity.isTaking,
    testActivity.isViewingResult,
    testActivity.examTitle,
    testActivity.bundleTitle,
    testActivity.round,
    testActivity.totalRounds,
    testActivity.isTreasure,
    testActivity.isInstallment,
    testActivity.setIndex,
    testActivity.totalSets,
    testActivity.setRound,
    testActivity.setTotalRounds,
    testActivity.score,
    sendActivityBroadcast,
  ]);

  // 위치/세부문항 변경 시 1.5초 디바운스 트리거 (감시 대상자 & mode !== 'test' 한정)
  useEffect(() => {
    if (student?.id && isMonitored && mode !== 'test') {
      sendActivityBroadcast(false);
    }
  }, [student?.id, isMonitored, mode, currentPath, currentActiveFolder?.name, showReviewer, selectedRecord?.id, selectedTab, sendActivityBroadcast]);

  // =========================================================================
  // 🏡 [가정·자기주도 학습 분석] 학원 수업 제외 필터 및 가정 체류시간 누적기 (트랙 2)
  // =========================================================================
  const homeStudyRulesRef = useRef<HomeStudyRulesConfig | null>(null);
  const homeStudyAccumulatorRef = useRef<{
    started_at: string;
    activities: Map<string, { mode: 'library' | 'review' | 'test' | 'video' | 'homework' | 'idle'; title: string; sub_detail?: string; duration_sec: number }>;
    total_sec: number;
  }>({
    started_at: new Date().toISOString(),
    activities: new Map(),
    total_sec: 0,
  });

  // 제외 규칙 초기 1회 로드 + 교사 저장 시 실시간 브로드캐스트로만 갱신 (60초 폴링 제거!)
  useEffect(() => {
    const loadRules = () => {
      fetch('/api/monitoring/home-study/rules')
        .then(res => res.json())
        .then(data => {
          if (data.success && data.rules) {
            homeStudyRulesRef.current = data.rules;
          } else {
            homeStudyRulesRef.current = DEFAULT_HOME_STUDY_RULES;
          }
        })
        .catch(() => {
          homeStudyRulesRef.current = DEFAULT_HOME_STUDY_RULES;
        });
    };

    loadHomeStudyRulesRef.current = loadRules;
    loadRules();

    return () => {
      loadHomeStudyRulesRef.current = null;
    };
  }, []);

  // 누적된 가정 학습 세션을 서버에 플러시(저장)하는 함수
  const flushHomeStudySession = useCallback((useBeacon = false) => {
    if (!student?.id) return;
    const acc = homeStudyAccumulatorRef.current;
    if (!acc || acc.total_sec < 10) return; // 10초 미만 미세 체류는 스킵

    const activityList: ActivitySpan[] = Array.from(acc.activities.values());
    if (activityList.length === 0) return;

    const payload = {
      studentId: student.id,
      studentName: student.name,
      studentGrade: student.grade,
      session: {
        started_at: acc.started_at,
        ended_at: new Date().toISOString(),
        duration_sec: acc.total_sec,
        activities: activityList,
      },
    };

    // 누적기 리셋
    homeStudyAccumulatorRef.current = {
      started_at: new Date().toISOString(),
      activities: new Map(),
      total_sec: 0,
    };

    const url = '/api/monitoring/home-study/sessions';
    if (useBeacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      try {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
        return;
      } catch {}
    }

    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }, [student?.id, student?.name, student?.grade]);

  // 가정 학습 세션 타이머 (1초 주기 체크, 학원 수업 시간대면 누적 일시정지!)
  useEffect(() => {
    if (!student?.id) return;

    const timer = setInterval(() => {
      // 딴짓(자리이탈, 탭 비활성) 중이면 누적하지 않음
      if (isAwayRef.current || document.hidden) return;

      const now = new Date();
      const excluded = isTimeExcluded(
        now, 
        student.id, 
        student.grade, 
        homeStudyRulesRef.current
      );

      // 🚫 학원 수업 시간대면 가정 학습 타이머는 정지(Pause)!
      if (excluded) return;

      // ✅ 학원 밖(가정/독서실)이면 현재 활동 시간 누적
      const loc = computeCurrentLocation();
      const actKey = `${mode}_${loc.title}`;
      const acc = homeStudyAccumulatorRef.current;

      acc.total_sec += 1;
      const existing = acc.activities.get(actKey);
      if (existing) {
        existing.duration_sec += 1;
      } else {
        acc.activities.set(actKey, {
          mode: mode as any,
          title: loc.title,
          sub_detail: loc.subDetail,
          duration_sec: 1,
        });
      }

      // 3분마다(180초) 자동 주기적 번들 플러시
      if (acc.total_sec >= 180) {
        flushHomeStudySession();
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [student?.id, student?.grade, mode, computeCurrentLocation, flushHomeStudySession]);

  // 탭 닫기, 페이지 이동 시 잔여 누적 세션 Beacon 플러시
  useEffect(() => {
    const handleFlushOnExit = () => {
      flushHomeStudySession(true);
    };

    window.addEventListener('beforeunload', handleFlushOnExit);
    window.addEventListener('pagehide', handleFlushOnExit);

    return () => {
      window.removeEventListener('beforeunload', handleFlushOnExit);
      window.removeEventListener('pagehide', handleFlushOnExit);
      flushHomeStudySession(true);
    };
  }, [flushHomeStudySession]);

  // =========================================================================
  // 📚 [라이브러리 콘텐츠 활용 분석 전용 파이프라인] (로그아웃 기점 역연산 배치)
  // - 기존 실시간 감시 및 가정학습 분석과 완전 격리
  // - 학원 수업 시간표(isTimeExcluded)와 무관하게 24시간 1초 단위로 독립 누적
  // - 타임아웃 자동 로그아웃 시 10분 방치시간 역연산 차감 후 1회 전송
  // =========================================================================
  const libraryAccumulatorRef = useRef<{
    started_at: string;
    last_active_time: number;
    last_item_key: string | null;
    items: Map<string, LibrarySessionActivityItem>;
  }>({
    started_at: new Date().toISOString(),
    last_active_time: Date.now(),
    last_item_key: null,
    items: new Map(),
  });

  // 사용자 인터랙션(터치, 클릭, 키다운, 스크롤) 시 활성 시각 갱신
  useEffect(() => {
    const handleUserTouch = () => {
      libraryAccumulatorRef.current.last_active_time = Date.now();
    };
    const events = ['touchstart', 'mousedown', 'keydown', 'scroll', 'click'];
    events.forEach(evt => window.addEventListener(evt, handleUserTouch, { passive: true }));
    return () => {
      events.forEach(evt => window.removeEventListener(evt, handleUserTouch));
    };
  }, []);

  // 라이브러리 세션 플러시 함수 (로그아웃, 탭 종료, 모드 변경 시 호출)
  const flushLibraryAnalyticsSession = useCallback((reason: 'manual' | 'timeout' | 'exit' = 'manual') => {
    if (!student?.id) return;
    const acc = libraryAccumulatorRef.current;
    if (!acc || acc.items.size === 0) return;

    // 🌟 [역연산 핵심 로직] 타임아웃 무입력 자동 로그아웃 시 방치된 시간(idleSec)을 마지막 문항에서 차감!
    if (reason === 'timeout' && acc.last_item_key) {
      const idleMs = Math.max(0, Date.now() - acc.last_active_time);
      const idleSec = Math.floor(idleMs / 1000);
      const lastItem = acc.items.get(acc.last_item_key);
      if (lastItem && idleSec > 0) {
        lastItem.durationSec = Math.max(0, lastItem.durationSec - idleSec);
      }
    }

    const validItems: LibrarySessionActivityItem[] = Array.from(acc.items.values()).filter(
      item => (item.durationSec || 0) > 0 || (item.openCount || 0) > 0
    );

    if (validItems.length === 0) return;

    const payload = {
      studentId: student.id,
      studentName: student.name,
      studentGrade: student.grade,
      session: {
        started_at: acc.started_at,
        ended_at: new Date().toISOString(),
        items: validItems,
      },
    };

    // 누적기 리셋
    libraryAccumulatorRef.current = {
      started_at: new Date().toISOString(),
      last_active_time: Date.now(),
      last_item_key: null,
      items: new Map(),
    };

    try {
      localStorage.removeItem(`eduest_lib_pending_${student.id}`);
    } catch {}

    const url = '/api/monitoring/library-analytics/sessions';
    if (reason === 'exit' && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      try {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
        return;
      } catch {}
    }

    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }, [student?.id, student?.name, student?.grade]);

  // 상단 useStudentSessionGuard 콜백 연동용 Ref 등록
  useEffect(() => {
    flushLibraryAnalyticsRef.current = flushLibraryAnalyticsSession;
  }, [flushLibraryAnalyticsSession]);

  // 라이브러리 전용 1초 인터벌 타이머
  useEffect(() => {
    if (!student?.id) return;

    const timer = setInterval(() => {
      // 딴짓 중이거나 브라우저 탭 비활성이면 누적 일시정지
      if (isAwayRef.current || document.hidden) return;

      // 오직 라이브러리 모드에서만 누적! (학원 수업 시간표와 무관하게 24시간 작동)
      if (mode !== 'library') return;

      const activeFolder = currentActiveFolder || (currentPath.length > 0 ? currentPath[currentPath.length - 1] : null);
      const folderDriveId = activeFolder?.drive_id || activeFolder?.id || 'library_root';
      const folderName = activeFolder?.name || '라이브러리';
      const folderParentPath = currentPath.length > 0 ? currentPath.map((p: any) => p.name).join(' > ') : '';
      const isDoc = showReviewer && selectedRecord?.name;
      const fileName = isDoc ? selectedRecord.name.replace(/\.html?$/i, '') : '__folder_explore__';
      const fileId = selectedRecord?.id || selectedRecord?.drive_id;
      const docDisplayName = isDoc ? selectedRecord.name : undefined;
      const itemKey = `${folderDriveId}___${fileName}`;

      const acc = libraryAccumulatorRef.current;
      let item = acc.items.get(itemKey);
      if (!item) {
        item = {
          folderDriveId,
          folderName,
          folderParentPath,
          fileId,
          fileName,
          docDisplayName,
          durationSec: 0,
          openCount: 0,
          solutionViews: 0,
        };
        acc.items.set(itemKey, item);
      }

      item.durationSec += 1;

      // 이전 문항/폴더와 위치가 달라졌을 때 진입 횟수 누적
      if (acc.last_item_key !== itemKey) {
        item.openCount += 1;
        if (selectedTab === 'solution') {
          item.solutionViews += 1;
        }
        acc.last_item_key = itemKey;
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [student?.id, mode, showReviewer, selectedRecord, currentActiveFolder, currentPath, selectedTab]);

  // 1분 주기 로컬스토리지 스냅샷 (비정상 앱 종료 대비)
  useEffect(() => {
    if (!student?.id) return;
    const backupTimer = setInterval(() => {
      const acc = libraryAccumulatorRef.current;
      if (acc.items.size > 0) {
        const validItems = Array.from(acc.items.values()).filter(
          i => (i.durationSec || 0) > 0 || (i.openCount || 0) > 0
        );
        if (validItems.length > 0) {
          try {
            localStorage.setItem(`eduest_lib_pending_${student.id}`, JSON.stringify({
              started_at: acc.started_at,
              items: validItems,
            }));
          } catch {}
        }
      }
    }, 60000);

    return () => clearInterval(backupTimer);
  }, [student?.id]);

  // 컴포넌트 마운트 시 이전 미전송 데이터 복구(Reconciliation)
  useEffect(() => {
    if (!student?.id) return;
    try {
      const pendingRaw = localStorage.getItem(`eduest_lib_pending_${student.id}`);
      if (pendingRaw) {
        const pending = JSON.parse(pendingRaw);
        if (pending && Array.isArray(pending.items) && pending.items.length > 0) {
          fetch('/api/monitoring/library-analytics/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              studentId: student.id,
              studentName: student.name,
              studentGrade: student.grade,
              session: {
                started_at: pending.started_at || new Date().toISOString(),
                ended_at: new Date().toISOString(),
                items: pending.items,
              },
            }),
            keepalive: true,
          }).then(() => {
            localStorage.removeItem(`eduest_lib_pending_${student.id}`);
          }).catch(() => {});
        }
      }
    } catch {}
  }, [student?.id, student?.name, student?.grade]);

  // 브라우저 탭 닫기, 페이지 전환 시 Beacon 1회 플러시
  useEffect(() => {
    const handleExit = () => {
      flushLibraryAnalyticsSession('exit');
    };
    window.addEventListener('beforeunload', handleExit);
    window.addEventListener('pagehide', handleExit);
    return () => {
      window.removeEventListener('beforeunload', handleExit);
      window.removeEventListener('pagehide', handleExit);
      flushLibraryAnalyticsSession('exit');
    };
  }, [flushLibraryAnalyticsSession]);

  // 학생 복습 데이터 로드 (Local Cache -> Cloud DB 실시간 동기화)
  useEffect(() => {
    if (!resolvedParams.id) return;

    const syncReviewFromCloud = () => {
      fetch(`/api/student/review?studentId=${resolvedParams.id}`)
        .then(res => res.json())
        .then(data => {
          if (data.reviewData) {
            const rawFolders: ReviewFolder[] = Array.isArray(data.reviewData.folders) ? data.reviewData.folders : [];
            const rawItems: ReviewItem[] = Array.isArray(data.reviewData.items) ? data.reviewData.items : [];

            // 문항이 전혀 없는 경우 잔여 유령 폴더도 함께 완전 비움
            let cleanFolders: ReviewFolder[] = rawFolders;
            if (rawItems.length === 0) {
              cleanFolders = [];
            } else {
              // 남아있는 문항이 참조하는 폴더 및 하위 계층만 유지
              const activeFolderIds = new Set(rawItems.map(i => i.folderId).filter(Boolean));
              const activeFolderNames = new Set(rawItems.map(i => i.folderName).filter(Boolean));
              cleanFolders = rawFolders.filter(f =>
                activeFolderIds.has(f.id) ||
                activeFolderNames.has(f.name) ||
                rawFolders.some(child => child.parentId === f.id && activeFolderIds.has(child.id))
              );
            }

            const cleanData: StudentReviewData = {
              folders: cleanFolders,
              items: rawItems,
            };

            setReviewData(cleanData);
            localStorage.setItem(`student_review_${resolvedParams.id}`, JSON.stringify(cleanData));
          }
        })
        .catch(err => console.error('Review data fetch error:', err));
    };

    // 1. 최초 로컬 캐시 적용 (문항 0개면 유령 폴더 제거)
    const local = localStorage.getItem(`student_review_${resolvedParams.id}`);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed.items) && parsed.items.length === 0) {
          parsed.folders = [];
        }
        setReviewData(parsed);
      } catch (e) {}
    }

    // 2. 서버 최신 데이터 동기화
    syncReviewFromCloud();

    // 3. 윈도우 포커스 / 탭 전환 시 선생님 변경사항 실시간 재동기화
    window.addEventListener('focus', syncReviewFromCloud);
    return () => {
      window.removeEventListener('focus', syncReviewFromCloud);
    };
  }, [resolvedParams.id]);

  const saveReviewData = async (newData: StudentReviewData) => {
    // 문항이 0개라면 유령 폴더가 남지 않도록 폴더도 함께 비움
    let cleanData = newData;
    if (Array.isArray(newData.items) && newData.items.length === 0) {
      cleanData = { folders: [], items: [] };
    }
    setReviewData(cleanData);
    localStorage.setItem(`student_review_${resolvedParams.id}`, JSON.stringify(cleanData));

    try {
      await fetch('/api/student/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: resolvedParams.id,
          reviewData: cleanData,
        }),
      });
    } catch (err) {
      console.error('Failed to sync review data to cloud:', err);
    }
  };

  const isRecordChecked = (recordId: string) => {
    return reviewData.items.some(item => item.fileId === recordId);
  };

  // 🌟 [2번 스샷 반영] 개별 문제 체크박스 토글 -> 해당 회차 폴더에 자동 추가/제거
  const handleToggleRecordReview = (record: any) => {
    const isChecked = isRecordChecked(record.id);
    const folderName = currentActiveFolder?.name || '라이브러리 복습';

    if (isChecked) {
      const nextItems = reviewData.items.filter(item => item.fileId !== record.id);
      saveReviewData({
        ...reviewData,
        items: nextItems,
      });
    } else {
      let folder = reviewData.folders.find(f => f.name === folderName);
      let nextFolders = [...reviewData.folders];
      if (!folder) {
        folder = {
          id: `folder_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
          name: folderName,
          createdAt: new Date().toISOString(),
        };
        nextFolders.push(folder);
      }

      const isRealUrl = (u?: string) => Boolean(u && (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('data:image/')));
      const resolvedProblemUrl = isRealUrl(record.problemUrl)
        ? record.problemUrl
        : (record.question_image_drive_id ? `https://lh3.googleusercontent.com/d/${record.question_image_drive_id}` : undefined);

      const newItem: ReviewItem = {
        id: `review_${record.id}`,
        fileId: record.id,
        name: record.name,
        folderId: folder.id,
        folderName: folder.name,
        solutionUrl: record.solutionUrl || record.id,
        problemUrl: resolvedProblemUrl,
        type: 'html',
        addedAt: new Date().toISOString(),
      };

      saveReviewData({
        folders: nextFolders,
        items: [...reviewData.items, newItem],
      });
    }
  };

  // 현재 폴더 전체 담기
  const handleSelectAllInCurrentFolder = () => {
    const folderName = currentActiveFolder?.name || '라이브러리 복습';
    let folder = reviewData.folders.find(f => f.name === folderName);
    let nextFolders = [...reviewData.folders];
    if (!folder) {
      folder = {
        id: `folder_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        name: folderName,
        createdAt: new Date().toISOString(),
      };
      nextFolders.push(folder);
    }

    const currentFolderItemsMap = new Set(reviewData.items.map(i => i.fileId));
    const newItemsToAdd: ReviewItem[] = [];
    const isRealUrl = (u?: string) => Boolean(u && (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('data:image/')));

    selectedList.forEach(record => {
      if (!currentFolderItemsMap.has(record.id)) {
        const resolvedProblemUrl = isRealUrl(record.problemUrl)
          ? record.problemUrl
          : (record.question_image_drive_id ? `https://lh3.googleusercontent.com/d/${record.question_image_drive_id}` : undefined);

        newItemsToAdd.push({
          id: `review_${record.id}`,
          fileId: record.id,
          name: record.name,
          folderId: folder!.id,
          folderName: folder!.name,
          solutionUrl: record.solutionUrl || record.id,
          problemUrl: resolvedProblemUrl,
          type: 'html',
          addedAt: new Date().toISOString(),
        });
      }
    });

    saveReviewData({
      folders: nextFolders,
      items: [...reviewData.items, ...newItemsToAdd],
    });
  };

  // 현재 폴더 전체 해제
  const handleDeselectAllInCurrentFolder = () => {
    const selectedIds = new Set(selectedList.map(r => r.id));
    const nextItems = reviewData.items.filter(item => !selectedIds.has(item.fileId));
    saveReviewData({
      ...reviewData,
      items: nextItems,
    });
  };

  // 🌟 [2번 스샷 반영] 윈도우 탐색기에서 문제 클릭 시 문제 풀이 화면 열기
  const handleOpenFileForReview = (file: ReviewItem, fileList: ReviewItem[]) => {
    const mappedList = fileList.map(item => ({
      id: item.fileId,
      name: item.name,
      drive_id: item.fileId,
      solutionUrl: item.solutionUrl || item.fileId,
      problemUrl: item.problemUrl || item.fileId,
    }));
    const activeRecord = mappedList.find(r => r.id === file.fileId) || mappedList[0];
    setSelectedList(mappedList);
    setSelectedRecord(activeRecord);
    // 풀이 보기 클릭 시 해설(solution)이 기본으로 표시되도록 설정
    setSelectedTab(file.solutionUrl ? 'solution' : 'problem');
    setShowReviewer(true);
    startStealthPrefetch(mappedList, 0, file.type);
    scanStrategyForItems(mappedList);
  };

  // 라이브러리 초기 진입 (student 객체 실시간 갱신 시 탐색 위치가 초기화되지 않도록 grade 단위 1회 초기화 + 타 학년 루트 지원)
  const initializedLibraryGradeRef = useRef<string | null>(null);
  const hasUserNavigatedLibraryRef = useRef<boolean>(false);
  const lastCrossGradeSignatureRef = useRef<string>('');

  const gradeRootFolder = useMemo(() => {
    if (!examLibrary.length || !student?.grade) return null;
    return (
      examLibrary.find(
        f =>
          f.grade === student.grade &&
          (!f.parent_id || f.parent_id === '1W1s2wPQnwXQI-i3Cwc8g1RfsajEGW-UC' || f.name?.includes(student.grade))
      ) ||
      examLibrary.find(f => f.name?.includes(student.grade)) ||
      null
    );
  }, [examLibrary, student?.grade]);

  const extraGradeRoots = useMemo(() => {
    if (!examLibrary.length || !student?.grade) return [];
    const GRADE_SORT_ORDER: Record<string, number> = {
      '중1': 1, '중2': 2, '중3': 3, '고1': 4, '고2': 5, '고3': 6,
    };
    return examLibrary
      .filter(f => {
        if (f === gradeRootFolder) return false;
        if (f.grade === student.grade) return false;
        return isFolderAccessible(f, student?.unlocked_folders);
      })
      .sort((a, b) => {
        const ra = GRADE_SORT_ORDER[a.grade || a.name] ?? 99;
        const rb = GRADE_SORT_ORDER[b.grade || b.name] ?? 99;
        if (ra !== rb) return ra - rb;
        return (a.name || '').localeCompare(b.name || '', 'ko');
      });
  }, [examLibrary, student?.grade, gradeRootFolder, student?.unlocked_folders]);

  const hasCrossGradeRoots = extraGradeRoots.length > 0;

  const topLevelGradeRoots = useMemo(() => {
    const list: any[] = [];
    if (gradeRootFolder) {
      list.push({ ...gradeRootFolder, __isOwnGradeRoot: true });
    } else if (student?.grade) {
      const ownFallback = examLibrary.filter(f => f.grade === student.grade);
      if (ownFallback.length > 0) {
        list.push({
          id: `__own_grade_root_${student.grade}`,
          drive_id: `__own_grade_root_${student.grade}`,
          name: student.grade,
          grade: student.grade,
          type: 'folder',
          subFolders: ownFallback,
          files: [],
          __isOwnGradeRoot: true,
        });
      }
    }
    extraGradeRoots.forEach(r => {
      list.push({ ...r, __isCrossGradeRoot: true });
    });
    return list;
  }, [gradeRootFolder, examLibrary, student?.grade, extraGradeRoots]);

  const crossGradeSignature = extraGradeRoots.map(r => r.drive_id || r.id).join(',');

  const canGoBackFolder = hasCrossGradeRoots
    ? currentPath.length > 0
    : gradeRootFolder
    ? currentPath.length > 1
    : currentPath.length > 0;

  useEffect(() => {
    if (examLibrary.length === 0 || !student?.grade) return;

    const findNodeById = (nodes: any[], targetId: string): any => {
      for (const n of nodes) {
        if ((n.drive_id || n.id) === targetId) return n;
        if (n.subFolders?.length) {
          const found = findNodeById(n.subFolders, targetId);
          if (found) return found;
        }
      }
      return null;
    };

    if (initializedLibraryGradeRef.current !== student.grade) {
      initializedLibraryGradeRef.current = student.grade;
      lastCrossGradeSignatureRef.current = crossGradeSignature;
      if (hasCrossGradeRoots) {
        setDisplayLibrary(topLevelGradeRoots);
        setCurrentPath([]);
      } else if (gradeRootFolder) {
        setDisplayLibrary(sortLibraryDisplayFolders(gradeRootFolder.subFolders || []));
        setCurrentPath([gradeRootFolder]);
      } else {
        const fallbackList = examLibrary.filter(f => f.grade === student.grade);
        setDisplayLibrary(sortLibraryDisplayFolders(fallbackList));
        setCurrentPath([]);
      }
      return;
    }

    if (lastCrossGradeSignatureRef.current !== crossGradeSignature) {
      lastCrossGradeSignatureRef.current = crossGradeSignature;
      if (!hasUserNavigatedLibraryRef.current && !showReviewer) {
        if (hasCrossGradeRoots) {
          setDisplayLibrary(topLevelGradeRoots);
          setCurrentPath([]);
        } else if (gradeRootFolder) {
          setDisplayLibrary(sortLibraryDisplayFolders(gradeRootFolder.subFolders || []));
          setCurrentPath([gradeRootFolder]);
        }
      } else if (currentPath.length === 0 && hasCrossGradeRoots) {
        setDisplayLibrary(topLevelGradeRoots);
      } else if (currentPath.length > 0) {
        const activeId = currentPath[currentPath.length - 1]?.drive_id || currentPath[currentPath.length - 1]?.id;
        const refreshed = activeId ? findNodeById(examLibrary, activeId) : null;
        if (refreshed?.subFolders) {
          setDisplayLibrary(sortLibraryDisplayFolders(refreshed.subFolders));
        }
      }
    }
  }, [examLibrary, student?.grade, gradeRootFolder, hasCrossGradeRoots, topLevelGradeRoots, crossGradeSignature, showReviewer, currentPath]);

  const changeMode = (newMode: typeof mode) => {
    if (isTesting) {
      alert("🔥 시험이 진행 중입니다! 종료 또는 일시 정지 후에 이동할 수 있습니다.");
      return;
    }
    if (mode === 'library' && newMode !== 'library') {
      flushLibraryAnalyticsSession('manual');
    }
    if (newMode === 'library' && displayLibrary.length === 0 && examLibrary.length > 0 && student?.grade) {
      if (hasCrossGradeRoots) {
        setDisplayLibrary(topLevelGradeRoots);
        setCurrentPath([]);
      } else if (gradeRootFolder) {
        setDisplayLibrary(sortLibraryDisplayFolders(gradeRootFolder.subFolders || []));
        setCurrentPath([gradeRootFolder]);
      } else {
        setDisplayLibrary(sortLibraryDisplayFolders(examLibrary.filter(f => f.grade === student.grade)));
        setCurrentPath([]);
      }
    }
    if (mode !== newMode) {
      setShowReviewer(false);
      setContentData(null);
    }
    setMode(newMode);
  };

  // 🌟 [오라버니 기획] 이탈 잠금 체크 & 자율 학습 시 클라우드 DB 자동 저장 안전 전환
  const handleSafeChangeMode = async (newMode: typeof mode) => {
    if (newMode === mode) {
      setIsTopMenuOpen(false);
      return;
    }

    const isTaking = mode === 'test' && Boolean(testActivity?.isTaking);

    if (isTaking) {
      // 1) 🔒 화면 이탈 방지 잠금이 켜진 시험인 경우 (실전 모의고사/지필평가)
      if (testActivity?.isLockdownActive) {
        setIsTopMenuOpen(false);
        setShowLockdownAlertModal(true);
        return;
      }

      // 2) 🔓 자율 학습 시험인 경우: 안내 화면 표출 + 실시간 시험 상태 PAUSED 정리 + DB 영구 저장 후 안전 이동!
      const menuLabels: Record<string, string> = {
        homework: '숙제(Homework)',
        review: '복습(Review)',
        library: '라이브러리(Library)',
        worksheet: '학습지',
        textbook: '내 교재',
        video: '유용한 영상강의',
        test: '시험(Test)',
      };
      setSavingTargetMenu(menuLabels[newMode] || newMode);
      setIsSavingModalOpen(true);
      setIsTopMenuOpen(false);

      if (testActivity?.pauseAndExitToMenu) {
        await testActivity.pauseAndExitToMenu().catch(() => {});
      } else if (testActivity?.saveProgressToDb) {
        await testActivity.saveProgressToDb().catch(() => {});
      }

      setTimeout(() => {
        setShowReviewer(false);
        setContentData(null);
        setMode(newMode);
        setIsSavingModalOpen(false);
      }, 1200);
      return;
    }

    if (mode === 'library' && newMode !== 'library') {
      flushLibraryAnalyticsSession('manual');
    }
    setShowReviewer(false);
    setContentData(null);
    setMode(newMode);
    setIsTopMenuOpen(false);
  };

  // 개별 폴더 클릭 핸들러 (계층형 권한 체크)
  const handleLibraryFolderClick = (folder: any) => {
    const isUnlocked = folder.__isOwnGradeRoot || isFolderAccessible(folder, student?.unlocked_folders);

    if (!isUnlocked) {
      alert("🔒 해당 폴더는 아직 시험 전이거나 잠겨있어 접근할 수 없습니다.");
      return;
    }

    hasUserNavigatedLibraryRef.current = true;

    if (folder.subFolders && folder.subFolders.length > 0) {
      setCurrentPath(prev => {
        const base =
          prev.length === 0 && !hasCrossGradeRoots && gradeRootFolder && (folder.drive_id || folder.id) !== (gradeRootFolder.drive_id || gradeRootFolder.id)
            ? [gradeRootFolder]
            : prev;
        return [...base, folder];
      });
      setDisplayLibrary(sortLibraryDisplayFolders(folder.subFolders));
      return;
    }
    if (folder.files && folder.files.length > 0) {
      setCurrentActiveFolder(folder);
      const files = folder.files
        .map((f: any) => ({ ...f, id: f.drive_id || f.id, solutionUrl: f.drive_id || f.id }))
        .sort((a: any, b: any) => extractNumber(a.name) - extractNumber(b.name));
      setSelectedList(files);
      setShowReviewer(true);
      setSelectedTab('solution');
      setSelectedRecord(files[0]);
      startStealthPrefetch(files, 0, 'html');
      scanStrategyForItems(files);
    } else {
      alert("이 폴더는 비어있거나 준비 중입니다! 📁");
    }
  };

  const handleFolderBack = () => {
    const nextPath = [...currentPath];
    nextPath.pop();
    if (nextPath.length === 0) {
      if (hasCrossGradeRoots) {
        setDisplayLibrary(topLevelGradeRoots);
        setCurrentPath([]);
      } else if (gradeRootFolder) {
        setDisplayLibrary(sortLibraryDisplayFolders(gradeRootFolder.subFolders || []));
        setCurrentPath([gradeRootFolder]);
      } else {
        setDisplayLibrary(sortLibraryDisplayFolders(examLibrary.filter((f: any) => f.grade === student?.grade)));
        setCurrentPath([]);
      }
    } else {
      const lastFolder = nextPath[nextPath.length - 1];
      setDisplayLibrary(sortLibraryDisplayFolders(lastFolder.subFolders || []));
      setCurrentPath(nextPath);
    }
  };

  useEffect(() => {
    if (!selectedRecord) return;
    let isCancelled = false;

    const loadContent = async () => {
      const key = `${selectedRecord.id}_${selectedTab}`;
      if (dataCache.current[key]) {
        setContentData(dataCache.current[key]);
        setIsContentLoading(false);
        return;
      }

      setIsContentLoading(true);
      const fileId = selectedTab === 'solution' ? selectedRecord.solutionUrl : (selectedTab === 'problem' ? selectedRecord.problemUrl : selectedRecord.id);
      const type = selectedTab === 'solution' ? 'html' : 'image';

      if (fileId && (fileId.startsWith('http') || fileId.startsWith('data:'))) {
        setContentData(fileId);
        setIsContentLoading(false);
        return;
      }

      try {
        const d = await fetchFileContent(fileId, type);
        if (!isCancelled) {
          if (d) setContentData(d);
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!isCancelled) {
          setIsContentLoading(false);
        }
      }
    };

    loadContent();
    return () => {
      isCancelled = true;
    };
  }, [selectedRecord, selectedTab, dataCache, fetchFileContent]);

  // ── 비번 확인 (보안 강화: 서버 측 안전 검증) ──────────────────────────────────────────────
  const handlePwdSubmit = async () => {
    if (!pwdInput.trim()) return;
    try {
      const res = await fetch('/api/student/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: resolvedParams.id,
          password: pwdInput.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPwdVerified(true);
        setPwdError(false);
        setPwdErrorMsg('');
      } else {
        setPwdError(true);
        setPwdErrorMsg(data.error || '틀렸어. 다시 입력해줘.');
        setPwdInput('');
      }
    } catch {
      setPwdError(true);
      setPwdErrorMsg('틀렸어. 다시 입력해줘.');
      setPwdInput('');
    }
  };

  // 🌟 [초고속 0.00초 진입] 비번 잠금 화면 (비번이 있는 학생이고, 미인증 상태)
  // 라이브러리 전체 로딩(!loading)을 기다릴 필요 없이 학생 정보만 있으면 즉각 0.00초 뿅 표출!
  const hasPassword = Boolean(student?.has_password || student?.password);
  const isLocked = Boolean(student && hasPassword && !pwdVerified);
  if (isLocked) {
    return (
      <div className="min-h-screen bg-[#020617] flex flex-col items-center justify-center p-6">
        {renderSessionGuardModals()}
        <div className="w-full max-w-sm">
          <div className="text-center mb-10">
            <div className="text-5xl font-black italic tracking-tighter text-white mb-2">
              EDU<span className="text-indigo-500">EST</span>
            </div>
            <p className="text-slate-500 text-sm font-bold">비번을 입력해줘</p>
          </div>
          <div className="bg-white/5 border border-white/10 rounded-[32px] p-8">
            <p className="text-center text-slate-300 font-black text-sm mb-6 uppercase tracking-widest">{student.name}</p>
            <input
              type="password"
              maxLength={4}
              value={pwdInput}
              onChange={e => { setPwdInput(e.target.value.replace(/\D/g, '').slice(0, 4)); setPwdError(false); }}
              onKeyDown={e => e.key === 'Enter' && handlePwdSubmit()}
              placeholder="· · · ·"
              className={`w-full bg-white/5 border rounded-2xl py-5 px-6 text-center text-4xl font-black tracking-[0.5em] text-white focus:outline-none transition-all ${pwdError ? 'border-rose-500 animate-pulse' : 'border-white/10 focus:border-indigo-500'}`}
              autoFocus
            />
            {pwdError && <p className="text-rose-400 text-xs font-bold text-center mt-3">{pwdErrorMsg || '틀렸어. 다시 입력해줘.'}</p>}
            <button
              onClick={handlePwdSubmit}
              disabled={pwdInput.length !== 4}
              className="w-full mt-6 bg-indigo-600 hover:bg-indigo-500 disabled:bg-white/10 text-white font-black py-4 rounded-2xl transition-all"
            >
              입장
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 첫 방문 기기여서 학생 프로필조차 아직 없는 0.05초 동안만 최소한의 대기 표출
  if (loading && !student && !showReviewer) return (
    <div className="min-h-screen bg-[#020617] flex flex-col items-center justify-center gap-6">
      <Loader2 className="animate-spin text-indigo-500" size={60} />
      <p className="text-white font-black text-2xl tracking-tighter animate-pulse uppercase italic">Syncing Eduest...</p>
    </div>
  );

  const isTakingExam = (mode === 'test' || mode === 'worksheet') && Boolean(testActivity?.isTaking);

  return (
    <div className={`min-h-screen bg-[#020617] font-sans text-slate-200 overflow-x-hidden ${isTakingExam ? 'p-2 md:p-3' : 'p-4 md:p-12'}`}>
      {renderSessionGuardModals()}
      <StudentDirectAlertOverlay
        studentId={student?.id}
        studentName={student?.name}
        studentGrade={student?.grade}
        proctorChannel={proctorChannelRef.current}
        incomingSignal={directAlertSignal}
        awayReturnEvent={awayReturnEvent}
      />

      {/* 🌟 [오라버니 기획] 1번 스샷 상단 슬라이드 다운 글로벌 메뉴 오버레이 */}
      {isTakingExam && (
        <>
          <div
            className={`fixed inset-0 z-40 transition-opacity duration-300 ${
              isTopMenuOpen ? 'bg-black/70 backdrop-blur-xs pointer-events-auto' : 'bg-transparent pointer-events-none opacity-0'
            }`}
            onClick={() => setIsTopMenuOpen(false)}
          />

          <div
            className={`fixed top-0 left-0 w-full z-50 bg-[#0c1222]/95 backdrop-blur-2xl border-b border-indigo-500/20 shadow-2xl p-4 md:p-6 transition-all duration-300 ease-out ${
              isTopMenuOpen ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
            }`}
          >
            <div className="max-w-5xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-violet-600 to-indigo-500 flex items-center justify-center font-black text-lg text-white shadow-lg shadow-violet-500/30">
                  {student?.name?.charAt(0) || '김'}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-black text-white">{student?.name}</span>
                    <span className="px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 font-bold text-xs border border-indigo-500/30">{student?.grade}</span>
                    {isWakeLockActive && (
                      <span className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-[10px] border border-emerald-500/30">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        화면유지 ON
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">에듀이스트 스마트 러닝 센터 • 학생 포털</p>
                </div>
              </div>

              {/* 슬라이드 내비게이션 탭 버튼군 */}
              <div className="bg-white/5 p-1.5 rounded-2xl border border-white/10 flex items-center gap-1 flex-wrap justify-center">
                {(menuConfig.test || menuConfig.test2) && (
                  <button
                    onClick={() => {
                      if (isTakingExam && testActivity?.exitToExamList) {
                        setIsTopMenuOpen(false);
                        testActivity.exitToExamList();
                      } else {
                        handleSafeChangeMode('test');
                      }
                    }}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      mode === 'test' ? 'bg-violet-600 text-white shadow-lg' : 'text-slate-400 hover:text-white'
                    }`}
                    title={isTakingExam ? '시험 목록으로 나가기 (진행 상황 DB 자동 저장)' : 'Test 모드'}
                  >
                    <FileCheck size={14} /> Test {isTakingExam ? '(목록으로 나가기)' : ''}
                  </button>
                )}
                {menuConfig.homework && (
                  <button
                    onClick={() => handleSafeChangeMode('homework')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'homework' ? 'bg-amber-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <BookOpen size={14} /> 숙제
                  </button>
                )}
                {menuConfig.review && (
                  <button
                    onClick={() => handleSafeChangeMode('review')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'review' ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Database size={14} /> Review
                  </button>
                )}
                {menuConfig.library && (
                  <button
                    onClick={() => handleSafeChangeMode('library')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'library' ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Library size={14} /> Library
                  </button>
                )}
                {menuConfig.worksheet && (
                  <button
                    onClick={() => handleSafeChangeMode('worksheet')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'worksheet' ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <FileCheck size={14} /> 학습지
                  </button>
                )}
                {menuConfig.textbook && (
                  <button
                    onClick={() => handleSafeChangeMode('textbook')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'textbook' ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <BookOpen size={14} /> 내 교재
                  </button>
                )}
                {menuConfig.video && (
                  <button
                    onClick={() => handleSafeChangeMode('video')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      (mode as string) === 'video' ? 'bg-rose-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <PlaySquare size={14} /> 유용한 영상강의
                  </button>
                )}
              </div>

              <button
                onClick={() => setIsTopMenuOpen(false)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition-all cursor-pointer"
                title="메뉴 닫기"
              >
                ✕
              </button>
            </div>
          </div>
        </>
      )}

      {/* 🌟 [오라버니 기획] 풀이 상황 클라우드 DB 안전 저장 안내 화면 모달 */}
      {isSavingModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-[#0e1629] border border-cyan-500/30 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl text-center space-y-4 animate-in zoom-in-95 duration-200 relative overflow-hidden">
            <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 mx-auto flex items-center justify-center text-2xl shadow-lg shadow-cyan-500/20">
              <Loader2 className="animate-spin text-cyan-400" size={30} />
            </div>
            <div>
              <h3 className="text-lg font-black text-white">시험 진행 상황을 안전하게 저장 중입니다...</h3>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                작성하신 답안 및 풀이 시간이 에듀이스트 클라우드 DB에 영구 보존됩니다.<br />
                나중에 언제든지 이어서 풀 수 있습니다.
              </p>
            </div>
            <div className="space-y-1.5 pt-2">
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full animate-pulse w-full" />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-slate-400 font-bold">
                <span>/api/test2/temp-progress</span>
                <span className="text-cyan-300">{savingTargetMenu} 이동 중...</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🔒 [이탈 잠금 시험용] 실전 시험 이탈 차단 경고 모달 */}
      {showLockdownAlertModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-[#1a0f1d] border border-rose-500/40 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl text-center space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 mx-auto flex items-center justify-center text-2xl shadow-lg shadow-rose-500/20">
              <Lock size={30} className="text-rose-400 animate-pulse" />
            </div>
            <div>
              <span className="px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[11px] font-black border border-rose-500/30">
                🔒 화면 이탈 방지 잠금 가동 중
              </span>
              <h3 className="text-lg font-black text-white mt-2">시험 응시 중에는 이동할 수 없습니다</h3>
              <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                이 시험은 실전 지필/모의평가로 설정되어 있어<br />
                <strong className="text-rose-400">화면 이탈 잠금 모드</strong>가 작동 중입니다.<br />
                답안을 모두 작성하고 제출한 후에 다른 메뉴로 이동할 수 있습니다.
              </p>
            </div>
            <button
              onClick={() => setShowLockdownAlertModal(false)}
              className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition-colors cursor-pointer"
            >
              확인하고 시험으로 돌아가기
            </button>
          </div>
        </div>
      )}

      <div className={isTakingExam ? 'w-full' : 'max-w-[1400px] mx-auto'}>
        
        {/* 평소 홈/목록일 때만 상단 고정 글로벌 메뉴 노출 (시험 중엔 숨김!) */}
        {!showReviewer && !isTakingExam && (
          <div className="flex justify-center mb-16 animate-in slide-in-from-top-10 duration-700">
            <div className="bg-white/5 p-1.5 rounded-[32px] border border-white/10 backdrop-blur-3xl flex shadow-3xl">
              {(menuConfig.test || menuConfig.test2) && (
                <button onClick={() => changeMode('test')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'test' ? 'bg-violet-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <FileCheck size={18}/> Test
                </button>
              )}
              {menuConfig.homework && (
                <button onClick={() => changeMode('homework')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'homework' ? 'bg-amber-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <BookOpen size={18}/> 숙제
                </button>
              )}
              {menuConfig.review && (
                <button onClick={() => changeMode('review')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'review' ? 'bg-indigo-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <Database size={18}/> Review
                </button>
              )}
              {menuConfig.library && (
                <button onClick={() => changeMode('library')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'library' ? 'bg-indigo-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <Library size={18}/> Library
                </button>
              )}
              {menuConfig.worksheet && (
                <button onClick={() => changeMode('worksheet')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'worksheet' ? 'bg-emerald-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <FileCheck size={18}/> 학습지
                </button>
              )}
              {menuConfig.textbook && (
                <button onClick={() => changeMode('textbook')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'textbook' ? 'bg-emerald-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <BookOpen size={18}/> 내 교재
                </button>
              )}
              {menuConfig.video && (
                <button onClick={() => changeMode('video')} className={`flex items-center gap-3 px-6 md:px-10 py-4 md:py-5 rounded-[24px] text-xs font-black uppercase tracking-widest transition-all ${mode === 'video' ? 'bg-rose-600 text-white shadow-xl scale-105' : 'text-slate-500 hover:text-white'}`}>
                  <PlaySquare size={18}/> 유용한 영상강의
                </button>
              )}
            </div>
          </div>
        )}

        {/* 평소 홈/목록일 때만 학생 이름 타이틀 노출 (시험 중엔 숨김!) */}
        {!showReviewer && !isTakingExam && (
          <div className="animate-in fade-in zoom-in duration-1000">
            <div className="text-center mb-16 space-y-4">
              <h1 className="text-5xl md:text-7xl font-black italic tracking-tighter uppercase leading-none truncate">
                {student?.name} <span className="text-slate-800 not-italic">/</span> <span className="text-indigo-500">{student?.grade}</span>
              </h1>
            </div>
          </div>
        )}

        {!showReviewer && (
          <div className="animate-in fade-in zoom-in duration-500">
            {mode === 'test' || mode === 'worksheet' ? (
              <StudentTest2View
                key={mode}
                studentId={student?.id}
                studentName={student?.name}
                studentGrade={student?.grade}
                studentFolderId={student?.drive_folder_id}
                studentTestStatus={student?.test_status}
                studentTestUpdatedAt={student?.updated_at}
                reviewData={reviewData}
                onUpdateReviewData={saveReviewData}
                onToggleTopMenu={() => setIsTopMenuOpen((prev) => !prev)}
                onTestActivityChange={setTestActivity}
                isMonitored={isMonitored}
                paperCategoryFilter={mode === 'worksheet' ? 'worksheet' : 'test'}
              />
            ) : mode === 'homework' ? (
              /* 🌟 [1번 스샷 반영] 부여받은 숙제 확인 화면 (최근 숙제 및 히스토리) */
              <StudentHomeworkView 
                studentId={student?.id}
                studentName={student?.name}
                studentGrade={student?.grade}
              />
            ) : mode === 'review' ? (
              /* 🌟 [2번 스샷 반영] 윈도우 탐색기 스타일 복습 관리 화면 */
              <StudentReviewExplorer
                studentId={student?.id}
                studentGrade={student?.grade}
                reviewData={reviewData}
                onUpdateReviewData={saveReviewData}
                onOpenFileForReview={handleOpenFileForReview}
              />
            ) : mode === 'textbook' ? (
              <StudentTextbookView
                studentId={student?.id}
                studentName={student?.name}
                studentGrade={student?.grade}
              />
            ) : mode === 'video' ? (
              /* 🌟 [사용자 요청] 유용한 영상강의 (인강 시청 & 학년별/태그별 탐색) */
              <StudentVideoView student={student} />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 pb-20">
                {!student?.is_unlocked ? (
                  <div className="col-span-full py-20 flex flex-col items-center justify-center space-y-6 bg-white/5 border border-dashed border-white/10 rounded-[64px] animate-in slide-in-from-bottom-5 duration-700">
                    <div className="w-20 h-20 bg-rose-500/20 rounded-full flex items-center justify-center text-rose-500 shadow-2xl shadow-rose-500/20">
                      <Lock size={40} className="animate-pulse" />
                    </div>
                    <div className="text-center space-y-2">
                      <h2 className="text-3xl font-black italic uppercase tracking-tighter text-white">Library Locked</h2>
                      <p className="text-slate-500 font-bold uppercase tracking-widest text-[10px] opacity-80 text-center">선생님께 잠금 해제를 요청하세요!</p>
                    </div>
                  </div>
                ) : (
                  <>
                    {canGoBackFolder && (
                      <div className="col-span-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md">
                        <button
                          type="button"
                          onClick={handleFolderBack}
                          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-indigo-600 text-white text-xs font-black transition-all cursor-pointer shrink-0"
                        >
                          <ArrowLeft size={16} />
                          <span>상위 폴더로</span>
                        </button>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400 overflow-x-auto whitespace-nowrap scrollbar-hide">
                          {currentPath.map((p, idx) => (
                            <React.Fragment key={p.drive_id || p.id || idx}>
                              {idx > 0 && <ChevronRight size={14} className="text-slate-600 shrink-0" />}
                              <span className={idx === currentPath.length - 1 ? 'text-white font-black' : ''}>
                                {p.name}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    )}
                    {canGoBackFolder && (
                      <div onClick={handleFolderBack} className="bg-white/5 p-12 rounded-[56px] border border-dashed border-white/10 hover:border-white/30 transition-all cursor-pointer flex flex-col items-center justify-center group">
                        <ArrowLeft size={40} className="text-slate-600 group-hover:text-white mb-4 transition-transform group-hover:-translate-x-2"/>
                        <div className="text-xl font-black text-slate-600 group-hover:text-white uppercase">GO BACK</div>
                      </div>
                    )}
                    {displayLibrary.length === 0 && libraryLoading ? (
                      <div className="col-span-full py-20 flex flex-col items-center justify-center space-y-4 bg-white/5 border border-dashed border-white/10 rounded-[64px]">
                        <Loader2 className="animate-spin text-indigo-500" size={48} />
                        <p className="text-slate-400 font-bold text-sm tracking-wide">라이브러리 목록 동기화 중...</p>
                      </div>
                    ) : (
                      displayLibrary.filter(f => !f.name?.includes('쌍둥이')).map(folder => {
                      const isOwnRoot = Boolean(folder.__isOwnGradeRoot);
                      const isCrossRoot = Boolean(folder.__isCrossGradeRoot);
                      const isUnlocked = isOwnRoot || isFolderAccessible(folder, student?.unlocked_folders);
                      const isLocked = !isUnlocked;

                      return (
                        <div 
                          key={folder.drive_id || folder.id} 
                          onClick={() => handleLibraryFolderClick(folder)} 
                          className={`bg-white/5 p-12 rounded-[56px] border transition-all cursor-pointer shadow-3xl group relative overflow-hidden ${
                            isLocked
                              ? 'border-white/10 opacity-40 grayscale'
                              : isCrossRoot
                              ? 'border-violet-500/35 hover:bg-violet-600'
                              : isOwnRoot
                              ? 'border-emerald-500/30 hover:bg-indigo-600'
                              : folder.subFolders?.length > 0
                              ? 'border-white/10 hover:bg-amber-600'
                              : 'border-white/10 hover:bg-emerald-600'
                          }`}
                        >
                          {(isOwnRoot || isCrossRoot) && (
                            <div className="mb-4">
                              <span
                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wide border ${
                                  isCrossRoot
                                    ? 'bg-violet-500/20 text-violet-300 border-violet-400/40 group-hover:bg-white/20 group-hover:text-white group-hover:border-white/30'
                                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40 group-hover:bg-white/20 group-hover:text-white group-hover:border-white/30'
                                }`}
                              >
                                {isCrossRoot ? '타 학년 · 추가 배정' : '내 학년 · 기본 과정'}
                              </span>
                            </div>
                          )}
                          {isLocked ? (
                            <Lock size={40} className="text-rose-500 mb-8" />
                          ) : (
                            <Library
                              size={40}
                              className={`mb-8 transition-colors ${
                                isCrossRoot
                                  ? 'text-violet-400 group-hover:text-white'
                                  : isOwnRoot
                                  ? 'text-emerald-400 group-hover:text-white'
                                  : folder.subFolders?.length > 0
                                  ? 'text-amber-500 group-hover:text-white'
                                  : 'text-emerald-500 group-hover:text-white'
                              }`}
                            />
                          )}
                          <div className="text-3xl font-black mb-3 group-hover:translate-x-2 transition-transform leading-tight">
                            {isOwnRoot || isCrossRoot
                              ? (folder.name?.includes('라이브러리') ? folder.name : `${folder.name} 라이브러리`)
                              : folder.name}
                          </div>
                          <div className="text-[10px] font-bold text-slate-500 group-hover:text-white opacity-60 uppercase tracking-widest">
                            {isLocked
                              ? 'LOCKED FOLDER'
                              : isCrossRoot
                              ? `${folder.subFolders?.length || 0} folders · 특별 오픈`
                              : folder.subFolders?.length > 0
                              ? `${folder.subFolders.length} folders`
                              : `${folder.files?.length || 0} solutions`}
                          </div>
                          {!isLocked && <ArrowRight className="absolute right-12 bottom-12 opacity-0 group-hover:opacity-100 transition-all text-white" size={40}/>}
                        </div>
                      );
                    })
                  )}
                </>
                )}
              </div>
            )}
          </div>
        )}

        {showReviewer && (
          <div className="flex flex-col gap-6 animate-in slide-in-from-bottom-10 duration-1000 pb-10">
            {/* 🌟 [사용자 요청] 2단 구성 네비게이션: 1단(컨트롤+10개 청크탭+범례) / 2단(10개 문항 한눈에 보이는 그리드) */}
            <div className="flex flex-col gap-3 bg-white/5 p-4 md:p-5 rounded-[32px] border border-white/10 backdrop-blur-3xl shadow-2xl">
              
              {/* Row 1: 뒤로가기 버튼 + 전체담기/해제 (라이브러리) + (비라이브러리시 해설/문제 토글) + 10개 단위 점프 탭 + 범례 */}
              <div className="flex items-center gap-3 flex-wrap">
                <button 
                  onClick={() => { setShowReviewer(false); setContentData(null); }} 
                  className="shrink-0 w-11 h-11 md:w-12 md:h-12 rounded-2xl bg-white/5 flex items-center justify-center text-slate-400 hover:text-white hover:bg-rose-500/20 transition-all border border-white/5" 
                  title="뒤로가기"
                >
                  <ArrowLeft size={22}/>
                </button>

                {/* 🌟 [사용자 요청 2번 스샷] 라이브러리 모드일 때 회차 전체 담기 / 해제 컨트롤 */}
                {mode === 'library' && (
                  <div className="flex items-center gap-1.5 shrink-0 pr-2 border-r border-white/10 text-xs">
                    <button
                      onClick={handleSelectAllInCurrentFolder}
                      className="px-2.5 py-1.5 bg-indigo-600/30 hover:bg-indigo-600 text-indigo-200 hover:text-white rounded-xl font-bold transition-all border border-indigo-500/30 whitespace-nowrap cursor-pointer"
                      title="이 회차의 모든 문제를 복습(Review)에 담기"
                    >
                      ✓ 전체 담기
                    </button>
                    <button
                      onClick={handleDeselectAllInCurrentFolder}
                      className="px-2 py-1.5 bg-white/5 hover:bg-white/10 text-slate-400 hover:text-slate-200 rounded-xl font-bold transition-all border border-white/5 whitespace-nowrap cursor-pointer"
                      title="이 회차의 모든 문제 복습 해제"
                    >
                      ✕ 해제
                    </button>
                  </div>
                )}

                {/* 🌟 [사용자 요청] 문제원본 버튼 삭제! (mode !== 'library'일 때만 해설/문제 탭 토글 유지) */}
                {mode !== 'library' && (
                  <div className="flex items-center bg-black/40 p-1 rounded-2xl border border-white/10 shrink-0">
                    <button
                      onClick={() => setSelectedTab('solution')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                        selectedTab === 'solution'
                          ? 'bg-indigo-600 text-white shadow-md'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      해설 보기
                    </button>
                    <button
                      onClick={() => setSelectedTab('problem')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                        selectedTab === 'problem'
                          ? 'bg-indigo-600 text-white shadow-md'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      문제 원본
                    </button>
                  </div>
                )}

                {/* 🌟 10개 단위 점프 버튼들 (1~10, 11~20, 21~30 ...) */}
                {chunks.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto py-1 scrollbar-hide">
                    {chunks.map((chunk) => {
                      const isActive = activeChunkIdx === chunk.chunkIdx;
                      return (
                        <button
                          key={chunk.chunkIdx}
                          onClick={() => handleChunkClick(chunk)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs transition-all whitespace-nowrap cursor-pointer border ${
                            isActive
                              ? 'bg-indigo-600 text-white font-black border-indigo-400 shadow-[0_0_16px_rgba(99,102,241,0.6)] scale-[1.02]'
                              : 'bg-white/5 text-slate-300 font-bold border-white/10 hover:border-white/25 hover:bg-white/10 hover:text-white'
                          }`}
                          title={
                            chunk.hasStrategyCount > 0
                              ? `${chunk.label}번 문항 (⚡ 추가전략 ${chunk.hasStrategyCount}개 수록: ${chunk.strategyQNums.join(', ')})`
                              : `${chunk.label}번 문항`
                          }
                        >
                          <span>{chunk.label}</span>
                          {chunk.hasStrategyCount > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-400 text-slate-950 shadow-[0_0_8px_rgba(245,158,11,0.8)] animate-pulse">
                              ⚡{chunk.hasStrategyCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 🌟 범례 (Legend) */}
                <div className="hidden lg:flex items-center gap-3 text-xs text-slate-300 bg-black/40 px-3.5 py-1.5 rounded-xl border border-white/10 ml-auto shrink-0 select-none">
                  <span className="text-slate-400 font-bold">📖 범례:</span>
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded bg-white/20 inline-block border border-white/30" />
                    <span>일반 해설</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-amber-300 font-bold">
                    <span className="w-2.5 h-2.5 rounded bg-amber-400 inline-block shadow-[0_0_8px_rgba(245,158,11,0.8)]" />
                    <span>⚡ 추가전략 수록</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-indigo-300 font-bold">
                    <span className="w-2.5 h-2.5 rounded bg-indigo-500 inline-block shadow-[0_0_8px_rgba(99,102,241,0.8)]" />
                    <span>🟣 현재 열람</span>
                  </span>
                </div>
              </div>

              {/* Row 2: 10개 문제 문항 그리드 (가로 드래그 없이 한 화면에 10개가 쏙 들어오는 10컬럼 그리드) */}
              {mode === 'library' || chunks.length > 1 ? (
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 w-full pt-1">
                  {currentChunkItems.map((record, idx) => {
                    const isLibrary = mode === 'library';
                    const libraryLabel = record.name.replace(/\.html?$/i, '');
                    const isChecked = isRecordChecked(record.id);
                    const isSelected = selectedRecord?.id === record.id;
                    const hasStrategy = checkRecordHasStrategy(record);
                    const actualIdx = (currentChunkData?.startIdx ?? 0) + idx;

                    return (
                      <div key={record.id} className="flex flex-col items-center gap-1 w-full relative">
                        <button
                          onClick={() => {
                            setSelectedRecord(record);
                            startStealthPrefetch(selectedList, actualIdx, isLibrary ? 'html' : 'image');
                          }}
                          onMouseEnter={() => {
                            prefetchItem(record, isLibrary ? 'html' : 'image');
                          }}
                          className={`relative w-full py-2.5 px-1 rounded-2xl flex flex-col items-center justify-center font-black transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-gradient-to-b from-indigo-500 to-indigo-600 text-white shadow-[0_0_24px_rgba(99,102,241,0.7)] scale-[1.03] ring-2 ring-indigo-300 z-10'
                              : hasStrategy
                                ? 'bg-gradient-to-b from-amber-500/20 to-orange-500/10 text-amber-200 border border-amber-400/80 hover:border-amber-300 hover:bg-amber-500/30 shadow-[0_0_16px_rgba(245,158,11,0.3)]'
                                : 'bg-white/5 text-slate-300 border border-white/10 hover:border-white/30 hover:bg-white/10 hover:text-white'
                          }`}
                          title={hasStrategy ? `${libraryLabel} (⚡ 추가전략 수록 문항!)` : libraryLabel}
                        >
                          {/* 추가전략 네온 뱃지 */}
                          {hasStrategy && (
                            <span className="absolute -top-2.5 -right-1 px-1.5 py-0.5 rounded-full text-[9px] font-black bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow-[0_0_10px_rgba(245,158,11,0.9)] animate-pulse flex items-center gap-0.5 tracking-tighter">
                              ⚡ 전략
                            </span>
                          )}
                          <span className="text-xs md:text-sm tracking-tight truncate max-w-full">
                            {libraryLabel}
                          </span>
                        </button>

                        {/* 복습 체크박스 */}
                        {isLibrary && (
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className={`flex items-center justify-center gap-1 w-full cursor-pointer select-none py-0.5 rounded-lg text-[10px] font-bold transition-all ${
                              isChecked
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'text-slate-400 hover:text-slate-200 bg-white/5 border border-white/10 hover:border-white/20'
                            }`}
                            title="체크 시 이 문제가 복습(Review)에 해당 회차 폴더로 자동 정리됩니다"
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleRecordReview(record)}
                              className="w-3 h-3 rounded border-white/30 text-indigo-600 focus:ring-0 cursor-pointer accent-indigo-600"
                            />
                            <span className="text-[10px]">복습</span>
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex gap-3 overflow-x-auto py-2 scrollbar-hide snap-x items-center">
                  {selectedList.map((record, idx) => {
                    const 번Match = record.name.match(/(\d+)번/);
                    const reviewLabel = 번Match ? 번Match[1] : String(idx + 1);
                    return (
                      <button
                        key={record.id}
                        onClick={() => {
                          setSelectedRecord(record);
                          startStealthPrefetch(selectedList, idx, 'image');
                        }}
                        className={`w-14 h-14 md:w-16 md:h-16 rounded-2xl flex items-center justify-center text-lg font-black transition-all ${
                          selectedRecord?.id === record.id
                            ? 'bg-indigo-600 text-white shadow-[0_0_20px_rgba(99,102,241,0.5)] scale-110'
                            : 'bg-white/5 text-slate-500 border border-white/5 hover:border-white/20 hover:text-slate-200'
                        }`}
                      >
                        {reviewLabel}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="bg-white/5 border border-white/10 rounded-[48px] md:rounded-[64px] overflow-hidden flex flex-col min-h-[750px] lg:min-h-[850px] relative shadow-3xl backdrop-blur-3xl">
              <div className="flex-1 flex items-center justify-center p-4 md:p-8 bg-gradient-to-br from-transparent to-indigo-950/20 overflow-auto relative min-h-[600px]">
                {isContentLoading && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-sm z-50 transition-all">
                    <Loader2 className="animate-spin text-indigo-500" size={50} />
                  </div>
                )}
                {contentData ? (
                  selectedTab === 'solution' ? <DriveHtmlIframe srcDoc={contentData} title="문제 해설" className="w-full h-full min-h-[700px] border-0 rounded-[32px] bg-white shadow-3xl animate-in fade-in duration-1000" /> 
                  : <img src={contentData} alt="content" className="max-w-full max-h-[75vh] object-contain rounded-2xl shadow-3xl animate-in zoom-in-95 duration-700" />
                ) : !isContentLoading && <div className="text-slate-800 font-black text-6xl md:text-8xl italic opacity-10 select-none tracking-tighter text-center uppercase">Eduest OS System</div>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
