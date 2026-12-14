'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { 
  FileCheck, 
  Clock, 
  ArrowLeft, 
  ArrowRight, 
  CheckCircle2, 
  XCircle, 
  X,
  Eye, 
  Send, 
  Check, 
  Loader2, 
  AlertCircle, 
  BookOpen, 
  RotateCcw,
  Sparkles,
  ExternalLink,
  ShieldAlert,
  HelpCircle,
  Lock,
  Unlock,
  Layers,
  Play,
  PlayCircle,
  Star,
  Camera,
  Trash2,
  Maximize2,
  Minimize2,
  Plus,
  Minus,
  Info,
  FileText,
  Bell,
  TrendingUp,
  BarChart2,
  Target,
  Calculator
} from 'lucide-react';
import MathKeypad, { MathFormulaPreview } from '@/components/MathKeypad';
import ChoiceTextRenderer from '@/components/ChoiceTextRenderer';
import { CIRCLED_NUMBERS, getCircledSymbol } from '@/lib/choiceGenerator';
import { extractSourceFileName } from '@/lib/clientQuestionParser';
import { ExamPaper, ExamQuestion } from '@/app/api/test2/exam/route';
import { ExamBundle, ExamBundleItem } from '@/app/api/test2/bundle/route';
import { StudentSubmission } from '@/app/api/test2/student-exams/route';
import { supabase } from '@/lib/supabase';
import { getProctoringChannel, subscribeProctoringRoom } from '@/lib/proctoringRoom';
import DriveHtmlIframe from '@/components/DriveHtmlIframe';
import { StudentReviewData, ReviewItem, ReviewFolder } from './types';
import BatchAnswerModal from './BatchAnswerModal';
import ZoomableImageViewer from './ZoomableImageViewer';
import {
  calculateRoundDuration,
  calculateInstallmentRoundDuration,
  resolveTreasureBaseDuration,
  InstallmentSetPlan,
  getInstallmentActiveQuestions,
  getInstallmentGlobalRound,
  computeInstallmentProgress,
  resolveInstallmentCoordsFromGlobalRound,
  shuffleArray,
  parseExamRoundAndBaseTitle,
} from '@/app/teacher/exammgr/treasureTypes';

interface StudentTest2ViewProps {
  studentId: string;
  studentName?: string;
  studentGrade?: string;
  studentFolderId?: string;
  studentTestStatus?: string;
  studentTestUpdatedAt?: string;
  reviewData?: StudentReviewData;
  onUpdateReviewData?: (data: StudentReviewData) => void;
  onToggleTopMenu?: () => void;
  onTestActivityChange?: (info: {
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
  }) => void;
  isMonitored?: boolean;
  paperCategoryFilter?: 'test' | 'worksheet';
}

// ⚡ 브라우저 초고속 이미지 리사이징 & 압축 (가로/세로 최대 1200px, JPEG 0.70 퀄리티)
// 5~15MB 대용량 스마트폰 사진을 createImageBitmap 하드웨어 가속으로 0.03초 만에 약 70~100KB로 초경량 압축
// 구글 드라이브 및 Apps Script 업로드 속도 극대화 & 풀이 글씨 가독성 완벽 유지
async function compressProofImage(
  file: File, 
  maxDim = 1200, 
  quality = 0.70
): Promise<{ blob: Blob; objectUrl: string }> {
  // 이미 90KB 이하의 가벼운 jpg인 경우
  if (file.size < 90 * 1024 && file.type === 'image/jpeg') {
    return { blob: file, objectUrl: URL.createObjectURL(file) };
  }

  // 모던 브라우저: createImageBitmap 지원 시 네이티브 초고속 디코딩 (~0.02초)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      let width = bitmap.width;
      let height = bitmap.height;

      if (width > height) {
        if (width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        }
      } else {
        if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();

      return new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve({ blob, objectUrl: URL.createObjectURL(blob) });
            } else {
              reject(new Error('Canvas toBlob failed'));
            }
          },
          'image/jpeg',
          quality
        );
      });
    } catch (e) {
      console.warn('createImageBitmap fallback to Image element:', e);
    }
  }

  // Fallback: URL.createObjectURL + HTMLImageElement (FileReader 대비 10배 빠름)
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        }
      } else {
        if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas context not available'));

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve({ blob, objectUrl: URL.createObjectURL(blob) });
          } else {
            reject(new Error('Canvas toBlob failed'));
          }
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image load failed'));
    };
    img.src = objectUrl;
  });
}

export default function StudentTest2View({
  studentId,
  studentName,
  studentGrade,
  studentFolderId,
  studentTestStatus,
  studentTestUpdatedAt,
  reviewData,
  onUpdateReviewData,
  onToggleTopMenu,
  onTestActivityChange,
  isMonitored = false,
  paperCategoryFilter = 'test',
}: StudentTest2ViewProps) {
  const isMonitoredRef = useRef<boolean>(Boolean(isMonitored));
  isMonitoredRef.current = Boolean(isMonitored);
  // 모드: 목록('list') | 응시 중('taking') | 결과/채점 보기('result')
  const [viewMode, setViewMode] = useState<'list' | 'taking' | 'result'>('list');
  const [listTab, setListTab] = useState<'single' | 'bundle' | 'special' | 'wrong' | 'treasure'>('single');
  const [loading, setLoading] = useState(true);

  // 🌟 [오라버니 기획] 2번 스샷 문항 필터 & 번호표 우측 슬라이드 드로어 상태
  const [isRightDrawerOpen, setIsRightDrawerOpen] = useState<boolean>(false);

  // 배정된 단일 시험지 및 묶음 시험지 목록
  const [examList, setExamList] = useState<any[]>([]);
  const [bundleList, setBundleList] = useState<ExamBundle[]>([]);
  const [dismissedRemindPopups, setDismissedRemindPopups] = useState<boolean>(false);

  // 🌟 [오라버니 기획] 배정된 시험지별 실시간 임시저장(응시 중) 상태 맵 & 뒤로가기 DB 저장 모달 상태
  const [tempProgressMap, setTempProgressMap] = useState<Record<string, any>>({});
  const [isSavingExit, setIsSavingExit] = useState<boolean>(false);

  // 현재 응시 중인 시험지 & 묶음 정보
  const [currentExam, setCurrentExam] = useState<ExamPaper | null>(null);
  const [currentBundle, setCurrentBundle] = useState<ExamBundle | null>(null);
  const [currentRound, setCurrentRound] = useState<number>(1);
  const [currentSetIndex, setCurrentSetIndex] = useState<number | null>(null);
  const [currentSetRound, setCurrentSetRound] = useState<number | null>(null);
  const [currentRecallOriginMap, setCurrentRecallOriginMap] = useState<Record<string, number>>({});
  const fullExamQuestionsRef = useRef<ExamQuestion[]>([]);
  const fullExamBaseDurationRef = useRef<number | null>(null);
  const activeInstallmentMetaRef = useRef<{
    isInstallment: boolean;
    setIndex: number | null;
    totalSets: number | null;
    setRound: number | null;
    setTotalRounds: number | null;
    recallOriginMap: Record<string, number>;
  }>({
    isInstallment: false,
    setIndex: null,
    totalSets: null,
    setRound: null,
    setTotalRounds: null,
    recallOriginMap: {},
  });
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const currentQuestionIndexRef = useRef<number>(0);

  // 답안 및 소요시간 관리
  const [userAnswers, setUserAnswers] = useState<Record<string, any>>({});
  const [questionSpentTimes, setQuestionSpentTimes] = useState<Record<string, number>>({});
  const questionEnteredAtRef = useRef<number>(Date.now());
  const testAwayStartRef = useRef<number | undefined>(undefined);
  const testBlurDebounceTimerRef = useRef<any>(null);
  const testWakeLockRef = useRef<any>(null);

  // 🧩 문항별 동적 소문항 라벨 목록 (학생이 수동으로 + / - 조절 가능)
  const [customSubLabels, setCustomSubLabels] = useState<Record<string, string[]>>({});

  // 🧮 단답형 수식 키패드 상태 & 입력창 ref
  const [showMathKeypad, setShowMathKeypad] = useState<boolean>(true);
  const [activeSubLabel, setActiveSubLabel] = useState<string>('');
  const shortAnswerInputRef = useRef<HTMLInputElement | null>(null);
  const subInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const activeSubInputRef = useRef<HTMLInputElement | null>(null);

  // 📝 서술형 문항 제출 방식 (PAPER: 종이 직접제출, PHOTO: 서술형 사진제출, TEXT: 텍스트 직접입력)
  const [descriptiveSubmitModes, setDescriptiveSubmitModes] = useState<Record<string, 'PAPER' | 'PHOTO' | 'TEXT'>>({});

  // 📸 [신규] 풀이과정 사진 인증샷 상태 & 모달 (체감 0초 낙관적 UI 지원)
  const [proofImages, setProofImages] = useState<
    Record<string, { drive_id: string; url: string; remote_url?: string; fileName: string; isUploading?: boolean }>
  >({});
  const proofImagesRef = useRef(proofImages);
  useEffect(() => {
    proofImagesRef.current = proofImages;
  }, [proofImages]);

  const [uploadingProofQId, setUploadingProofQId] = useState<string | null>(null);
  const [viewingProofUrl, setViewingProofUrl] = useState<string | null>(null);

  // 타이머 & 일시정지 & 이탈 감지 화면 잠금
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showBatchAnswerModal, setShowBatchAnswerModal] = useState(false);

  // 제출 결과 정보
  const [submissionResult, setSubmissionResult] = useState<StudentSubmission | null>(null);

  // 원본 해설 보기 모달 (HTML iframe)
  const [solutionModalFileId, setSolutionModalFileId] = useState<string | null>(null);
  const [solutionHtml, setSolutionHtml] = useState<string | null>(null);
  const [solutionLoading, setSolutionLoading] = useState(false);
  const [solutionWrongIndex, setSolutionWrongIndex] = useState<number>(0);
  const [solutionWrongList, setSolutionWrongList] = useState<Array<{ q: ExamQuestion; originalIdx: number }>>([]);
  const [isSolutionMaximized, setIsSolutionMaximized] = useState<boolean>(false);

  // 🌟 [오라버니 기획 v3] 문항 네비게이션 필터 & 서랍/슬림 모드 상태
  const [navFilter, setNavFilter] = useState<'all' | 'unanswered' | 'unknown' | 'answered'>('all');
  const [navViewMode, setNavViewMode] = useState<'drawer' | 'slim'>('drawer');
  const [navGroupIndex, setNavGroupIndex] = useState<number>(0);
  const [isNavGridPopoverOpen, setIsNavGridPopoverOpen] = useState<boolean>(false);

  // 복습 토스트 메시지
  const [reviewToast, setReviewToast] = useState<string | null>(null);
  const showReviewToast = (msg: string) => {
    setReviewToast(msg);
    setTimeout(() => setReviewToast(null), 3000);
  };

  // 복습 데이터 로컬 상태 (prop 없을 시 fallback)
  const [localReviewData, setLocalReviewData] = useState<StudentReviewData>(
    reviewData || { folders: [], items: [] }
  );

  useEffect(() => {
    if (reviewData) {
      setLocalReviewData(reviewData);
    } else if (studentId) {
      fetch(`/api/student/review?studentId=${studentId}`)
        .then(res => res.json())
        .then(data => {
          if (data.reviewData) {
            setLocalReviewData(data.reviewData);
          }
        })
        .catch(() => {});
    }
  }, [reviewData, studentId]);

  const currentReviewData = reviewData || localReviewData;

  // 스페셜, 보물회수, 단일, 오답 시험지 분류
  const specialExams = useMemo(() => {
    return examList.filter(e => e.is_special || (e.title && e.title.includes('[스페셜]')));
  }, [examList]);

  // 💎 [보물회수] 전용 시험지 목록
  const treasureExams = useMemo(() => {
    return examList.filter(e =>
      !e.is_special &&
      (e.is_treasure_hunt ||
        (e.title && (e.title.includes('보물회수') || e.title.includes('[보물]'))))
    );
  }, [examList]);

  const wrongExams = useMemo(() => {
    return examList.filter(e =>
      !e.is_special &&
      !e.is_treasure_hunt &&
      !e.title?.includes('[스페셜]') &&
      !e.title?.includes('보물회수') &&
      !e.title?.includes('[보물]') &&
      (e.is_wrong_review || e.title?.startsWith('[오답]'))
    );
  }, [examList]);

  const singleExams = useMemo(() => {
    return examList.filter(e =>
      !e.is_special &&
      !e.is_treasure_hunt &&
      !e.title?.includes('[스페셜]') &&
      !e.title?.includes('보물회수') &&
      !e.title?.includes('[보물]') &&
      !(e.is_wrong_review || e.title?.startsWith('[오답]'))
    );
  }, [examList]);

  // 🔔 [신규] 선생님이 설정한 미완료 리마인드 팝업 대상 시험지 목록
  const pendingReminderExams = useMemo(() => {
    if (dismissedRemindPopups || viewMode !== 'list') return [];
    return examList.filter((e: any) => e.remind_popup && !e.is_submitted);
  }, [examList, dismissedRemindPopups, viewMode]);

  // 📸 풀이 인증샷 초고속 즉시 처리 & 백그라운드 구글 드라이브 업로드 핸들러
  const handleUploadProof = async (questionId: string, qNum: number, file?: File | null) => {
    if (!file || !currentExam) return;
    setUploadingProofQId(questionId);

    // 1. 브라우저에서 0.03초 만에 초고속 경량 압축 & 미리보기 URL 생성 (5~15MB -> 70~100KB)
    let compressedBlob: Blob;
    let localPreviewUrl: string;
    try {
      const comp = await compressProofImage(file, 1200, 0.70);
      compressedBlob = comp.blob;
      localPreviewUrl = comp.objectUrl;
    } catch (e) {
      console.warn('Image compression fallback:', e);
      compressedBlob = file;
      localPreviewUrl = URL.createObjectURL(file);
    }

    const sanitizedTitle = currentExam.title.replace(/[/\\?%*:|"<>]/g, '_').trim();
    const tempFileName = `[스페셜풀이] ${qNum}번_${sanitizedTitle}_${Date.now()}.jpg`;

    // 2. ⚡ 낙관적 UI: 학생 화면에는 0초 만에 즉시 썸네일 노출 및 첨부 완료 처리!
    // (학생은 기다릴 필요 없이 즉시 다음 문제로 넘어가 풀이를 계속할 수 있습니다)
    setProofImages(prev => ({
      ...prev,
      [questionId]: {
        drive_id: '',
        url: localPreviewUrl,
        remote_url: '',
        fileName: tempFileName,
        isUploading: true,
      },
    }));

    showReviewToast(`📸 ${qNum}번 풀이 사진이 첨부되었습니다!`);
    setUploadingProofQId(null); // 학생 대기 스피너 즉시 해제!

    // 3. 백그라운드에서 비동기 구글 드라이브 초고속 업로드 수행 (~70KB라 고속 처리)
    try {
      const formData = new FormData();
      formData.append('file', compressedBlob, tempFileName);
      formData.append('studentId', studentId);
      if (studentFolderId) {
        formData.append('studentFolderId', studentFolderId);
      }
      if (studentName) {
        formData.append('studentName', studentName);
      }
      formData.append('examId', currentExam.id);
      formData.append('examTitle', currentExam.title);
      formData.append('questionNumber', String(qNum));
      formData.append('questionId', questionId);

      const res = await fetch('/api/drive/upload-proof', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setProofImages(prev => {
          if (!prev[questionId]) return prev; // 학생이 그 사이 삭제했다면 무시
          return {
            ...prev,
            [questionId]: {
              drive_id: data.fileId,
              url: localPreviewUrl,
              remote_url: data.url,
              fileName: data.fileName || tempFileName,
              isUploading: false,
            },
          };
        });
      } else {
        console.error('Background drive upload error:', data.error);
        setProofImages(prev => {
          if (!prev[questionId]) return prev;
          return {
            ...prev,
            [questionId]: {
              ...prev[questionId],
              isUploading: false,
            },
          };
        });
        alert(`⚠️ ${qNum}번 풀이 인증샷의 구글 드라이브 동기화에 실패했습니다: ${data.error || '오류'}\n다시 한 번 촬영해 주세요.`);
      }
    } catch (err: any) {
      console.error('Proof upload error:', err);
      setProofImages(prev => {
        if (!prev[questionId]) return prev;
        return {
          ...prev,
          [questionId]: {
            ...prev[questionId],
            isUploading: false,
          },
        };
      });
      alert(`⚠️ ${qNum}번 풀이 사진 업로드 중 통신 오류가 발생했습니다.`);
    }
  };

  const handleRemoveProof = (questionId: string) => {
    setProofImages(prev => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
  };

  // 문항이 현재 복습에 담겨있는지 확인
  const isQuestionInReview = (qId: string) => {
    if (!currentExam) return false;
    const targetFileId = `exam_${currentExam.id}_q_${qId}`;
    return (currentReviewData.items || []).some(
      item => item.id === targetFileId || item.fileId === targetFileId
    );
  };

  // 문항 복습 토글 (체크 / 해제)
  const handleToggleQuestionReview = async (q: ExamQuestion, idx: number) => {
    if (!currentExam) return;
    const targetFileId = `exam_${currentExam.id}_q_${q.id}`;
    const alreadyIn = isQuestionInReview(q.id);

    let nextFolders = [...(currentReviewData.folders || [])];
    let nextItems = [...(currentReviewData.items || [])];

    if (alreadyIn) {
      nextItems = nextItems.filter(item => item.id !== targetFileId && item.fileId !== targetFileId);
      showReviewToast(`'${currentExam.title} ${idx + 1}번' 문제가 복습에서 제외되었습니다.`);
    } else {
      const folderName = currentExam.title;
      let targetFolder = nextFolders.find(f => f.name === folderName);
      if (!targetFolder) {
        targetFolder = {
          id: `folder_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          name: folderName,
          createdAt: new Date().toISOString(),
          parentId: null,
        };
        nextFolders.push(targetFolder);
      }

      const newItem: ReviewItem = {
        id: targetFileId,
        fileId: targetFileId,
        name: `${currentExam.title} ${idx + 1}번`,
        folderId: targetFolder.id,
        folderName: targetFolder.name,
        problemUrl: q.image_url,
        solutionUrl: q.solution_drive_id || q.drive_id,
        type: 'image',
        addedAt: new Date().toISOString(),
        answer: String(q.answer ?? '').trim(),
        raw_answer: String(q.raw_answer ?? '').trim(),
        points: q.points || 4,
        questionNumber: idx + 1,
        examTitle: currentExam.title,
        question_type: (q as any).question_type || (q.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(String(q.answer || '')) ? 'MULTIPLE' : 'SHORT')),
        is_descriptive: Boolean(q.is_descriptive),
        sub_questions: q.sub_questions && q.sub_questions.length > 0 ? q.sub_questions : undefined,
      };
      nextItems.push(newItem);
      showReviewToast(`⭐ '${currentExam.title} ${idx + 1}번' 문제가 내 복습 홈에 담겼습니다! 📁`);
    }

    const updated: StudentReviewData = {
      folders: nextFolders,
      items: nextItems,
    };

    setLocalReviewData(updated);
    if (onUpdateReviewData) {
      onUpdateReviewData(updated);
    }

    try {
      await fetch('/api/student/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId,
          reviewData: updated,
        }),
      });
    } catch (e) {
      console.error('Failed to sync review:', e);
    }
  };

  // 실시간 채널 ref
  const channelRef = useRef<any>(null);

  // 시간 포맷팅 헬퍼 (HH:MM:SS 또는 MM:SS)
  const formatRemainingTime = (totalSec: number) => {
    if (totalSec <= 0) return '00:00';
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    if (hours > 0) {
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  // 🌟 [오라버니 기획] 배정된 시험지의 임시저장 상태 맵 로드 함수
  const loadTempProgressMap = useCallback(async () => {
    if (!studentId) return;
    try {
      const res = await fetch(`/api/test2/temp-progress?studentId=${studentId}`);
      const data = await res.json();
      if (data.success && data.progressMap) {
        setTempProgressMap(data.progressMap);
      }
    } catch (e) {
      console.warn('Failed to load temp progress map:', e);
    }
  }, [studentId]);

  // 1. 배정된 시험지 및 묶음(카트리지) 목록 불러오기
  const loadAssignedData = useCallback(async () => {
    try {
      setLoading(true);
      const [examRes, bundleRes, tempProgRes] = await Promise.all([
        fetch(`/api/test2/student-exams?studentId=${studentId}`),
        fetch(`/api/test2/bundle?studentId=${studentId}`),
        fetch(`/api/test2/temp-progress?studentId=${studentId}`).catch(() => null),
      ]);
      const examData = await examRes.json();
      const bundleData = await bundleRes.json();

      if (examData.success) {
        const rawList: any[] = examData.exams || [];
        const filtered =
          paperCategoryFilter === 'worksheet'
            ? rawList.filter((e) => e.paper_category === 'worksheet' || e.title?.startsWith('[학습지]'))
            : rawList.filter((e) => e.paper_category !== 'worksheet' && !e.title?.startsWith('[학습지]'));
        setExamList(filtered);

        if (paperCategoryFilter === 'worksheet') {
          const hasNormal = filtered.some(
            (e) => !e.is_treasure_hunt && !e.title?.includes('보물회수') && !e.title?.includes('[보물]')
          );
          const hasTreasure = filtered.some(
            (e) => e.is_treasure_hunt || e.title?.includes('보물회수') || e.title?.includes('[보물]')
          );
          if (!hasNormal && hasTreasure) {
            setListTab('treasure');
          }
        }
      }
      if (bundleData.success) {
        setBundleList(paperCategoryFilter === 'worksheet' ? [] : bundleData.bundles || []);
      }
      if (tempProgRes) {
        const tempProgData = await tempProgRes.json().catch(() => null);
        if (tempProgData?.success && tempProgData?.progressMap) {
          setTempProgressMap(tempProgData.progressMap);
        }
      }

      // 🌟 [미응시 대기 상태 보장] 목록 화면에 머무를 때는 DB의 과거 유령 상태를 IDLE로 안전하게 초기화
      supabase
        .from('students')
        .select('test_status')
        .eq('id', studentId)
        .single()
        .then(({ data }) => {
          if (data && (data.test_status === 'TESTING' || data.test_status === 'AWAY')) {
            supabase
              .from('students')
              .update({
                test_status: 'IDLE',
                test_remaining_sec: 0,
                updated_at: new Date().toISOString(),
              })
              .eq('id', studentId)
              .then();

            fetch('/api/test2/proctor-state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'clear', studentId }),
            }).catch(() => {});
          }
        });
    } catch (e) {
      console.error('Failed to load assigned data:', e);
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    if (studentId) {
      loadAssignedData();
    }
  }, [studentId, loadAssignedData]);

  // 🌟 목록 모드로 복귀 시 최신 임시저장 데이터 즉시 재조회
  useEffect(() => {
    if (viewMode === 'list') {
      loadTempProgressMap();
    }
  }, [viewMode, loadTempProgressMap]);

  // 🚨 [신규] 시험 중 이탈(딴짓) 종료 로그 기록 및 브로드캐스트 (감시 대상자 또는 잠금 시험지 한정)
  const recordTestAwayReturnLog = useCallback(() => {
    if (!testAwayStartRef.current || !studentId || !currentExam) return;
    const isLockdown = getExamLockdownActive(currentExam);
    if (!isMonitoredRef.current && !isLockdown) {
      testAwayStartRef.current = undefined;
      return;
    }
    const durationSec = Math.round((Date.now() - testAwayStartRef.current) / 1000);
    const startedIso = new Date(testAwayStartRef.current).toISOString();
    const endedIso = new Date().toISOString();
    testAwayStartRef.current = undefined;

    if (durationSec >= 3) {
      fetch('/api/monitoring/away-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          log: {
            student_id: studentId,
            student_name: studentName,
            student_grade: studentGrade,
            started_at: startedIso,
            ended_at: endedIso,
            duration_sec: durationSec,
            context: 'test',
            location_title: `시험: ${currentExam.title} (${currentQuestionIndex + 1}번 문항 풀이 중)`,
            exam_title: currentExam.title,
            question_idx: currentQuestionIndex + 1,
          },
        }),
      })
        .then((r) => r.json())
        .then((res) => {
          if (res.success && res.log && channelRef.current) {
            channelRef.current.send({
              type: 'broadcast',
              event: 'away_log_created',
              payload: res.log,
            });
          }
        })
        .catch(() => {});
    }
  }, [studentId, studentName, studentGrade, currentExam, currentQuestionIndex]);

  // 실시간 모니터링 상태 전송 헬퍼 (Broadcast + DB sync)
  const broadcastProctorStatus = useCallback(
    (
      status: 'TESTING' | 'AWAY' | 'PAUSED' | 'FINISHED',
      overrideTime?: number,
      overrideRound?: number,
      overrideExam?: any
    ) => {
      const activeExam = overrideExam || currentExam;
      if (!activeExam) return;
      const curTime = overrideTime !== undefined ? overrideTime : timeLeft;
      const isLockdownActive = getExamLockdownActive(activeExam);
      // 🎯 실시간 감시 비대상자 && 비잠금 시험지: 서버/Realtime 감시 교신 완전 차단 (TEST 임시저장은 별도 보존)
      if (!isMonitoredRef.current && !isLockdownActive) return;
      const activeRound = overrideRound !== undefined ? overrideRound : currentRound;
      const qIdx = Math.max(0, currentQuestionIndexRef.current ?? currentQuestionIndex);
      const activeQuestions = Array.isArray(activeExam.questions) ? activeExam.questions : [];
      const curQ = activeQuestions[qIdx];
      const rawQNum =
        typeof curQ?.question_number === 'number' && curQ.question_number > 0
          ? curQ.question_number
          : (() => {
              const m = String(curQ?.name || '').match(/(\d+)\s*번/);
              return m ? parseInt(m[1], 10) : null;
            })();

      const instMeta = activeInstallmentMetaRef.current;
      const instSets = activeExam.treasure_config?.installment?.sets;
      const isInst = Boolean(
        instMeta.isInstallment ||
          (activeExam.treasure_config?.installment?.enabled &&
            Array.isArray(instSets) &&
            instSets.length > 0 &&
            (currentSetIndex !== null || instMeta.setIndex !== null))
      );
      const resolvedSetIdx = instMeta.setIndex ?? currentSetIndex;
      const resolvedSetRound = instMeta.setRound ?? currentSetRound;
      const resolvedTotalSets = instMeta.totalSets ?? (Array.isArray(instSets) ? instSets.length : null);
      const resolvedSetTotalRounds =
        instMeta.setTotalRounds ??
        (resolvedSetIdx !== null && Array.isArray(instSets) ? instSets[resolvedSetIdx]?.rounds ?? null : null);
      const recallMap =
        Object.keys(instMeta.recallOriginMap || {}).length > 0
          ? instMeta.recallOriginMap
          : currentRecallOriginMap;
      const isRecallQ = Boolean(isInst && curQ?.id && recallMap && curQ.id in recallMap);
      const recallOriginSet = isRecallQ && curQ?.id ? recallMap[curQ.id] : null;

      const payload = {
        student_id: studentId,
        student_name: studentName,
        student_grade: studentGrade,
        exam_id: activeExam.id,
        exam_title: activeExam.title,
        bundle_id: currentBundle?.id || null,
        bundle_title: currentBundle?.title || null,
        round: activeRound,
        question_idx: qIdx + 1,
        total_questions: activeQuestions.length,
        current_question_number: rawQNum,
        is_installment: isInst,
        set_index: isInst ? resolvedSetIdx : null,
        total_sets: isInst ? resolvedTotalSets : null,
        set_round: isInst ? resolvedSetRound : null,
        set_total_rounds: isInst ? resolvedSetTotalRounds : null,
        is_recall_question: isRecallQ,
        recall_origin_set: recallOriginSet,
        test_status: status,
        test_remaining_sec: curTime,
        duration_min: activeExam.duration_min ?? 0,
        test_duration_min: activeExam.duration_min ?? 0,
        enable_lockdown: isLockdownActive,
        updated_at: new Date().toISOString(),
      };

      // 1) Realtime Broadcast 발송 (즉각 반응)
      const broadcastChannel = channelRef.current || getProctoringChannel();
      if (broadcastChannel) {
        channelRef.current = broadcastChannel;
        broadcastChannel.send({
          type: 'broadcast',
          event: 'proctor_sync',
          payload,
        });
      }

      // 2) Supabase students 테이블 업데이트 (존재하는 유효 컬럼만 업데이트하여 DB 에러 방지)
      supabase
        .from('students')
        .update({
          test_status: status,
          test_remaining_sec: curTime,
          test_duration_min: activeExam?.duration_min ?? 0,
          last_away_at: status === 'AWAY' ? new Date().toISOString() : undefined,
          updated_at: new Date().toISOString(),
        })
        .eq('id', studentId)
        .then();

      // 3) 시험 상세 진행 정보 영구 보존 (/api/test2/proctor-state)
      fetch('/api/test2/proctor-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: status === 'FINISHED' || status === 'PAUSED' ? 'clear' : 'update',
          studentId,
          state: payload,
        }),
      }).catch(() => {});
    },
    [currentExam, timeLeft, studentId, studentName, studentGrade, currentBundle, currentRound, currentQuestionIndex, currentSetIndex, currentSetRound, currentRecallOriginMap]
  );

  // ping_students / ping_proctor / 20초 주기 동기화에서 최신 상태 참조용 Ref
  const proctorSyncStateRef = useRef({
    viewMode,
    currentExam,
    isLocked,
    timeLeft,
    broadcastProctorStatus,
  });
  proctorSyncStateRef.current = {
    viewMode,
    currentExam,
    isLocked,
    timeLeft,
    broadcastProctorStatus,
  };

  // 📡 Supabase Realtime 채널 연결 (공유 proctoring_room 안전 구독 + 학생별 DB 변경 전용 채널 분리)
  useEffect(() => {
    if (!studentId) return;

    channelRef.current = getProctoringChannel();

    const replyCurrentTestState = (payload?: any) => {
      const cur = proctorSyncStateRef.current;
      if (cur.viewMode !== 'taking' || !cur.currentExam) return;
      const targetIds = payload?.payload?.target_student_ids;
      const isTarget = Array.isArray(targetIds) ? targetIds.includes(studentId) : isMonitoredRef.current;
      if (isTarget) {
        isMonitoredRef.current = true;
      }
      if (!isTarget && !getExamLockdownActive(cur.currentExam)) return;
      cur.broadcastProctorStatus(cur.isLocked ? 'AWAY' : 'TESTING');
    };

    const unsubscribeRoom = subscribeProctoringRoom(
      {
        unlock_student: (eventPayload: any) => {
          if (eventPayload?.payload?.studentId === studentId) {
            recordTestAwayReturnLog();
            setIsLocked(false);
            setIsPaused(false);
          }
        },
        sync_monitored_targets: (eventPayload: any) => {
          const targetIds = eventPayload?.payload?.target_student_ids;
          if (!Array.isArray(targetIds)) return;
          const isTarget = targetIds.includes(studentId);
          const wasMonitored = isMonitoredRef.current;
          isMonitoredRef.current = isTarget;
          if (!wasMonitored && isTarget) {
            const cur = proctorSyncStateRef.current;
            if (cur.viewMode === 'taking' && cur.currentExam) {
              cur.broadcastProctorStatus(cur.isLocked ? 'AWAY' : 'TESTING');
            }
          }
        },
        ping_students: replyCurrentTestState,
        ping_proctor: replyCurrentTestState,
      },
      () => replyCurrentTestState()
    );

    return () => {
      unsubscribeRoom();
    };
  }, [studentId]);

  // 부모 useStudentData의 단일 students 구독에서 전달된 test_status 변경 반영 (중복 Realtime 채널 제거)
  const prevTestWatchStampRef = useRef<string | null>(null);
  useEffect(() => {
    if (!studentTestStatus && !studentTestUpdatedAt) return;
    const stamp = `${studentTestStatus || ''}|${studentTestUpdatedAt || ''}`;
    if (prevTestWatchStampRef.current === null) {
      prevTestWatchStampRef.current = stamp;
      return;
    }
    if (prevTestWatchStampRef.current === stamp) return;
    prevTestWatchStampRef.current = stamp;

    if (studentTestStatus === 'TESTING') {
      recordTestAwayReturnLog();
      setIsLocked(false);
      setIsPaused(false);
    } else if (studentTestStatus === 'PAUSED') {
      setIsPaused(true);
    }
  }, [studentTestStatus, studentTestUpdatedAt]);

  // 시험지별 이탈 잠금 활성화 여부 계산 (학생 개별 오버라이드 우선)
  const getExamLockdownActive = (exam: any) => {
    const studentOverride = exam.student_overrides?.[studentId];
    return studentOverride?.enable_lockdown !== undefined
      ? Boolean(studentOverride.enable_lockdown)
      : Boolean(exam.enable_lockdown);
  };

  // 시험지별 풀이 사진 인증 필수 여부 계산 (학생 개별 오버라이드 우선)
  const getExamRequireProof = (exam: any) => {
    const studentOverride = exam.student_overrides?.[studentId];
    return studentOverride?.require_proof_image !== undefined
      ? Boolean(studentOverride.require_proof_image)
      : Boolean(exam.require_proof_image);
  };

  // 2. 시험 시작하기
  const handleStartExam = async (
    examId: string,
    bundle?: ExamBundle | null,
    roundNum = 1,
    forceNewRound = false,
    targetSetIndex?: number,
    targetSetRound?: number
  ) => {
    try {
      setLoading(true);
      // 🌟 [기기 간 이어풀기] 시험지 정보와 서버 임시저장 진행 상태를 병렬로 즉시 로드!
      const [res, tempRes] = await Promise.all([
        fetch(`/api/test2/student-exams?studentId=${studentId}&examId=${examId}`),
        fetch(`/api/test2/temp-progress?examId=${examId}&studentId=${studentId}`).catch(() => null),
      ]);
      const data = await res.json();
      const tempData = tempRes ? await tempRes.json().catch(() => null) : null;
      const serverProgress = tempData?.progress;

      if (data.success && data.exam) {
        const isTreasureExam = Boolean(data.exam.is_treasure_hunt || data.exam.treasure_config?.enabled || data.exam.title?.includes('보물'));
        const originalQuestions: ExamQuestion[] = Array.isArray(data.exam.questions) ? [...data.exam.questions] : [];
        fullExamQuestionsRef.current = originalQuestions;
        fullExamBaseDurationRef.current = typeof data.exam.duration_min === 'number' ? data.exam.duration_min : null;

        const installmentCfg = data.exam.treasure_config?.installment;
        const isInstallmentExam = Boolean(installmentCfg?.enabled && Array.isArray(installmentCfg.sets) && installmentCfg.sets.length > 0);

        let effectiveRoundNum = roundNum;
        let resolvedSetIdx: number | null = null;
        let resolvedSetRound: number | null = null;
        let recallOriginMap: Record<string, number> = {};

        if (isInstallmentExam && installmentCfg) {
          const roundHist = Array.isArray(data.submission?.round_history) ? data.submission.round_history : [];
          const instProg = computeInstallmentProgress(installmentCfg, roundHist);

          if (typeof targetSetIndex === 'number' && typeof targetSetRound === 'number') {
            resolvedSetIdx = targetSetIndex;
            resolvedSetRound = targetSetRound;
          } else if (!forceNewRound && data.is_submitted && data.submission) {
            // 리포트 열기 시: 마지막 완료된 세트/바퀴 또는 roundNum 기반 역조회
            const lastItem = roundHist.length > 0 ? roundHist[roundHist.length - 1] : null;
            if (lastItem && typeof lastItem.set_index === 'number' && typeof lastItem.set_round === 'number') {
              resolvedSetIdx = lastItem.set_index;
              resolvedSetRound = lastItem.set_round;
            } else {
              const coords = resolveInstallmentCoordsFromGlobalRound(installmentCfg.sets, roundNum);
              resolvedSetIdx = coords.setIndex;
              resolvedSetRound = coords.setRound;
            }
          } else {
            // 이어풀기 시 로컬 저장된 세트/바퀴 우선 복원
            let savedCoords: { setIndex?: number; setRound?: number } | null = null;
            if (!forceNewRound) {
              try {
                const rawCoords = localStorage.getItem(`test2_installment_${studentId}_${examId}`);
                if (rawCoords) savedCoords = JSON.parse(rawCoords);
              } catch {}
            }
            const isSavedCoordsValid =
              savedCoords &&
              typeof savedCoords.setIndex === 'number' &&
              typeof savedCoords.setRound === 'number' &&
              !instProg.sets[savedCoords.setIndex]?.completedRoundsList.includes(savedCoords.setRound);

            if (isSavedCoordsValid && savedCoords) {
              resolvedSetIdx = savedCoords.setIndex!;
              resolvedSetRound = savedCoords.setRound!;
            } else if (
              !forceNewRound &&
              typeof serverProgress?.installment_set_index === 'number' &&
              typeof serverProgress?.installment_set_round === 'number' &&
              !instProg.sets[serverProgress.installment_set_index]?.completedRoundsList.includes(serverProgress.installment_set_round)
            ) {
              resolvedSetIdx = serverProgress.installment_set_index;
              resolvedSetRound = serverProgress.installment_set_round;
            } else {
              resolvedSetIdx = instProg.activeSetIndex;
              resolvedSetRound = instProg.activeSetRound;
            }
          }

          const finalSetIdx = resolvedSetIdx ?? instProg.activeSetIndex;
          const finalSetRound = resolvedSetRound ?? instProg.activeSetRound;
          resolvedSetIdx = finalSetIdx;
          resolvedSetRound = finalSetRound;

          const activeSetRes = getInstallmentActiveQuestions(originalQuestions, installmentCfg, finalSetIdx, finalSetRound);
          data.exam.questions = activeSetRes.questions;
          recallOriginMap = activeSetRes.recallOriginSetMap;
          effectiveRoundNum = getInstallmentGlobalRound(installmentCfg.sets, finalSetIdx, finalSetRound);

          if (forceNewRound || (!data.is_submitted && resolvedSetIdx !== null && resolvedSetRound !== null)) {
            try {
              localStorage.setItem(
                `test2_installment_${studentId}_${examId}`,
                JSON.stringify({ setIndex: resolvedSetIdx, setRound: resolvedSetRound })
              );
            } catch {}
          }
        }

        setCurrentSetIndex(resolvedSetIdx);
        setCurrentSetRound(resolvedSetRound);
        setCurrentRecallOriginMap(recallOriginMap);
        activeInstallmentMetaRef.current = {
          isInstallment: isInstallmentExam,
          setIndex: resolvedSetIdx,
          totalSets: isInstallmentExam && installmentCfg ? installmentCfg.sets.length : null,
          setRound: resolvedSetRound,
          setTotalRounds:
            isInstallmentExam && installmentCfg && resolvedSetIdx !== null
              ? installmentCfg.sets[resolvedSetIdx]?.rounds ?? null
              : null,
          recallOriginMap,
        };

        // 🔀 문항 무작위 믹싱 (셔플)
        if (data.exam.treasure_config?.enable_shuffle || (isTreasureExam && forceNewRound)) {
          if (Array.isArray(data.exam.questions)) {
            data.exam.questions = shuffleArray(data.exam.questions);
          }
        }

        // ⏱️ 타임어택 회차별 제한시간 계산
        if (data.exam.treasure_config?.enabled) {
          const cfg = data.exam.treasure_config;
          const resolvedBaseMin = resolveTreasureBaseDuration(cfg, data.exam.duration_min);
          if (isInstallmentExam && resolvedSetRound !== null) {
            data.exam.duration_min = calculateInstallmentRoundDuration(
              resolvedBaseMin,
              originalQuestions.length,
              data.exam.questions.length,
              resolvedSetRound,
              cfg,
              resolvedSetIdx ?? undefined
            );
          } else {
            const calculatedMin = calculateRoundDuration(
              resolvedBaseMin,
              effectiveRoundNum,
              cfg.time_attack_mode,
              cfg.percent_reduction,
              cfg.manual_durations,
              cfg.variable_reductions
            );
            data.exam.duration_min = calculatedMin;
          }
        }

        setCurrentExam(data.exam);
        setCurrentBundle(bundle || null);
        setCurrentRound(effectiveRoundNum);
        currentQuestionIndexRef.current = 0;
        setCurrentQuestionIndex(0);
        questionEnteredAtRef.current = Date.now();

        // 이미 제출된 시험지라도 새로운 회차 도전(forceNewRound)이면 시험 화면으로 바로 시작
        if (!forceNewRound && data.is_submitted && data.submission) {
          // 🌟 [보물회수 회차 복원] 서버에 기록된 누적 완주 회차(completed_rounds)로 정확히 복원!
          if (isInstallmentExam && resolvedSetIdx !== null && resolvedSetRound !== null) {
            const histMatch = (data.submission.round_history || []).find(
              (h: any) => h.set_index === resolvedSetIdx && h.set_round === resolvedSetRound
            );
            setCurrentRound(effectiveRoundNum);
            setSubmissionResult(
              histMatch
                ? {
                    ...data.submission,
                    score: histMatch.score,
                    correct_count: histMatch.correct_count,
                    total_questions: histMatch.total_questions,
                    answers: histMatch.answers,
                    submitted_at: histMatch.submitted_at,
                  }
                : data.submission
            );
          } else {
            const restoredRound = data.submission.completed_rounds || data.submission.current_round || effectiveRoundNum;
            setCurrentRound(restoredRound);
            setSubmissionResult(data.submission);
          }
          setViewMode('result');
        } else {
          if (forceNewRound) {
            localStorage.removeItem(`test2_answers_${studentId}_${examId}`);
            localStorage.removeItem(`test2_time_${studentId}_${examId}`);
            localStorage.removeItem(`test2_qtimes_${studentId}_${examId}`);
            setUserAnswers({});
            setQuestionSpentTimes({});
            // 서버에 있던 이전 회차 임시 저장 레코드도 정리
            fetch('/api/test2/temp-progress', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ examId, studentId }),
            }).catch(() => {});
          } else {
            // 🌟 [기기 간 이어 풀기 & 자동 복원]
            // 1) 로컬 답안 확인
            const savedAnswers = localStorage.getItem(`test2_answers_${studentId}_${examId}`);
            let parsedLocal: Record<string, any> | null = null;
            if (savedAnswers) {
              try { parsedLocal = JSON.parse(savedAnswers); } catch {}
            }

            // 2) 서버 답안 확인
            const serverAnswers = serverProgress?.answers && typeof serverProgress.answers === 'object' ? serverProgress.answers : null;

            // 3) 최적의 답안 결정 (다른 기기에서 접속 시 로컬이 비어있어도 서버 답안으로 100% 복원!)
            let finalAnswers: Record<string, any> = {};
            if (serverAnswers && Object.keys(serverAnswers).length > 0) {
              if (!parsedLocal || Object.keys(parsedLocal).length === 0) {
                // 📱 다른 기기에서 접속한 경우: 서버 답안으로 완벽 복원
                finalAnswers = serverAnswers;
              } else {
                // 양쪽 기기에 답안이 있을 경우: 스마트 병합 (서버 우선 최신 반영)
                finalAnswers = { ...parsedLocal, ...serverAnswers };
              }
            } else if (parsedLocal) {
              finalAnswers = parsedLocal;
            }

            setUserAnswers(finalAnswers);

            // 로컬스토리지에도 즉시 캐싱하여 다음 오프라인/새로고침 대비
            if (Object.keys(finalAnswers).length > 0) {
              try {
                localStorage.setItem(`test2_answers_${studentId}_${examId}`, JSON.stringify(finalAnswers));
              } catch {}
            }

            // 서버에 최신 상태 마이그레이션 및 동기화
            if (Object.keys(finalAnswers).length > 0) {
              fetch('/api/test2/temp-progress', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  examId,
                  studentId,
                  studentName: studentName || '',
                  answers: finalAnswers,
                  currentQuestionIndex: serverProgress?.current_question_idx || 0,
                  totalQuestions: data.exam?.questions?.length || 0,
                  updatedBy: 'student',
                }),
              }).catch(() => {});
            }

            // 문제 위치 복원
            if (typeof serverProgress?.current_question_idx === 'number' && serverProgress.current_question_idx >= 0) {
              const validIdx = Math.min(serverProgress.current_question_idx, (data.exam?.questions?.length || 1) - 1);
              currentQuestionIndexRef.current = validIdx;
              setCurrentQuestionIndex(validIdx);
            }

            // 문항별 소요시간 복원
            const savedQTimes = localStorage.getItem(`test2_qtimes_${studentId}_${examId}`);
            if (savedQTimes) {
              try {
                setQuestionSpentTimes(JSON.parse(savedQTimes));
              } catch {
                setQuestionSpentTimes({});
              }
            } else {
              setQuestionSpentTimes({});
            }
          }

          // 남은 시간 복원 또는 기본 설정 (분 -> 초)
          const isUnlimited = typeof data.exam.duration_min === 'number' && data.exam.duration_min <= 0;
          const initialDurationSec = isUnlimited ? 0 : (data.exam.duration_min || 60) * 60;
          let initialTime = initialDurationSec;

          if (!forceNewRound) {
            const savedTime = localStorage.getItem(`test2_time_${studentId}_${examId}`);
            if (savedTime) {
              initialTime = parseInt(savedTime, 10);
            } else if (typeof serverProgress?.time_left === 'number' && serverProgress.time_left > 0) {
              // 📱 다른 기기에서 접속했을 때 서버에 남아있던 제한시간으로 복원!
              initialTime = serverProgress.time_left;
            }
          }
          setTimeLeft(initialTime);

          setIsLocked(false);
          setIsPaused(false);
          setViewMode('taking');

          // 시작 상태 즉시 통지 (감시 시스템 및 교사 모니터링 연동)
          broadcastProctorStatus('TESTING', initialTime, effectiveRoundNum, data.exam);

          setTimeout(() => {
            if (isMonitoredRef.current || getExamLockdownActive(data.exam)) {
              supabase
                .from('students')
                .update({
                  test_status: 'TESTING',
                  test_remaining_sec: initialTime,
                  test_duration_min: data.exam.duration_min ?? 0,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', studentId)
                .then();

              // 타이머 안정화 후 한 번 더 보증 발송
              broadcastProctorStatus('TESTING', initialTime, effectiveRoundNum, data.exam);
            }
          }, 150);
        }
      } else {
        alert(data.error || '시험지 로드에 실패했습니다.');
      }
    } catch (e) {
      console.error('Error starting exam:', e);
      alert('시험을 시작하는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 💾 [오라버니 기획] 풀이 상황 클라우드 DB 안전 저장 함수
  const saveProgressToDb = useCallback(async (): Promise<boolean> => {
    if (!currentExam || !studentId) return true;
    try {
      if (tempSyncDebounceRef.current) {
        clearTimeout(tempSyncDebounceRef.current);
        tempSyncDebounceRef.current = null;
      }
      pendingTempPayloadRef.current = null;

      const unknownQuestions = currentExam.questions
        ?.map((q: any, idx: number) => (userAnswers[q.id] === '모름' ? idx + 1 : null))
        ?.filter((num: any): num is number => num !== null) || [];

      const res = await fetch('/api/test2/temp-progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: currentExam.id,
          studentId,
          studentName,
          answers: userAnswers,
          unknownQuestions,
          currentQuestionIndex,
          totalQuestions: currentExam.questions?.length || 0,
          timeLeft,
          installmentSetIndex: currentSetIndex,
          installmentSetRound: currentSetRound,
          updatedBy: 'student',
        }),
      });
      const data = await res.json();
      return Boolean(data.success);
    } catch (e) {
      console.error('Failed to save progress to DB:', e);
      return false;
    }
  }, [currentExam, studentId, studentName, userAnswers, currentQuestionIndex, timeLeft, currentSetIndex, currentSetRound]);

  // 🔒 현재 시험의 이탈 방지 잠금(Lockdown) 활성화 여부
  const studentOverride = currentExam ? (currentExam as any).student_overrides?.[studentId] : undefined;
  const isLockdownActive = currentExam
    ? studentOverride?.enable_lockdown !== undefined
      ? Boolean(studentOverride.enable_lockdown)
      : Boolean((currentExam as any).enable_lockdown)
    : false;

  // 🚪 [오라버니 기획] 뒤로가기(좌측 상단 [←] 및 우측 메뉴) 안전 종료 & 실시간 DB 영구 저장 핸들러
  const handleSafeExitExam = useCallback(async () => {
    if (isLockdownActive) {
      alert('🔒 실전 시험 모드 잠금이 활성화되어 있습니다.\n시험 응시 중에는 목록으로 나갈 수 없습니다.');
      return;
    }

    if (!confirm('시험 응시를 중단하고 시험 목록으로 나가시겠습니까?\n작성 중인 모든 답안과 남은 시간은 클라우드 DB에 안전하게 저장됩니다.')) {
      return;
    }

    try {
      setIsSavingExit(true);
      broadcastProctorStatus('PAUSED');
      await saveProgressToDb();
      await loadTempProgressMap();
      setViewMode('list');
    } catch (err) {
      console.error('Exit save error:', err);
      setViewMode('list');
    } finally {
      setIsSavingExit(false);
    }
  }, [isLockdownActive, broadcastProctorStatus, saveProgressToDb, loadTempProgressMap]);

  const pauseAndExitToMenu = useCallback(async () => {
    try {
      broadcastProctorStatus('PAUSED');
      await saveProgressToDb();
    } catch (err) {
      console.error('Menu exit save error:', err);
    }
  }, [broadcastProctorStatus, saveProgressToDb]);

  const saveProgressToDbRefForActivity = useRef(saveProgressToDb);
  saveProgressToDbRefForActivity.current = saveProgressToDb;
  const handleSafeExitExamRef = useRef(handleSafeExitExam);
  handleSafeExitExamRef.current = handleSafeExitExam;
  const pauseAndExitToMenuRef = useRef(pauseAndExitToMenu);
  pauseAndExitToMenuRef.current = pauseAndExitToMenu;
  const onTestActivityChangeRef = useRef(onTestActivityChange);
  onTestActivityChangeRef.current = onTestActivityChange;

  const stableSaveProgressToDb = useCallback(() => saveProgressToDbRefForActivity.current(), []);
  const stableExitToExamList = useCallback(() => handleSafeExitExamRef.current(), []);
  const stablePauseAndExitToMenu = useCallback(() => pauseAndExitToMenuRef.current(), []);

  // 🌟 [부모 대시보드 연동] 현재 시험 응시 상태 변경 시 부모 컴포넌트에 즉시 전파 (timeLeft 1초마다 불필요한 재전파 방지)
  useEffect(() => {
    if (viewMode === 'taking' && currentExam) {
      onTestActivityChangeRef.current?.({
        isTaking: true,
        isViewingResult: false,
        examId: currentExam.id,
        examTitle: currentExam.title,
        round: currentRound,
        questionIdx: currentQuestionIndex + 1,
        totalQuestions: currentExam.questions ? currentExam.questions.length : 0,
        isLockdownActive,
        saveProgressToDb: stableSaveProgressToDb,
        exitToExamList: stableExitToExamList,
        pauseAndExitToMenu: stablePauseAndExitToMenu,
      });
    } else if (viewMode === 'result' && currentExam) {
      const tConfig = (currentExam as any).treasure_config;
      const instCfg = tConfig?.installment;
      const isInst = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
      let resolvedSetIdx = isInst ? (currentSetIndex ?? activeInstallmentMetaRef.current.setIndex ?? null) : null;
      let resolvedSetRound = isInst ? (currentSetRound ?? activeInstallmentMetaRef.current.setRound ?? null) : null;
      if (isInst && (resolvedSetIdx === null || resolvedSetRound === null)) {
        const coords = resolveInstallmentCoordsFromGlobalRound(instCfg.sets, Math.max(1, currentRound || 1));
        resolvedSetIdx = coords.setIndex;
        resolvedSetRound = coords.setRound;
      }
      const resolvedTotalSets = isInst && instCfg ? instCfg.sets.length : null;
      const resolvedSetTotalRounds =
        isInst && instCfg && resolvedSetIdx !== null ? (instCfg.sets[resolvedSetIdx]?.rounds ?? null) : null;
      const isTreasure = Boolean(
        (currentExam as any).is_treasure_hunt ||
          tConfig?.enabled ||
          currentExam.title?.includes('보물')
      );
      const totalRounds = isInst
        ? instCfg.sets.reduce((acc: number, s: any) => acc + Math.max(1, Number(s?.rounds) || 1), 0)
        : (tConfig?.total_rounds || tConfig?.repeat_rounds || undefined);

      onTestActivityChangeRef.current?.({
        isTaking: false,
        isViewingResult: true,
        examId: currentExam.id,
        examTitle: currentExam.title,
        bundleTitle: currentBundle?.title || undefined,
        round: currentRound,
        totalRounds,
        isTreasure,
        isInstallment: isInst,
        setIndex: resolvedSetIdx,
        totalSets: resolvedTotalSets,
        setRound: resolvedSetRound,
        setTotalRounds: resolvedSetTotalRounds,
        score: submissionResult?.score,
        correctCount: submissionResult?.correct_count,
        totalQuestions: submissionResult?.total_questions ?? currentExam.questions?.length,
      });
    } else {
      onTestActivityChangeRef.current?.({
        isTaking: false,
        isViewingResult: false,
      });
    }
  }, [
    viewMode,
    currentExam,
    currentBundle,
    currentRound,
    currentSetIndex,
    currentSetRound,
    submissionResult,
    currentQuestionIndex,
    isLockdownActive,
    stableSaveProgressToDb,
    stableExitToExamList,
    stablePauseAndExitToMenu,
  ]);

  // ⌨️ [단축키 M / Esc] 우측 슬라이드 드로어 키보드 단축키
  useEffect(() => {
    if (viewMode !== 'taking') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;

      if (e.key === 'm' || e.key === 'M') {
        setIsRightDrawerOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setIsRightDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode]);

  // 3. 타이머 자동 카운트다운 (1초 주기)
  useEffect(() => {
    if (viewMode !== 'taking' || !currentExam || isLocked || isPaused) return;

    const timer = setInterval(() => {
      // 🌟 제한시간 없는 무제한 시험인 경우 강제 종료 없음 (소요 시간 카운트업)
      if (typeof currentExam.duration_min === 'number' && currentExam.duration_min <= 0) {
        setTimeLeft(prev => {
          const next = prev + 1;
          if (next % 5 === 0) {
            localStorage.setItem(`test2_time_${studentId}_${currentExam.id}`, String(next));
          }
          return next;
        });
        return;
      }

      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          alert('시험 제한시간이 종료되었습니다! 작성된 답안을 자동으로 제출합니다.');
          handleSubmitExam();
          return 0;
        }
        const next = prev - 1;
        // 5초마다 로컬스토리지 저장
        if (next % 5 === 0) {
          localStorage.setItem(`test2_time_${studentId}_${currentExam.id}`, String(next));
        }
        return next;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [viewMode, currentExam, isLocked, isPaused, studentId]);

  // 주기적(20초마다) 감시 상태 동기화 (감시 대상자 또는 잠금 시험지 한정)
  useEffect(() => {
    if (viewMode !== 'taking' || !currentExam || isLocked || isPaused) return;

    const syncInterval = setInterval(() => {
      const cur = proctorSyncStateRef.current;
      if (!cur.currentExam) return;
      if (!isMonitoredRef.current && !getExamLockdownActive(cur.currentExam)) return;
      cur.broadcastProctorStatus('TESTING', cur.timeLeft);
    }, 20000);

    return () => clearInterval(syncInterval);
  }, [viewMode, currentExam, isLocked, isPaused]);

  // 💾 서버 임시 답안 디바운스 동기화 (1초 디바운스 + 이탈/종료 시 즉시 flush, 모든 학생 TEST 보존)
  const tempSyncDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTempPayloadRef = useRef<any>(null);

  const flushPendingTempProgress = useCallback((useKeepalive = true) => {
    if (tempSyncDebounceRef.current) {
      clearTimeout(tempSyncDebounceRef.current);
      tempSyncDebounceRef.current = null;
    }
    const payload = pendingTempPayloadRef.current;
    if (!payload) return;
    pendingTempPayloadRef.current = null;
    try {
      fetch('/api/test2/temp-progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: useKeepalive,
      }).catch(() => {});
    } catch {}
  }, []);

  const syncTempProgressToServer = useCallback((answersToSync: Record<string, any>) => {
    if (!currentExam || !studentId) return;
    pendingTempPayloadRef.current = {
      examId: currentExam.id,
      studentId,
      studentName: studentName || '',
      answers: answersToSync,
      currentQuestionIndex,
      totalQuestions: currentExam.questions?.length || 0,
      timeLeft,
      installmentSetIndex: currentSetIndex,
      installmentSetRound: currentSetRound,
      updatedBy: 'student',
    };
    if (tempSyncDebounceRef.current) {
      clearTimeout(tempSyncDebounceRef.current);
    }
    tempSyncDebounceRef.current = setTimeout(() => {
      flushPendingTempProgress(false);
    }, 1000);
  }, [currentExam, studentId, studentName, currentQuestionIndex, timeLeft, currentSetIndex, currentSetRound, flushPendingTempProgress]);

  // ⏱️ 60초마다 남은 시간 + 문항 위치 + 세트 좌표 경량 보존 + 창 종료 시 pending 즉시 flush (전 학생 적용)
  const saveProgressToDbRef = useRef(saveProgressToDb);
  saveProgressToDbRef.current = saveProgressToDb;

  useEffect(() => {
    if (viewMode !== 'taking' || !currentExam) return;

    const handleBeforeExit = () => {
      flushPendingTempProgress(true);
    };
    window.addEventListener('beforeunload', handleBeforeExit);
    window.addEventListener('pagehide', handleBeforeExit);

    const backupTimer = setInterval(() => {
      if (!isLocked && !isPaused) {
        saveProgressToDbRef.current?.();
      }
    }, 60000);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeExit);
      window.removeEventListener('pagehide', handleBeforeExit);
      clearInterval(backupTimer);
      flushPendingTempProgress(true);
    };
  }, [viewMode, currentExam, isLocked, isPaused, flushPendingTempProgress]);

  // 4. 답안 변경 처리 및 문항 소요시간 자동 체크 (정답 입력 기준)
  const handleAnswerSelect = (questionId: string, answerValue: string) => {
    if (isLocked) return;

    // 답안 저장
    setUserAnswers(prev => {
      const next = { ...prev, [questionId]: answerValue };
      if (currentExam) {
        localStorage.setItem(`test2_answers_${studentId}_${currentExam.id}`, JSON.stringify(next));
        syncTempProgressToServer(next);
      }
      return next;
    });

    // ⏱️ 정답 입력 기준 소요시간 자동 체크 & 누적
    const now = Date.now();
    const elapsedSec = Math.max(1, Math.round((now - questionEnteredAtRef.current) / 1000));
    questionEnteredAtRef.current = now; // 입력 시점 기준으로 시작 시점 리셋

    setQuestionSpentTimes(prev => {
      const updated = {
        ...prev,
        [questionId]: (prev[questionId] || 0) + elapsedSec,
      };
      if (currentExam) {
        localStorage.setItem(`test2_qtimes_${studentId}_${currentExam.id}`, JSON.stringify(updated));
      }
      return updated;
    });

    // 모니터링 실시간 정보 전송 (문항 풀이 중)
    broadcastProctorStatus('TESTING');
  };

  // 소문항 ((1), (2)) 개별 답안 변경 처리
  const handleSubAnswerChange = (questionId: string, subLabel: string, value: string) => {
    if (isLocked) return;

    setUserAnswers(prev => {
      let currentVal = prev[questionId];
      let subMap: Record<string, string> = {};
      if (typeof currentVal === 'object' && currentVal !== null) {
        subMap = { ...currentVal };
      } else if (typeof currentVal === 'string') {
        try {
          subMap = JSON.parse(currentVal);
        } catch {
          subMap = {};
        }
      }
      subMap[subLabel] = value;
      const next = { ...prev, [questionId]: subMap };
      if (currentExam) {
        localStorage.setItem(`test2_answers_${studentId}_${currentExam.id}`, JSON.stringify(next));
        syncTempProgressToServer(next);
      }
      return next;
    });

    const now = Date.now();
    const elapsedSec = Math.max(1, Math.round((now - questionEnteredAtRef.current) / 1000));
    questionEnteredAtRef.current = now;
    setQuestionSpentTimes(prev => {
      const updated = { ...prev, [questionId]: (prev[questionId] || 0) + elapsedSec };
      if (currentExam) {
        localStorage.setItem(`test2_qtimes_${studentId}_${currentExam.id}`, JSON.stringify(updated));
      }
      return updated;
    });
    broadcastProctorStatus('TESTING');
  };

  // 문항의 활성 소문항 라벨 목록 계산 (수동 추가된 목록 우선)
  const getQuestionSubLabels = (q: any): string[] => {
    if (!q) return [];
    if (customSubLabels[q.id] !== undefined) {
      return customSubLabels[q.id];
    }
    if (Array.isArray(q.sub_questions) && q.sub_questions.length >= 2) {
      return q.sub_questions.map((sq: any) => sq.label);
    }
    const ans = userAnswers[q.id];
    if (typeof ans === 'object' && ans !== null && Object.keys(ans).length >= 2) {
      return Object.keys(ans);
    }
    return [];
  };

  // 소문항 칸 추가 핸들러
  const handleAddSubQuestion = (qId: string) => {
    const qObj = currentExam?.questions?.find(q => q.id === qId);
    const curLabels = getQuestionSubLabels(qObj || { id: qId });
    let nextLabels: string[];
    if (curLabels.length === 0) {
      nextLabels = ['(1)', '(2)'];
    } else {
      const nextNum = curLabels.length + 1;
      nextLabels = [...curLabels, `(${nextNum})`];
    }
    setCustomSubLabels(prev => ({ ...prev, [qId]: nextLabels }));
  };

  // 소문항 칸 삭제 핸들러 (마지막 칸 제거)
  const handleRemoveSubQuestion = (qId: string) => {
    const qObj = currentExam?.questions?.find(q => q.id === qId);
    const curLabels = getQuestionSubLabels(qObj || { id: qId });
    if (curLabels.length <= 2) {
      // 2개 이하에서 삭제 시 소문항 모드 해제 (단일 입력창 복귀)
      setCustomSubLabels(prev => ({ ...prev, [qId]: [] }));
      setUserAnswers(prev => {
        const curAns = prev[qId];
        let singleVal = '';
        if (typeof curAns === 'object' && curAns !== null) {
          singleVal = curAns['(1)'] || Object.values(curAns)[0] || '';
        } else if (typeof curAns === 'string') {
          singleVal = curAns;
        }
        const updated = { ...prev, [qId]: singleVal };
        if (currentExam) {
          localStorage.setItem(`test2_answers_${studentId}_${currentExam.id}`, JSON.stringify(updated));
          syncTempProgressToServer(updated);
        }
        return updated;
      });
    } else {
      const nextLabels = curLabels.slice(0, -1);
      setCustomSubLabels(prev => ({ ...prev, [qId]: nextLabels }));
    }
  };

  // 문항 마킹 완료 여부 판정 헬퍼
  const isQuestionAnswered = (q: any) => {
    const ans = userAnswers[q.id];
    if (!ans) return false;
    if (ans === '__DIRECT_PAPER__' || ans === '__PHOTO_SUBMISSION__' || ans === '모름') return true;
    const subLabels = getQuestionSubLabels(q);
    if (subLabels.length >= 2) {
      if (typeof ans === 'object' && ans !== null) {
        return subLabels.every((lbl: string) => Boolean(ans[lbl]?.trim()));
      }
      return Boolean(ans);
    }
    return typeof ans === 'string' && ans.trim().length > 0;
  };

  // 🌟 [오라버니 기획 v3] 실시간 문항 통계 및 20문항 그룹 계산 (초록 완료 / 노랑 모름 / 빨강 미완료)
  const navStats = useMemo(() => {
    if (!currentExam) return { total: 0, answered: 0, unknown: 0, unanswered: 0, groups: [] };
    const questions = currentExam.questions;
    const total = questions.length;
    let answered = 0;
    let unknown = 0;
    let unanswered = 0;

    questions.forEach(q => {
      const isUnk = userAnswers[q.id] === '모름';
      const isAns = isQuestionAnswered(q) && !isUnk;
      if (isUnk) unknown++;
      else if (isAns) answered++;
      else unanswered++;
    });

    const groupCount = Math.ceil(total / 20) || 1;
    const groups = Array.from({ length: groupCount }, (_, gIdx) => {
      const startIdx = gIdx * 20;
      const endIdx = Math.min((gIdx + 1) * 20, total);
      const groupQuestions = questions.slice(startIdx, endIdx);

      let gAns = 0;
      let gUnk = 0;
      let gUnans = 0;

      groupQuestions.forEach(q => {
        const isUnk = userAnswers[q.id] === '모름';
        const isAns = isQuestionAnswered(q) && !isUnk;
        if (isUnk) gUnk++;
        else if (isAns) gAns++;
        else gUnans++;
      });

      return {
        id: gIdx,
        startIdx,
        endIdx,
        name: `${startIdx + 1} ~ ${endIdx}번`,
        total: groupQuestions.length,
        answered: gAns,
        unknown: gUnk,
        unanswered: gUnans,
        questions: groupQuestions,
      };
    });

    return { total, answered, unknown, unanswered, groups };
  }, [currentExam, userAnswers, customSubLabels]);

  // 문항 전환 시 풀이 시작 시각 갱신
  const handleNavigateQuestion = (targetIdx: number) => {
    // 이전 문항에서 머문 시간 누적 (만약 답안을 마킹하지 않고 넘어가더라도 풀이 시간으로 인정)
    if (currentExam) {
      const curQ = currentExam.questions[currentQuestionIndex];
      if (curQ) {
        const now = Date.now();
        const elapsedSec = Math.max(0, Math.round((now - questionEnteredAtRef.current) / 1000));
        if (elapsedSec > 0) {
          setQuestionSpentTimes(prev => {
            const updated = { ...prev, [curQ.id]: (prev[curQ.id] || 0) + elapsedSec };
            localStorage.setItem(`test2_qtimes_${studentId}_${currentExam.id}`, JSON.stringify(updated));
            return updated;
          });
        }
      }
    }

    currentQuestionIndexRef.current = targetIdx;
    setCurrentQuestionIndex(targetIdx);
    setNavGroupIndex(Math.floor(targetIdx / 20));
    questionEnteredAtRef.current = Date.now();

    // 진도 변경 실시간 통지
    setTimeout(() => {
      broadcastProctorStatus('TESTING');
    }, 100);
  };

  // 💡 [화면 꺼짐 강제 방지] 시험 응시 중 Screen Wake Lock 획득 및 유지
  useEffect(() => {
    const acquireTestWakeLock = async () => {
      if (viewMode === 'taking' && currentExam && typeof window !== 'undefined' && 'wakeLock' in navigator) {
        try {
          if (!testWakeLockRef.current) {
            testWakeLockRef.current = await (navigator as any).wakeLock.request('screen');
          }
        } catch {}
      } else {
        if (testWakeLockRef.current) {
          await testWakeLockRef.current.release().catch(() => {});
          testWakeLockRef.current = null;
        }
      }
    };
    acquireTestWakeLock();
    return () => {
      if (testWakeLockRef.current) {
        testWakeLockRef.current.release().catch(() => {});
        testWakeLockRef.current = null;
      }
    };
  }, [viewMode, currentExam]);

  useEffect(() => {
    const handleReacquire = async () => {
      if (document.visibilityState === 'visible' && viewMode === 'taking' && currentExam) {
        if ('wakeLock' in navigator && !testWakeLockRef.current) {
          try {
            testWakeLockRef.current = await (navigator as any).wakeLock.request('screen');
          } catch {}
        }
      }
    };
    document.addEventListener('visibilitychange', handleReacquire);
    return () => document.removeEventListener('visibilitychange', handleReacquire);
  }, [viewMode, currentExam]);

  // 🚨 5. 화면 이탈 감지 (부정행위 방지: 잠금 활성화 시 화면 잠금 + 자율 응시 시에도 딴짓 로그 기록, 200ms 디바운스 적용)
  useEffect(() => {
    if (viewMode !== 'taking' || !currentExam) return;

    // 학생 개별 오버라이드 확인
    const studentOverride = (currentExam as any).student_overrides?.[studentId];
    const isLockdownActive = studentOverride?.enable_lockdown !== undefined
      ? Boolean(studentOverride.enable_lockdown)
      : Boolean((currentExam as any).enable_lockdown);

    const handleLeaving = () => {
      if (!isMonitoredRef.current && !isLockdownActive) return;
      if (!testAwayStartRef.current) testAwayStartRef.current = Date.now();
      broadcastProctorStatus('AWAY', timeLeft);
      if (isLockdownActive && !isLocked) {
        setIsLocked(true);
      }
    };

    const handleReturning = () => {
      if (!isMonitoredRef.current && !isLockdownActive) return;
      if (!isLockdownActive) {
        recordTestAwayReturnLog();
        broadcastProctorStatus('TESTING', timeLeft);
      }
    };

    const handleVisibilityChange = () => {
      if (testBlurDebounceTimerRef.current) {
        clearTimeout(testBlurDebounceTimerRef.current);
        testBlurDebounceTimerRef.current = null;
      }
      if (document.visibilityState === 'hidden') {
        handleLeaving();
      } else {
        handleReturning();
      }
    };

    // 🌟 [오탐 방지] 200ms 디바운스 적용 및 IFRAME 조작/마우스 스침 오탐 방어
    const handleBlur = () => {
      if (testBlurDebounceTimerRef.current) clearTimeout(testBlurDebounceTimerRef.current);
      testBlurDebounceTimerRef.current = setTimeout(() => {
        // 1) activeElement가 IFRAME인 경우 (유튜브/강의 플레이어, 외부 도구 조작 중)
        if (typeof document !== 'undefined' && document.activeElement && document.activeElement.tagName === 'IFRAME') {
          return;
        }
        // 2) 실제 브라우저 탭/창을 벗어난 경우에만 AWAY 처리
        if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) {
          handleLeaving();
        }
      }, 200);
    };

    const handleFocus = () => {
      if (testBlurDebounceTimerRef.current) {
        clearTimeout(testBlurDebounceTimerRef.current);
        testBlurDebounceTimerRef.current = null;
      }
      handleReturning();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      if (testBlurDebounceTimerRef.current) {
        clearTimeout(testBlurDebounceTimerRef.current);
        testBlurDebounceTimerRef.current = null;
      }
    };
  }, [viewMode, currentExam, isLocked, timeLeft, broadcastProctorStatus, studentId, recordTestAwayReturnLog]);

  // 잠금 상태일 때 2.5초마다 DB 상태 폴링 (웹소켓 유실 대비 백업 해제 감지)
  useEffect(() => {
    if (!isLocked || !studentId) return;

    const interval = setInterval(async () => {
      const { data } = await supabase
        .from('students')
        .select('test_status, test_remaining_sec')
        .eq('id', studentId)
        .single();

      if (data && data.test_status === 'TESTING') {
        setIsLocked(false);
        setIsPaused(false);
        if (data.test_remaining_sec !== undefined && data.test_remaining_sec !== null) {
          setTimeLeft(data.test_remaining_sec);
        }
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [isLocked, studentId]);

  // 6. 최종 답안 제출
  const handleSubmitExam = async () => {
    if (!currentExam) return;

    // 📸 풀이 인증샷 필수 검증 (학생 개별 오버라이드 및 종이 직접 제출 반영)
    const studentOverride = (currentExam as any).student_overrides?.[studentId];
    const isProofRequired = studentOverride?.require_proof_image !== undefined
      ? Boolean(studentOverride.require_proof_image)
      : Boolean(currentExam.require_proof_image);

    if (isProofRequired) {
      // 모든 문항이 종이 직접 제출인지 확인
      const allDirectPaper = currentExam.questions.every((q) => userAnswers[q.id] === '__DIRECT_PAPER__');
      if (!allDirectPaper) {
        const currentProofsAtStart = proofImagesRef.current;
        const proofCount = Object.keys(currentProofsAtStart).length;
        if (proofCount === 0) {
          alert("📸 이 시험은 풀이과정 사진 인증이 필수입니다!\n\n문항별로 풀이과정 사진을 첨부한 후 제출해 주세요.\n(단, 서술형 종이 직접 제출 문항은 사진이 면제됩니다)");
          setShowSubmitConfirm(false);
          return;
        }
      }
    }

    // 📸 서술형 사진 제출 문항 중 사진이 누락된 문항이 있는지 확인
    const photoSubWithoutProof = currentExam.questions.filter((q) => {
      const ans = userAnswers[q.id];
      if (ans === '__PHOTO_SUBMISSION__') {
        const hasPhoto = Boolean(proofImagesRef.current[q.id]?.url);
        return !hasPhoto;
      }
      return false;
    });

    if (photoSubWithoutProof.length > 0) {
      const qNums = photoSubWithoutProof.map(q => {
        const idx = currentExam.questions.findIndex(item => item.id === q.id);
        return `${idx + 1}번`;
      }).join(', ');
      const proceed = confirm(`📸 ${qNums} 문항이 [서술형 사진 제출]로 선택되어 있으나 아직 풀이 사진이 첨부되지 않았습니다.\n\n사진 없이 그대로 제출하시겠습니까? (취소 후 문항 화면에서 풀이 사진 첨부 가능)`);
      if (!proceed) {
        setShowSubmitConfirm(false);
        return;
      }
    }

    try {
      setIsSubmitting(true);

      // 📸 혹시 아직 백그라운드 동기화 중인 인증샷이 있다면 튕겨내지 않고 자동 대기 완료
      const hasUploading = Object.values(proofImagesRef.current).some((p) => p.isUploading);
      if (hasUploading) {
        const startWait = Date.now();
        const MAX_WAIT_MS = 12000;
        while (Date.now() - startWait < MAX_WAIT_MS) {
          await new Promise((r) => setTimeout(r, 350));
          const still = Object.values(proofImagesRef.current).some((p) => p.isUploading);
          if (!still) break;
        }
      }

      const finalProofImages = proofImagesRef.current;

      const res = await fetch('/api/test2/student-exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId,
          examId: currentExam.id,
          answers: userAnswers,
          questionTimes: questionSpentTimes,
          proofImages: finalProofImages,
          currentRound,
          ...(currentSetIndex !== null && currentSetRound !== null
            ? { setIndex: currentSetIndex, setRound: currentSetRound }
            : {}),
        }),
      });

      const data = await res.json();
      if (data.success && data.submission) {
        // 🌟 채점 완료 시점: 마스킹 풀린 exam 객체로 즉시 동기화 (나갔다 들어올 필요 없이 해설 버튼 활성화!)
        if (data.exam) {
          const rawFullQuestions = Array.isArray(data.exam.questions) ? [...data.exam.questions] : [];
          fullExamQuestionsRef.current = rawFullQuestions;
          const instCfg = data.exam.treasure_config?.installment;
          if (instCfg?.enabled && currentSetIndex !== null && currentSetRound !== null) {
            const activeRes = getInstallmentActiveQuestions(rawFullQuestions, instCfg, currentSetIndex, currentSetRound);
            // 학생이 풀었던 문제 순서 유지하면서 정답/해설만 채워진 객체로 매핑
            const unlockedMap = new Map(activeRes.questions.map((q: any) => [q.id, q]));
            const orderedActive = currentExam.questions
              .map((oldQ: any) => unlockedMap.get(oldQ.id) || oldQ)
              .filter(Boolean);
            setCurrentExam({
              ...data.exam,
              duration_min: currentExam.duration_min,
              questions: orderedActive.length > 0 ? orderedActive : activeRes.questions,
            });
          } else {
            setCurrentExam(data.exam);
          }
        }
        setSubmissionResult(data.submission);
        if (typeof data.submission.current_round === 'number') {
          setCurrentRound(data.submission.current_round);
        }
        setShowSubmitConfirm(false);

        // 로컬 및 서버 임시 데이터 정리 (보류 중인 디바운스 sync 취소 후 삭제)
        if (tempSyncDebounceRef.current) {
          clearTimeout(tempSyncDebounceRef.current);
          tempSyncDebounceRef.current = null;
        }
        pendingTempPayloadRef.current = null;
        localStorage.removeItem(`test2_answers_${studentId}_${currentExam.id}`);
        localStorage.removeItem(`test2_qtimes_${studentId}_${currentExam.id}`);
        localStorage.removeItem(`test2_installment_${studentId}_${currentExam.id}`);
        fetch(`/api/test2/temp-progress?examId=${currentExam.id}&studentId=${studentId}`, { method: 'DELETE' }).catch(() => {});
        localStorage.removeItem(`test2_time_${studentId}_${currentExam.id}`);

        // 모니터링 종료 통지
        broadcastProctorStatus('FINISHED', 0);

        // 📡 실시간 시험 제출 알림 브로드캐스트 (선생님 시험 관리 화면 즉시 자동 동기화)
        if (channelRef.current) {
          channelRef.current.send({
            type: 'broadcast',
            event: 'exam_submitted',
            payload: {
              student_id: studentId,
              student_name: studentName,
              exam_id: currentExam.id,
              exam_title: currentExam.title,
              score: data.submission?.score,
              timestamp: Date.now(),
            },
          });
        }

        // 목록 갱신
        loadAssignedData();
        setViewMode('result');
      } else {
        alert(data.error || '답안 제출에 실패했습니다.');
      }
    } catch (e) {
      console.error('Error submitting exam:', e);
      alert('답안 제출 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 🌟 원본 해설 모달 키보드 ESC 단축키 지원 (최대화 시 먼저 원래 크기로 복원, 이후 모달 닫기)
  useEffect(() => {
    if (!solutionModalFileId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSolutionMaximized) {
          setIsSolutionMaximized(false);
        } else {
          setSolutionModalFileId(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [solutionModalFileId, isSolutionMaximized]);

  // 7. 원본 라이브러리 해설 보기 모달 열기 (오답 연속 슬라이더 지원)
  const handleOpenSolution = async (
    driveId: string,
    wrongIndex?: number,
    wrongList?: Array<{ q: ExamQuestion; originalIdx: number }>
  ) => {
    if (!driveId) return;
    setSolutionModalFileId(driveId);
    if (typeof wrongIndex === 'number' && wrongList) {
      setSolutionWrongIndex(wrongIndex);
      setSolutionWrongList(wrongList);
    }
    setSolutionLoading(true);
    setSolutionHtml(null);

    try {
      const res = await fetch(`/api/drive/library/file?fileId=${encodeURIComponent(driveId)}&type=html`);
      const data = await res.json();
      if (data.success && data.data) {
        setSolutionHtml(data.data);
      } else {
        alert('해설을 불러오지 못했습니다.');
      }
    } catch (e) {
      console.error('Error loading solution:', e);
      alert('해설 로딩 중 오류가 발생했습니다.');
    } finally {
      setSolutionLoading(false);
    }
  };

  // 오답 연속 슬라이더 네비게이션
  const handleNavigateWrongQuestion = (targetIdx: number) => {
    if (!solutionWrongList || targetIdx < 0 || targetIdx >= solutionWrongList.length) return;
    const targetItem = solutionWrongList[targetIdx];
    if (targetItem?.q?.solution_drive_id) {
      handleOpenSolution(targetItem.q.solution_drive_id, targetIdx, solutionWrongList);
    }
  };

  // 로딩 상태
  if (loading && viewMode === 'list') {
    return (
      <div className="py-24 flex flex-col items-center justify-center space-y-4">
        <Loader2 className="animate-spin text-violet-500" size={44} />
        <p className="text-white text-base font-black tracking-wider uppercase">
          시험 목록을 동기화하는 중...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500 relative">

      {/* ─────────────────────────────────────────────────────────────
          🚨 화면 이탈 잠금 오버레이 (선생님의 해제 승인 대기)
      ───────────────────────────────────────────────────────────── */}
      {isLocked && (
        <div className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-300">
          <div className="w-24 h-24 rounded-3xl bg-rose-500/20 border-2 border-rose-500/50 text-rose-500 flex items-center justify-center mb-6 shadow-2xl shadow-rose-500/30 animate-pulse">
            <ShieldAlert size={56} />
          </div>
          <h2 className="text-3xl md:text-5xl font-black text-white mb-4 tracking-tight">
            ⚠️ 시험 화면이 잠겼습니다!
          </h2>
          <p className="text-base md:text-lg text-rose-300 font-bold max-w-lg mb-2">
            시험 화면을 벗어나거나 다른 프로그램을 조작하여 이탈이 감지되었습니다.
          </p>
          <p className="text-xs md:text-sm text-slate-400 max-w-md mb-8 leading-relaxed">
            부정행위 방지를 위해 화면이 잠겼으며 <strong className="text-white font-bold">시험 시간은 일시정지</strong>되었습니다.<br />
            선생님이 모니터링 화면에서 확인 후 <strong className="text-rose-400 font-bold">잠금 해제 승인</strong>을 해주셔야 계속 응시할 수 있습니다.
          </p>

          <div className="flex items-center gap-3 px-6 py-4 bg-white/5 rounded-2xl border border-white/10 text-xs md:text-sm text-slate-300 font-mono shadow-inner">
            <Loader2 className="animate-spin text-rose-400" size={18} />
            <span>선생님의 잠금 해제 승인을 실시간 대기하고 있습니다...</span>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          1. 배정된 시험지 목록 화면 (VIEW: 'list')
      ───────────────────────────────────────────────────────────── */}
      {viewMode === 'list' && (
        <div className="space-y-8 pb-16">
          {/* 🔔 [신규] 선생님이 설정한 미완료 시험 리마인드 팝업 */}
          {pendingReminderExams.length > 0 && (
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
              <div className="bg-slate-900 border border-purple-500/40 rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl space-y-6 text-white relative animate-in fade-in zoom-in duration-200">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-purple-600/20 border border-purple-500/40 text-purple-400 flex items-center justify-center shrink-0">
                    <Bell size={24} className="animate-bounce" />
                  </div>
                  <div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-500/20 text-purple-300 border border-purple-500/30">
                      선생님의 맞춤 알림
                    </span>
                    <h3 className="text-xl font-black text-white mt-1">
                      풀어야 할 시험이 기다리고 있어요! 🎯
                    </h3>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  선생님이 배정한 미완료 맞춤 시험이 있습니다.<br />
                  지금 바로 응시하여 실력을 다잡아 보세요!
                </p>

                <div className="space-y-2.5 max-h-[240px] overflow-y-auto pr-1">
                  {pendingReminderExams.map((exam: any) => (
                    <div
                      key={exam.id}
                      className="p-3.5 bg-white/5 border border-white/10 hover:border-purple-500/50 rounded-2xl flex items-center justify-between gap-3 transition-all"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {exam.is_wrong_review ? (
                            <span className="px-2 py-0.5 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-md">
                              오답 클리닉
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-violet-500/20 text-violet-300 border border-violet-500/30 text-[10px] font-black rounded-md">
                              배정 시험
                            </span>
                          )}
                          {exam.title?.includes('쌍둥이') && (
                            <span className="px-1.5 py-0.5 bg-purple-500/30 text-purple-200 text-[10px] font-black rounded-md">
                              👯 쌍둥이
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-black text-white truncate">
                          {exam.title}
                        </h4>
                        <p className="text-[11px] text-slate-400">
                          총 {exam.question_count}문항 • {exam.duration_min > 0 ? `${exam.duration_min}분` : '시간제한 없음'}
                        </p>
                      </div>

                      <button
                        onClick={() => {
                          setDismissedRemindPopups(true);
                          handleStartExam(exam.id);
                        }}
                        className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-xl text-xs font-black shadow-lg shadow-purple-600/30 shrink-0 transition-all cursor-pointer"
                      >
                        지금 풀기 🚀
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-end pt-2 border-t border-white/10">
                  <button
                    onClick={() => setDismissedRemindPopups(true)}
                    className="px-4 py-2 text-xs font-bold text-slate-400 hover:text-white transition-colors cursor-pointer"
                  >
                    나중에 풀기 (닫기)
                  </button>
                </div>
              </div>
            </div>
          )}
          <div className="text-center space-y-3">
            <h2 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase text-white">
              {paperCategoryFilter === 'worksheet' ? (
                <>
                  ASSIGNED <span className="text-emerald-400">WORKSHEETS</span>
                </>
              ) : (
                <>
                  ASSIGNED <span className="text-violet-500">EXAMS</span>
                </>
              )}
            </h2>
            <p className="text-xs md:text-sm font-bold text-slate-400">
              {paperCategoryFilter === 'worksheet'
                ? '선생님이 교재 분석을 통해 배정한 맞춤 보충 학습지 및 학습지용 보물회수 목록입니다.'
                : '선생님이 배정한 단일 시험지 및 카트리지(묶음) 시험지 목록입니다.'}
            </p>

            {/* 탭 전환 */}
            <div className="flex justify-center pt-2">
              <div className="bg-white/5 p-1 rounded-2xl border border-white/10 flex gap-1 flex-wrap justify-center">
                <button
                  onClick={() => setListTab('single')}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                    listTab === 'single'
                      ? paperCategoryFilter === 'worksheet'
                        ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                        : 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileCheck size={16} />
                  {paperCategoryFilter === 'worksheet' ? `일반 학습지 (${singleExams.length})` : `단일 시험지 (${singleExams.length})`}
                </button>
                {paperCategoryFilter !== 'worksheet' && (
                  <>
                    <button
                      onClick={() => setListTab('special')}
                      className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                        listTab === 'special'
                          ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/30 font-extrabold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sparkles size={16} className={listTab === 'special' ? 'text-slate-950 fill-slate-950' : 'text-amber-400'} />
                      스페셜 시험지 ({specialExams.length})
                    </button>
                    <button
                      onClick={() => setListTab('bundle')}
                      className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                        listTab === 'bundle'
                          ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Layers size={16} />
                      시험지 묶음 카트리지 ({bundleList.length})
                    </button>
                    <button
                      onClick={() => setListTab('wrong')}
                      className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                        listTab === 'wrong'
                          ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <RotateCcw size={16} />
                      오답 시험지 ({wrongExams.length})
                    </button>
                  </>
                )}
                <button
                  onClick={() => setListTab('treasure')}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                    listTab === 'treasure'
                      ? 'bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 text-slate-950 shadow-xl shadow-amber-500/40 font-extrabold ring-2 ring-yellow-300 scale-[1.03]'
                      : 'text-amber-300 hover:text-amber-200 hover:bg-amber-400/10 border border-amber-400/20'
                  }`}
                >
                  <Sparkles size={16} className={listTab === 'treasure' ? 'text-slate-950 fill-slate-950 animate-bounce' : 'text-amber-400 animate-pulse'} />
                  <span className="tracking-tight">
                    💎 {paperCategoryFilter === 'worksheet' ? `보물회수 학습지 (${treasureExams.length})` : `보물회수 (${treasureExams.length})`}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* 🌟 탭: 스페셜 시험지 목록 */}
          {listTab === 'special' && (
            specialExams.length === 0 ? (
              <div className="bg-white/5 border border-dashed border-amber-500/20 rounded-[40px] p-16 text-center space-y-4 max-w-xl mx-auto">
                <div className="w-16 h-16 bg-amber-500/20 text-amber-400 rounded-3xl flex items-center justify-center mx-auto shadow-lg shadow-amber-500/10">
                  <Sparkles size={32} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-white">배정된 스페셜 시험지가 없습니다</h3>
                  <p className="text-xs text-slate-500 font-bold">
                    선생님이 복습 관리에서 나만을 위한 스페셜 시험지를 배정하면 이곳에 나타납니다!
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {specialExams.map((exam: any) => {
                  const isSubmitted = exam.is_submitted;
                  return (
                    <div
                      key={exam.id}
                      className="bg-gradient-to-b from-amber-500/10 to-transparent border border-amber-500/30 hover:border-amber-400 rounded-[32px] p-6 shadow-2xl backdrop-blur-3xl transition-all flex flex-col justify-between group relative overflow-hidden"
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-3 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[11px] font-black rounded-full flex items-center gap-1">
                              <Sparkles size={11} /> 스페셜
                            </span>
                            {getExamLockdownActive(exam) ? (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Lock size={11} /> 이탈잠금
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Unlock size={11} /> 자율응시
                              </span>
                            )}
                            {getExamRequireProof(exam) && (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Camera size={11} /> 사진인증
                              </span>
                            )}
                          </div>
                          {isSubmitted ? (
                            <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                              <CheckCircle2 size={13} />
                              완료 ({exam.submission?.score}점)
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs font-bold text-amber-300 bg-amber-500/20 px-2.5 py-0.5 rounded-full border border-amber-500/30 animate-pulse">
                              <Clock size={13} />
                              응시 대기
                            </span>
                          )}
                        </div>

                        <div>
                          <h3 className="text-2xl font-black text-white group-hover:text-amber-300 transition-colors line-clamp-2 leading-tight">
                            {exam.title}
                          </h3>
                          <p className="text-xs text-slate-400 font-bold mt-2">
                            총 {exam.question_count}문항 • {exam.duration_min > 0 ? `제한시간 ${exam.duration_min}분` : '제한시간 무제한'}
                          </p>
                        </div>

                        {isSubmitted && exam.submission && (
                          <div className="bg-white/5 rounded-2xl p-3 flex items-center justify-between border border-white/5 text-xs">
                            <span className="text-slate-400 font-bold">채점 결과</span>
                            <span className="text-amber-400 font-black text-sm">
                              {exam.submission.correct_count} / {exam.submission.total_questions} 정답 ({exam.submission.score}점)
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="pt-6 mt-6 border-t border-white/10">
                        {isSubmitted ? (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 bg-white/10 hover:bg-white/20 text-white font-black text-xs rounded-2xl transition-all flex items-center justify-center gap-2 group-hover:scale-[1.02]"
                          >
                            <Eye size={16} />
                            결과 및 인증샷 확인
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-2xl transition-all shadow-xl shadow-amber-500/20 flex items-center justify-center gap-2 group-hover:scale-[1.02]"
                          >
                            <PlayCircle size={16} />
                            스페셜 시험 시작하기
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {/* 탭 1: 단일 시험지 목록 */}
          {listTab === 'single' && (
            singleExams.length === 0 ? (
              <div className="bg-white/5 border border-dashed border-white/10 rounded-[40px] p-16 text-center space-y-4 max-w-xl mx-auto">
                <div className="w-16 h-16 bg-violet-500/20 text-violet-400 rounded-3xl flex items-center justify-center mx-auto">
                  <FileCheck size={32} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-white">배정된 시험지가 없습니다</h3>
                  <p className="text-xs text-slate-500 font-bold">
                    선생님이 새로운 시험지를 배정하면 이곳에 표시됩니다!
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {singleExams.map((exam: any) => {
                  const isSubmitted = exam.is_submitted;
                  const tempProg = tempProgressMap[exam.id];
                  const hasTempProgress = !isSubmitted && Boolean(
                    tempProg && (
                      tempProg.answered_count > 0 ||
                      (Array.isArray(tempProg.unknown_questions) && tempProg.unknown_questions.length > 0) ||
                      (tempProg.time_left !== undefined && tempProg.time_left > 0)
                    )
                  );

                  const totalQuestions = exam.question_count || tempProg?.total_questions || (exam.questions?.length || 1);
                  const answeredCount = tempProg?.answered_count || 0;
                  const unknownCount = Array.isArray(tempProg?.unknown_questions)
                    ? tempProg.unknown_questions.length
                    : (tempProg?.answers ? Object.values(tempProg.answers).filter(v => v === '모름').length : 0);
                  const unansweredCount = Math.max(0, totalQuestions - answeredCount - unknownCount);

                  const answeredPercent = Math.min(100, Math.round((answeredCount / totalQuestions) * 100));
                  const unknownPercent = Math.min(100 - answeredPercent, Math.round((unknownCount / totalQuestions) * 100));
                  const totalProgressPercent = Math.min(100, Math.round(((answeredCount + unknownCount) / totalQuestions) * 100));

                  return (
                    <div
                      key={exam.id}
                      className={`bg-white/5 border rounded-[32px] p-6 shadow-2xl backdrop-blur-3xl transition-all flex flex-col justify-between group relative overflow-hidden ${
                        hasTempProgress
                          ? 'border-cyan-500/40 shadow-cyan-500/10'
                          : 'border-white/10 hover:border-violet-500/50'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-3 py-1 bg-violet-500/20 text-violet-300 border border-violet-500/30 text-[11px] font-black rounded-full">
                              {exam.grade}
                            </span>
                            {getExamLockdownActive(exam) ? (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Lock size={11} /> 이탈잠금
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Unlock size={11} /> 자율응시
                              </span>
                            )}
                            {getExamRequireProof(exam) && (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Camera size={11} /> 사진인증
                              </span>
                            )}
                          </div>
                          {hasTempProgress ? (
                            <span className="flex items-center gap-1.5 text-xs font-black text-cyan-300 bg-cyan-500/20 px-3 py-1 rounded-full border border-cyan-400/40 shadow-sm animate-pulse">
                              <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                              응시 중 (임시저장)
                            </span>
                          ) : isSubmitted ? (
                            <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                              <CheckCircle2 size={13} />
                              제출 완료 ({exam.submission?.score}점)
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs font-bold text-amber-400 bg-amber-500/10 px-2.5 py-0.5 rounded-full border border-amber-500/20">
                              <Clock size={13} />
                              미응시
                            </span>
                          )}
                        </div>

                        <div>
                          <h3 className="text-2xl font-black text-white group-hover:text-violet-400 transition-colors line-clamp-2 leading-tight">
                            {exam.title}
                          </h3>
                          <p className="text-xs text-slate-500 font-bold mt-2">
                            총 {exam.question_count}문항 • {exam.duration_min > 0 ? `제한시간 ${exam.duration_min}분` : '제한시간 무제한'}
                          </p>
                        </div>

                        {/* 🌟 [오라버니 기획 & 타당성 검토 완료] 비율 기반 연속 스택 프로그레스 바 (200문항 대용량도 100% 칼맞춤) */}
                        {hasTempProgress && (
                          <div className="bg-[#090f20]/90 border border-cyan-500/20 rounded-2xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-black text-amber-300">
                                <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center">
                                  <Clock size={13} />
                                </div>
                                <span>
                                  남은 시간: <span className="font-mono text-sm tracking-wider text-amber-200">
                                    {exam.duration_min <= 0 ? '자율 학습 (무제한)' : formatRemainingTime(tempProg.time_left ?? (exam.duration_min * 60))}
                                  </span>
                                </span>
                              </div>
                              <div className="text-[11px] font-black text-cyan-400 font-mono">
                                진행률 {totalProgressPercent}% ({answeredCount}/{totalQuestions})
                              </div>
                            </div>

                            {/* 단일 연속 스택 바: 0~100% 비율 기반 */}
                            <div className="w-full bg-slate-800/90 h-3 rounded-full overflow-hidden flex shadow-inner border border-white/5 relative">
                              {answeredPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full transition-all duration-300"
                                  style={{ width: `${answeredPercent}%` }}
                                  title={`푼 문제: ${answeredCount}문항`}
                                />
                              )}
                              {unknownPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-amber-400 to-yellow-400 h-full transition-all duration-300"
                                  style={{ width: `${unknownPercent}%` }}
                                  title={`모름: ${unknownCount}문항`}
                                />
                              )}
                              <div
                                className="bg-slate-700/60 h-full flex-1 transition-all duration-300"
                                title={`안 푼 문제: ${unansweredCount}문항`}
                              />
                            </div>

                            {/* 3대 메트릭 피치 칩 */}
                            <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px] font-bold">
                              <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                                <span className="truncate">푼 문제 <b className="font-mono text-emerald-200">{answeredCount}</b></span>
                              </div>
                              <div className="bg-amber-500/10 border border-amber-500/20 text-amber-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"></span>
                                <span className="truncate">모름 <b className="font-mono text-amber-200">{unknownCount}</b></span>
                              </div>
                              <div className="bg-slate-800 border border-slate-700 text-slate-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0"></span>
                                <span className="truncate">안 푼 문제 <b className="font-mono text-rose-300">{unansweredCount}</b></span>
                              </div>
                            </div>
                          </div>
                        )}

                        {isSubmitted && exam.submission && (
                          <div className="bg-white/5 rounded-2xl p-3 flex items-center justify-between border border-white/5 text-xs">
                            <span className="text-slate-400 font-bold">채점 결과</span>
                            <span className="text-emerald-400 font-black text-sm">
                              {exam.submission.correct_count} / {exam.submission.total_questions} 정답 ({exam.submission.score}점)
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="pt-6 mt-4 border-t border-white/10">
                        {hasTempProgress ? (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white shadow-lg shadow-cyan-500/25 active:scale-[0.99] cursor-pointer"
                          >
                            <Play size={16} />
                            <span>이어서 응시하기 ({(tempProg.current_question_idx ?? 0) + 1}번 문항부터)</span>
                          </button>
                        ) : isSubmitted ? (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                          >
                            <Eye size={16} />
                            <span>채점 결과 & 해설 보기</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/30 cursor-pointer"
                          >
                            <FileCheck size={16} />
                            <span>시험 시작하기</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {/* 탭 2: 카트리지(시험지 묶음) 목록 */}
          {listTab === 'bundle' && (
            bundleList.length === 0 ? (
              <div className="bg-white/5 border border-dashed border-white/10 rounded-[40px] p-16 text-center space-y-4 max-w-xl mx-auto">
                <div className="w-16 h-16 bg-violet-500/20 text-violet-400 rounded-3xl flex items-center justify-center mx-auto">
                  <Layers size={32} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-white">배정된 시험지 묶음이 없습니다</h3>
                  <p className="text-xs text-slate-500 font-bold">
                    선생님이 카트리지 묶음 시험지를 배정하면 이곳에 표시됩니다!
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {bundleList.map(bundle => (
                  <div
                    key={bundle.id}
                    className="bg-white/5 border border-white/10 hover:border-violet-500/50 rounded-[32px] p-6 shadow-2xl backdrop-blur-3xl transition-all flex flex-col justify-between group relative overflow-hidden"
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="px-3 py-1 bg-violet-500/20 text-violet-300 border border-violet-500/30 text-[11px] font-black rounded-full flex items-center gap-1.5">
                          <Layers size={12} />
                          {bundle.grade} 묶음
                        </span>
                        <span className="text-xs font-bold text-violet-400 bg-violet-500/10 px-2.5 py-0.5 rounded-full border border-violet-500/20">
                          총 {bundle.items.length}회차 구성
                        </span>
                      </div>

                      <div>
                        <h3 className="text-2xl font-black text-white group-hover:text-violet-400 transition-colors line-clamp-2 leading-tight">
                          {bundle.title}
                        </h3>
                        {bundle.description && (
                          <p className="text-xs text-slate-400 font-medium mt-1 line-clamp-2">
                            {bundle.description}
                          </p>
                        )}
                      </div>

                      {/* 회차별 시험지 서브 리스트 */}
                      <div className="space-y-2 pt-2 border-t border-white/5">
                        <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest">
                          포함된 시험지 순서
                        </p>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                          {bundle.items.map((item, idx) => (
                            <div
                              key={item.exam_id}
                              className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/5 text-xs"
                            >
                              <div className="flex items-center gap-2 truncate">
                                <span className="w-5 h-5 rounded-lg bg-violet-600/30 text-violet-300 font-black flex items-center justify-center text-[10px] shrink-0">
                                  {idx + 1}
                                </span>
                                <span className="font-bold text-slate-200 truncate">{item.exam_title}</span>
                              </div>
                              <span className="text-[10px] text-slate-500 shrink-0 font-medium ml-2">
                                {item.question_count ? `${item.question_count}문항` : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="pt-6 mt-4 border-t border-white/10">
                      <button
                        onClick={() => {
                          if (bundle.items.length > 0) {
                            handleStartExam(bundle.items[0].exam_id, bundle, 1);
                          }
                        }}
                        className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-lg shadow-violet-600/30"
                      >
                        <PlayCircle size={16} />
                        <span>카트리지 1회차부터 응시 시작</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {/* 탭 3: 오답 시험지 목록 */}
          {listTab === 'wrong' && (
            wrongExams.length === 0 ? (
              <div className="bg-white/5 border border-dashed border-rose-500/20 rounded-[40px] p-16 text-center space-y-4 max-w-xl mx-auto">
                <div className="w-16 h-16 bg-rose-500/20 text-rose-400 rounded-3xl flex items-center justify-center mx-auto">
                  <RotateCcw size={32} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-black text-white">배정된 오답 시험지가 없습니다</h3>
                  <p className="text-xs text-slate-500 font-bold">
                    선생님이 시험 응시 후 오답 처리를 진행하면, 틀린 문제들만 모아 이곳에 오답 시험지가 배정됩니다!
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {wrongExams.map((exam: any) => {
                  const isSubmitted = exam.is_submitted;
                  const tempProg = tempProgressMap[exam.id];
                  const hasTempProgress = !isSubmitted && Boolean(
                    tempProg && (
                      tempProg.answered_count > 0 ||
                      (Array.isArray(tempProg.unknown_questions) && tempProg.unknown_questions.length > 0) ||
                      (tempProg.time_left !== undefined && tempProg.time_left > 0)
                    )
                  );

                  const totalQuestions = exam.question_count || tempProg?.total_questions || (exam.questions?.length || 1);
                  const answeredCount = tempProg?.answered_count || 0;
                  const unknownCount = Array.isArray(tempProg?.unknown_questions)
                    ? tempProg.unknown_questions.length
                    : (tempProg?.answers ? Object.values(tempProg.answers).filter(v => v === '모름').length : 0);
                  const unansweredCount = Math.max(0, totalQuestions - answeredCount - unknownCount);

                  const answeredPercent = Math.min(100, Math.round((answeredCount / totalQuestions) * 100));
                  const unknownPercent = Math.min(100 - answeredPercent, Math.round((unknownCount / totalQuestions) * 100));
                  const totalProgressPercent = Math.min(100, Math.round(((answeredCount + unknownCount) / totalQuestions) * 100));

                  return (
                    <div
                      key={exam.id}
                      className={`bg-white/5 border rounded-[32px] p-6 shadow-2xl backdrop-blur-3xl transition-all flex flex-col justify-between group relative overflow-hidden ${
                        hasTempProgress
                          ? 'border-cyan-500/40 shadow-cyan-500/10'
                          : 'border-rose-500/30 hover:border-rose-500/60'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-3 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-black rounded-full flex items-center gap-1.5">
                              <RotateCcw size={12} />
                              오답 클리닉
                            </span>
                            {exam.title?.includes('쌍둥이') && (
                              <span className="px-2.5 py-1 bg-gradient-to-r from-purple-500/30 to-indigo-500/30 text-purple-200 border border-purple-500/40 text-[10px] font-black rounded-full flex items-center gap-1 shadow-sm">
                                <span>👯 쌍둥이 변형</span>
                              </span>
                            )}
                            {getExamLockdownActive(exam) ? (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Lock size={11} /> 이탈잠금
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Unlock size={11} /> 자율응시
                              </span>
                            )}
                            {getExamRequireProof(exam) && (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Camera size={11} /> 사진인증
                              </span>
                            )}
                          </div>
                          {hasTempProgress ? (
                            <span className="flex items-center gap-1.5 text-xs font-black text-cyan-300 bg-cyan-500/20 px-3 py-1 rounded-full border border-cyan-400/40 shadow-sm animate-pulse">
                              <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                              응시 중 (임시저장)
                            </span>
                          ) : isSubmitted ? (
                            <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                              <CheckCircle2 size={13} />
                              제출 완료 ({exam.submission?.score}점)
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-xs font-bold text-rose-400 bg-rose-500/10 px-2.5 py-0.5 rounded-full border border-rose-500/20">
                              <Clock size={13} />
                              미응시
                            </span>
                          )}
                        </div>

                        {(() => {
                          const parsed = parseExamRoundAndBaseTitle(exam.title);
                          const roundNum = exam.wrong_round || parsed.currentRound;
                          const cleanDisplayTitle = parseExamRoundAndBaseTitle(exam.base_exam_title || exam.title).cleanBaseTitle;
                          const isTwinVariant =
                            exam.is_twin_variant !== undefined
                              ? Boolean(exam.is_twin_variant)
                              : (Array.isArray(exam.questions) && exam.questions.some((q: any) => q.is_twin)) ||
                                (/^\[[^\]]*쌍둥이/i.test(exam.title) && parsed.isTwin);

                          return (
                            <div>
                              {roundNum > 0 && (
                                <div className="mb-1.5">
                                  <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black inline-flex items-center gap-1 shadow-xs">
                                    <RotateCcw size={10} />
                                    <span>오답 {roundNum}회차</span>
                                    <span className="opacity-80 font-bold">• {isTwinVariant ? '변형' : '원본'}</span>
                                  </span>
                                </div>
                              )}
                              <h3 className="text-2xl font-black text-white group-hover:text-rose-400 transition-colors line-clamp-2 leading-tight" title={cleanDisplayTitle}>
                                {cleanDisplayTitle}
                              </h3>
                              <p className="text-xs text-slate-500 font-bold mt-2">
                                오답 문항 총 {exam.question_count}문제 • {exam.duration_min > 0 ? `제한시간 ${exam.duration_min}분` : '제한시간 무제한'}
                              </p>
                            </div>
                          );
                        })()}

                        {/* 🌟 [오라버니 기획 & 타당성 검토 완료] 비율 기반 연속 스택 프로그레스 바 */}
                        {hasTempProgress && (
                          <div className="bg-[#090f20]/90 border border-cyan-500/20 rounded-2xl p-4 space-y-3 mt-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-black text-amber-300">
                                <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center">
                                  <Clock size={13} />
                                </div>
                                <span>
                                  남은 시간: <span className="font-mono text-sm tracking-wider text-amber-200">
                                    {exam.duration_min <= 0 ? '자율 학습 (무제한)' : formatRemainingTime(tempProg.time_left ?? (exam.duration_min * 60))}
                                  </span>
                                </span>
                              </div>
                              <div className="text-[11px] font-black text-cyan-400 font-mono">
                                진행률 {totalProgressPercent}% ({answeredCount}/{totalQuestions})
                              </div>
                            </div>

                            <div className="w-full bg-slate-800/90 h-3 rounded-full overflow-hidden flex shadow-inner border border-white/5 relative">
                              {answeredPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full transition-all duration-300"
                                  style={{ width: `${answeredPercent}%` }}
                                  title={`푼 문제: ${answeredCount}문항`}
                                />
                              )}
                              {unknownPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-amber-400 to-yellow-400 h-full transition-all duration-300"
                                  style={{ width: `${unknownPercent}%` }}
                                  title={`모름: ${unknownCount}문항`}
                                />
                              )}
                              <div
                                className="bg-slate-700/60 h-full flex-1 transition-all duration-300"
                                title={`안 푼 문제: ${unansweredCount}문항`}
                              />
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px] font-bold">
                              <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                                <span className="truncate">푼 문제 <b className="font-mono text-emerald-200">{answeredCount}</b></span>
                              </div>
                              <div className="bg-amber-500/10 border border-amber-500/20 text-amber-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"></span>
                                <span className="truncate">모름 <b className="font-mono text-amber-200">{unknownCount}</b></span>
                              </div>
                              <div className="bg-slate-800 border border-slate-700 text-slate-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0"></span>
                                <span className="truncate">안 푼 문제 <b className="font-mono text-rose-300">{unansweredCount}</b></span>
                              </div>
                            </div>
                          </div>
                        )}

                        {isSubmitted && exam.submission && (
                          <div className="bg-white/5 rounded-2xl p-3 flex items-center justify-between border border-white/5 text-xs">
                            <span className="text-slate-400 font-bold">오답 재채점 결과</span>
                            <span className="text-emerald-400 font-black text-sm">
                              {exam.submission.correct_count} / {exam.submission.total_questions} 정답 ({exam.submission.score}점)
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="pt-6 mt-4 border-t border-white/10">
                        {hasTempProgress ? (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white shadow-lg shadow-cyan-500/25 active:scale-[0.99] cursor-pointer"
                          >
                            <Play size={16} />
                            <span>이어서 응시하기 ({(tempProg.current_question_idx ?? 0) + 1}번 문항부터)</span>
                          </button>
                        ) : isSubmitted ? (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                          >
                            <Eye size={16} />
                            <span>채점 결과 & 해설 보기</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStartExam(exam.id)}
                            className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30 cursor-pointer"
                          >
                            <RotateCcw size={16} />
                            <span>오답 다시 풀기</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {/* 💎 탭 4: [신규] 보물회수 시험지 목록 */}
          {listTab === 'treasure' && (
            treasureExams.length === 0 ? (
              <div className="bg-gradient-to-b from-amber-500/10 via-white/5 to-transparent border border-dashed border-amber-500/30 rounded-[40px] p-16 text-center space-y-4 max-w-xl mx-auto shadow-2xl backdrop-blur-3xl">
                <div className="w-20 h-20 bg-gradient-to-tr from-amber-500/30 via-yellow-400/20 to-amber-300/30 text-amber-300 rounded-3xl flex items-center justify-center mx-auto shadow-xl shadow-amber-500/20 border border-amber-400/30 animate-pulse">
                  <Sparkles size={40} className="fill-amber-300" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-2xl font-black text-amber-200 tracking-tight">
                    배정된 💎 보물회수 시험지가 없습니다
                  </h3>
                  <p className="text-xs text-slate-400 font-bold leading-relaxed">
                    오답은 성장의 가장 값진 보물입니다! <br />
                    선생님이 나만을 위한 보물회수 반복 코스를 배정하면 이곳에 반짝이는 시험지가 나타납니다.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {treasureExams.map((exam: any) => {
                  const isSubmitted = exam.is_submitted;
                  const tempProg = tempProgressMap[exam.id];
                  const hasTempProgress = !isSubmitted && Boolean(
                    tempProg && (
                      tempProg.answered_count > 0 ||
                      (Array.isArray(tempProg.unknown_questions) && tempProg.unknown_questions.length > 0) ||
                      (tempProg.time_left !== undefined && tempProg.time_left > 0)
                    )
                  );

                  const totalQuestions = exam.question_count || tempProg?.total_questions || (exam.questions?.length || 1);
                  const answeredCount = tempProg?.answered_count || 0;
                  const unknownCount = Array.isArray(tempProg?.unknown_questions)
                    ? tempProg.unknown_questions.length
                    : (tempProg?.answers ? Object.values(tempProg.answers).filter(v => v === '모름').length : 0);
                  const unansweredCount = Math.max(0, totalQuestions - answeredCount - unknownCount);

                  const answeredPercent = Math.min(100, Math.round((answeredCount / totalQuestions) * 100));
                  const unknownPercent = Math.min(100 - answeredPercent, Math.round((unknownCount / totalQuestions) * 100));
                  const totalProgressPercent = Math.min(100, Math.round(((answeredCount + unknownCount) / totalQuestions) * 100));

                  return (
                    <div
                      key={exam.id}
                      className={`bg-gradient-to-b from-amber-500/10 via-slate-900/60 to-slate-950/80 border rounded-[32px] p-6 shadow-2xl backdrop-blur-3xl transition-all flex flex-col justify-between group relative overflow-hidden ring-1 hover:shadow-amber-500/10 ${
                        hasTempProgress
                          ? 'border-cyan-500/40 ring-cyan-400/40 shadow-cyan-500/10'
                          : 'border-amber-500/40 hover:border-amber-400/80 ring-amber-400/20 hover:ring-amber-400/50'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-3 py-1 bg-gradient-to-r from-amber-500/30 to-yellow-500/30 text-amber-200 border border-amber-400/40 text-[11px] font-black rounded-full flex items-center gap-1.5 shadow-sm">
                              <Sparkles size={12} className="fill-amber-300 text-amber-300 animate-spin" style={{ animationDuration: '4s' }} />
                              보물회수 코스
                            </span>
                            {getExamLockdownActive(exam) ? (
                              <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Lock size={11} /> 이탈잠금
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Unlock size={11} /> 자율응시
                              </span>
                            )}
                            {getExamRequireProof(exam) && (
                              <span className="px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-black rounded-full flex items-center gap-1">
                                <Camera size={11} /> 사진인증
                              </span>
                            )}
                          </div>
                          {/* 🌟 [오라버니 기획 v2.0] 총 회차 / 할부 세트 기준 엄격 표기 */}
                          {(() => {
                            const parsed = parseExamRoundAndBaseTitle(exam.title);
                            const roundNum = exam.wrong_round || parsed.currentRound || 1;
                            const tConfig = exam.treasure_config;
                            const instCfg = tConfig?.installment;
                            const isInstallment = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
                            const instProgress = isInstallment && instCfg
                              ? computeInstallmentProgress(instCfg, (exam.submission as any)?.round_history || [])
                              : null;

                            // 보물회수 코스는 기본 5회차 코스
                            const repeatRounds = instProgress
                              ? instProgress.totalCourseRounds
                              : (tConfig?.total_rounds || tConfig?.repeat_rounds || 5);
                            const subCompleted = Number((exam.submission as any)?.completed_rounds) || 0;
                            const subCurrent = Number((exam.submission as any)?.current_round) || 0;
                            const historyLen = Array.isArray((exam.submission as any)?.round_history)
                              ? (exam.submission as any).round_history.length
                              : 0;
                            const examRound = Number(exam.wrong_round) || Number(parsed.currentRound) || 0;

                            // DB 완주 수, 이력 수, 현재 라운드 중 최대값을 신뢰
                            let completedRounds = instProgress
                              ? instProgress.completedCourseRounds
                              : Math.max(subCompleted, historyLen);
                            if (!instProgress && completedRounds === 0 && isSubmitted) {
                              completedRounds = Math.max(subCurrent, examRound, 1);
                            }
                            const isAllCompleted = instProgress
                              ? instProgress.isAllCompleted
                              : (isSubmitted && completedRounds >= repeatRounds);
                            const currentActiveRound = hasTempProgress
                              ? (tempProg?.round || roundNum)
                              : (completedRounds < repeatRounds ? completedRounds + 1 : completedRounds);
                            const currentQNum = (tempProg?.current_question_idx ?? 0) + 1;

                            // 1) 전 코스 완주
                            if (isAllCompleted) {
                              return (
                                <span className="flex items-center gap-1.5 text-xs font-black text-amber-300 bg-amber-500/25 px-3 py-1 rounded-full border border-amber-400/50 shadow-md">
                                  <Sparkles size={12} className="fill-amber-300 text-amber-300" />
                                  {instProgress
                                    ? `🏆 ${instCfg!.sets.length}세트 (${repeatRounds}바퀴) 전 코스 완주`
                                    : `🏆 ${repeatRounds}회차 전 코스 완주 (ALL CLEAR)`}
                                </span>
                              );
                            }

                            // 2) 문제 풀다가 멈춘 경우 (임시저장)
                            if (hasTempProgress) {
                              return (
                                <span className="flex items-center gap-1.5 text-xs font-black text-cyan-300 bg-cyan-500/20 px-3 py-1 rounded-full border border-cyan-400/40 shadow-sm animate-pulse">
                                  <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                                  {instProgress
                                    ? `⏳ 세트 ${instProgress.activeSetIndex + 1} · ${instProgress.activeSetRound}바퀴 ${currentQNum}번 풀이 중`
                                    : `⏳ ${currentActiveRound}회차 ${currentQNum}번 풀이 중`}
                                </span>
                              );
                            }

                            // 3) 할부 모드 진행 중 또는 일반 특정 회차 완료
                            if (instProgress) {
                              return (
                                <span className="flex items-center gap-1 text-xs font-bold text-amber-200 bg-amber-500/20 px-3 py-1 rounded-full border border-amber-400/40">
                                  💎 세트 {instProgress.activeSetIndex + 1} · {instProgress.activeSetRound}/{instCfg!.sets[instProgress.activeSetIndex]?.rounds}바퀴 도전 대기
                                </span>
                              );
                            }

                            if (completedRounds > 0) {
                              return (
                                <span className="flex items-center gap-1 text-xs font-bold text-emerald-300 bg-emerald-500/20 px-3 py-1 rounded-full border border-emerald-400/40">
                                  <CheckCircle2 size={13} />
                                  💎 {repeatRounds}회차 중 {completedRounds}회차 완료 ({exam.submission?.score}점)
                                </span>
                              );
                            }

                            // 4) 1회차 시작 전
                            return (
                              <span className="text-[11px] font-black text-amber-400/80 bg-amber-400/10 px-2.5 py-0.5 rounded-full border border-amber-400/20">
                                제 1회차 도전 대기
                              </span>
                            );
                          })()}
                        </div>

                        {(() => {
                          const parsed = parseExamRoundAndBaseTitle(exam.title);
                          const roundNum = exam.wrong_round || parsed.currentRound || 1;
                          const tConfig = exam.treasure_config;
                          const instCfg = tConfig?.installment;
                          const isInstallment = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
                          const instProgress = isInstallment && instCfg
                            ? computeInstallmentProgress(instCfg, (exam.submission as any)?.round_history || [])
                            : null;

                          const repeatRounds = instProgress
                            ? instProgress.totalCourseRounds
                            : (tConfig?.total_rounds || tConfig?.repeat_rounds || 5);
                          const subCompleted = Number((exam.submission as any)?.completed_rounds) || 0;
                          const subCurrent = Number((exam.submission as any)?.current_round) || 0;
                          const historyLen = Array.isArray((exam.submission as any)?.round_history)
                            ? (exam.submission as any).round_history.length
                            : 0;
                          const examRound = Number(exam.wrong_round) || Number(parsed.currentRound) || 0;

                          let completedRounds = instProgress
                            ? instProgress.completedCourseRounds
                            : Math.max(subCompleted, historyLen);
                          if (!instProgress && completedRounds === 0 && isSubmitted) {
                            completedRounds = Math.max(subCurrent, examRound, 1);
                          }
                          const isAllCompleted = instProgress
                            ? instProgress.isAllCompleted
                            : (isSubmitted && completedRounds >= repeatRounds);
                          const currentActiveRound = hasTempProgress
                            ? (tempProg?.round || roundNum)
                            : (completedRounds < repeatRounds ? completedRounds + 1 : completedRounds);

                          const cleanDisplayTitle = parseExamRoundAndBaseTitle(exam.base_exam_title || exam.title).cleanBaseTitle;
                          const isTwinVariant =
                            exam.is_twin_variant !== undefined
                              ? Boolean(exam.is_twin_variant)
                              : (Array.isArray(exam.questions) && exam.questions.some((q: any) => q.is_twin)) ||
                                (/^\[[^\]]*쌍둥이/i.test(exam.title) && parsed.isTwin);

                          return (
                            <div>
                              <div className="mb-1.5 flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-400/30 text-[10px] font-black inline-flex items-center gap-1 shadow-xs">
                                  <Sparkles size={10} className="fill-amber-300 text-amber-300" />
                                  <span>
                                    {instProgress
                                      ? `🧩 할부·누적 ${instCfg!.sets.length}세트 (${completedRounds}/${repeatRounds}바퀴)`
                                      : `💎 보물회수 ${isAllCompleted ? `${repeatRounds}회차 완주` : `${repeatRounds}회차 중 ${completedRounds > 0 ? `${completedRounds}회차 완료` : '1회차 대기'}`}`}
                                  </span>
                                  <span className="opacity-80 font-bold">• {isTwinVariant ? '변형' : '원본'}</span>
                                </span>
                                <span className="text-[10px] text-amber-300/80 font-bold">
                                  {instProgress
                                    ? `(${instCfg!.chunk_size}문항 분할 · ${instCfg!.unlock_mode === 'sequential' ? '완료 시 순차 해금' : '자유 선택'})`
                                    : `(총 ${repeatRounds}회 코스)`}
                                </span>
                              </div>
                              <h3 className="text-xl font-black text-white group-hover:text-amber-200 transition-colors line-clamp-2" title={cleanDisplayTitle}>
                                {cleanDisplayTitle}
                              </h3>
                              {(() => {
                                let durationLabel = exam.duration_min > 0 ? `기본 ${exam.duration_min}분` : '무제한';
                                if (instProgress && instCfg && tConfig) {
                                  const baseDur = resolveTreasureBaseDuration(tConfig, exam.duration_min);
                                  if (baseDur <= 0) {
                                    durationLabel = '무제한';
                                  } else {
                                    const allDurs: number[] = [];
                                    instCfg.sets.forEach((s: InstallmentSetPlan) => {
                                      const activeCnt = s.question_ids.length + (s.recall_schedule?.[0]?.length || 0);
                                      for (let r = 1; r <= Math.max(1, s.rounds); r++) {
                                        allDurs.push(
                                          calculateInstallmentRoundDuration(
                                            baseDur,
                                            exam.question_count || 1,
                                            Math.max(1, activeCnt),
                                            r,
                                            tConfig,
                                            s.set_index
                                          )
                                        );
                                      }
                                    });
                                    const activeSetObj = instCfg.sets[instProgress.activeSetIndex];
                                    const activeCnt = activeSetObj
                                      ? activeSetObj.question_ids.length + (activeSetObj.recall_schedule?.[0]?.length || 0)
                                      : 1;
                                    const nextDur = calculateInstallmentRoundDuration(
                                      baseDur,
                                      exam.question_count || 1,
                                      Math.max(1, activeCnt),
                                      instProgress.activeSetRound,
                                      tConfig,
                                      instProgress.activeSetIndex
                                    );
                                    const minD = allDurs.length > 0 ? Math.min(...allDurs) : nextDur;
                                    const maxD = allDurs.length > 0 ? Math.max(...allDurs) : nextDur;
                                    durationLabel =
                                      minD === maxD
                                        ? `바퀴당 ${minD}분`
                                        : isAllCompleted
                                        ? `바퀴당 ${minD}~${maxD}분`
                                        : `바퀴당 ${minD}~${maxD}분 (다음 ${nextDur}분)`;
                                  }
                                }
                                return (
                                  <p className="text-xs text-amber-300/70 font-bold mt-2 flex items-center gap-2 flex-wrap">
                                    <span>💎 보물 문항 총 {exam.question_count}문제</span>
                                    <span>•</span>
                                    <span>{durationLabel}</span>
                                    {repeatRounds > 1 && (
                                      <>
                                        <span>•</span>
                                        <span className="text-amber-200">
                                          {instProgress ? `🧩 ${instCfg!.sets.length}세트 총 ${repeatRounds}바퀴` : `🔁 총 ${repeatRounds}회차 코스`}
                                        </span>
                                      </>
                                    )}
                                    {Boolean(tConfig?.enable_shuffle || tConfig?.enable_mixing) && (
                                      <>
                                        <span>•</span>
                                        <span className="text-amber-300">🔀 문항 믹싱</span>
                                      </>
                                    )}
                                  </p>
                                );
                              })()}

                              {/* 🌟 [오라버니 기획] 할부 세트 로드맵 OR 일반 회차별 스텝 인디케이터 바 */}
                              {instProgress ? (
                                <div className="mt-3 pt-3 border-t border-white/10 space-y-2">
                                  <div className="flex items-center justify-between text-[11px] font-black text-slate-300">
                                    <span>🗺️ 나의 보물회수 할부 로드맵</span>
                                    <span className="text-amber-300">{completedRounds} / {repeatRounds} 바퀴 완료</span>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                    {instProgress.sets.map((sp) => {
                                      const isCurr = !isAllCompleted && sp.setIndex === instProgress.activeSetIndex;
                                      const recallCnt = instCfg!.sets[sp.setIndex]?.recall_schedule?.[0]?.length || 0;
                                      const canClickStart = sp.isUnlocked && !sp.isCompleted;
                                      return (
                                        <button
                                          key={sp.setIndex}
                                          type="button"
                                          disabled={!canClickStart}
                                          onClick={() => {
                                            if (!canClickStart) return;
                                            const gRound = getInstallmentGlobalRound(instCfg!.sets, sp.setIndex, sp.nextRound);
                                            handleStartExam(exam.id, undefined, gRound, true, sp.setIndex, sp.nextRound);
                                          }}
                                          className={`p-2 rounded-xl border text-left transition-all flex flex-col gap-0.5 ${
                                            sp.isCompleted
                                              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                              : isCurr
                                              ? 'bg-amber-500/20 border-amber-400 text-amber-200 ring-1 ring-amber-400/40 cursor-pointer hover:bg-amber-500/30'
                                              : sp.isUnlocked
                                              ? 'bg-white/5 border-white/15 text-slate-200 cursor-pointer hover:bg-white/10'
                                              : 'bg-white/5 border-white/5 text-slate-500 opacity-60 cursor-not-allowed'
                                          }`}
                                          title={
                                            sp.isCompleted
                                              ? `세트 ${sp.setIndex + 1} 완주`
                                              : sp.isUnlocked
                                              ? `클릭하여 세트 ${sp.setIndex + 1} · ${sp.nextRound}바퀴 시작`
                                              : `이전 세트(${sp.setIndex}세트) 완료 후 해금됩니다`
                                          }
                                        >
                                          <div className="flex items-center justify-between text-[10.5px] font-black">
                                            <span>
                                              {sp.isCompleted ? '✓ ' : isCurr ? '🔥 ' : sp.isUnlocked ? '▶ ' : '🔒 '}
                                              세트 {sp.setIndex + 1}
                                            </span>
                                            <span className="text-[9.5px] opacity-80">
                                              {sp.completedCount}/{sp.totalRounds}
                                            </span>
                                          </div>
                                          <div className="text-[9.5px] font-bold opacity-80">
                                            {sp.coreCount}문항{recallCnt > 0 ? ` + 리콜${recallCnt}` : ''}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ) : repeatRounds > 1 && (
                                <div className="flex items-center gap-1.5 mt-3 pt-3 border-t border-white/5 overflow-x-auto pb-1">
                                  {Array.from({ length: repeatRounds }).map((_, rIdx) => {
                                    const r = rIdx + 1;
                                    const isDone = r <= completedRounds;
                                    const isCurrent = !isAllCompleted && r === currentActiveRound;
                                    return (
                                      <div
                                        key={r}
                                        className={`px-2.5 py-1 rounded-xl text-[10px] font-black flex items-center gap-1 shrink-0 ${
                                          isDone
                                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                            : isCurrent
                                            ? hasTempProgress
                                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 animate-pulse'
                                              : 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                                            : 'bg-white/5 text-slate-500 border border-white/5'
                                        }`}
                                      >
                                        {isDone ? (
                                          <span>✓ {r}회차</span>
                                        ) : isCurrent ? (
                                          hasTempProgress ? <span>⏳ {r}회차</span> : <span>🎯 {r}회차</span>
                                        ) : (
                                          <span>🔒 {r}회차</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* 🌟 [오라버니 기획 & 타당성 검토 완료] 비율 기반 연속 스택 프로그레스 바 */}
                        {hasTempProgress && (
                          <div className="bg-[#090f20]/90 border border-cyan-500/20 rounded-2xl p-4 space-y-3 mt-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-black text-amber-300">
                                <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center">
                                  <Clock size={13} />
                                </div>
                                <span>
                                  남은 시간: <span className="font-mono text-sm tracking-wider text-amber-200">
                                    {exam.duration_min <= 0 ? '자율 학습 (무제한)' : formatRemainingTime(tempProg.time_left ?? (exam.duration_min * 60))}
                                  </span>
                                </span>
                              </div>
                              <div className="text-[11px] font-black text-cyan-400 font-mono">
                                진행률 {totalProgressPercent}% ({answeredCount}/{totalQuestions})
                              </div>
                            </div>

                            <div className="w-full bg-slate-800/90 h-3 rounded-full overflow-hidden flex shadow-inner border border-white/5 relative">
                              {answeredPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full transition-all duration-300"
                                  style={{ width: `${answeredPercent}%` }}
                                  title={`푼 문제: ${answeredCount}문항`}
                                />
                              )}
                              {unknownPercent > 0 && (
                                <div
                                  className="bg-gradient-to-r from-amber-400 to-yellow-400 h-full transition-all duration-300"
                                  style={{ width: `${unknownPercent}%` }}
                                  title={`모름: ${unknownCount}문항`}
                                />
                              )}
                              <div
                                className="bg-slate-700/60 h-full flex-1 transition-all duration-300"
                                title={`안 푼 문제: ${unansweredCount}문항`}
                              />
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px] font-bold">
                              <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
                                <span className="truncate">푼 문제 <b className="font-mono text-emerald-200">{answeredCount}</b></span>
                              </div>
                              <div className="bg-amber-500/10 border border-amber-500/20 text-amber-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"></span>
                                <span className="truncate">모름 <b className="font-mono text-amber-200">{unknownCount}</b></span>
                              </div>
                              <div className="bg-slate-800 border border-slate-700 text-slate-300 py-1.5 rounded-xl flex items-center justify-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0"></span>
                                <span className="truncate">안 푼 문제 <b className="font-mono text-rose-300">{unansweredCount}</b></span>
                              </div>
                            </div>
                          </div>
                        )}

                        {isSubmitted && exam.submission && (
                          <div className="bg-amber-500/10 rounded-2xl p-3 flex items-center justify-between border border-amber-400/20 text-xs">
                            <span className="text-amber-200 font-bold">🏆 보물 회수율</span>
                            <span className="text-amber-300 font-black text-sm">
                              {exam.submission.correct_count} / {exam.submission.total_questions} 회수 ({exam.submission.score}점)
                            </span>
                          </div>
                        )}
                      </div>

                      {/* 🌟 [오라버니 기획] 스마트 듀얼 액션 버튼 (속도추이 리포트 & 이어풀기/다음회차 직행) */}
                      <div className="pt-6 mt-4 border-t border-white/10">
                        {(() => {
                          const parsed = parseExamRoundAndBaseTitle(exam.title);
                          const roundNum = exam.wrong_round || parsed.currentRound || 1;
                          const tConfig = exam.treasure_config;
                          const instCfg = tConfig?.installment;
                          const isInstallment = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
                          const instProgress = isInstallment && instCfg
                            ? computeInstallmentProgress(instCfg, (exam.submission as any)?.round_history || [])
                            : null;

                          const repeatRounds = instProgress
                            ? instProgress.totalCourseRounds
                            : (tConfig?.total_rounds || tConfig?.repeat_rounds || 5);
                          const subCompleted = Number((exam.submission as any)?.completed_rounds) || 0;
                          const subCurrent = Number((exam.submission as any)?.current_round) || 0;
                          const historyLen = Array.isArray((exam.submission as any)?.round_history)
                            ? (exam.submission as any).round_history.length
                            : 0;
                          const examRound = Number(exam.wrong_round) || Number(parsed.currentRound) || 0;

                          let completedRounds = instProgress
                            ? instProgress.completedCourseRounds
                            : Math.max(subCompleted, historyLen);
                          if (!instProgress && completedRounds === 0 && isSubmitted) {
                            completedRounds = Math.max(subCurrent, examRound, 1);
                          }
                          const isAllCompleted = instProgress
                            ? instProgress.isAllCompleted
                            : (isSubmitted && completedRounds >= repeatRounds);
                          const hasNextRound = !isAllCompleted && completedRounds < repeatRounds;
                          const nextRound = completedRounds + 1;
                          const currentActiveRound = hasTempProgress
                            ? (tempProg?.round || roundNum)
                            : nextRound;
                          const currentQNum = (tempProg?.current_question_idx ?? 0) + 1;

                          // 1) 전 코스 완주 완료 상태
                          if (isAllCompleted) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleStartExam(exam.id, undefined, completedRounds, false)}
                                className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer bg-gradient-to-r from-amber-400/20 via-yellow-500/20 to-amber-500/20 hover:from-amber-400/30 hover:to-amber-500/30 text-amber-200 border border-amber-400/40 shadow-lg shadow-amber-500/10 active:scale-[0.99]"
                              >
                                <Sparkles size={16} className="fill-amber-300 text-amber-300" />
                                <span>
                                  {instProgress
                                    ? `🏆 ${instCfg!.sets.length}세트 (${repeatRounds}바퀴) 정복 리포트 보기`
                                    : `🏆 ${repeatRounds}회차 전 코스 정복 리포트 보기`}
                                </span>
                              </button>
                            );
                          }

                          // 2) 1개 이상 완료 + 이어풀기 또는 다음 바퀴 대기
                          if (completedRounds > 0 && (hasTempProgress || hasNextRound)) {
                            const nextSetIdx = instProgress ? instProgress.activeSetIndex : undefined;
                            const nextSetRound = instProgress ? instProgress.activeSetRound : undefined;
                            const nextGlobalRound = instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
                              ? getInstallmentGlobalRound(instCfg!.sets, nextSetIdx, nextSetRound)
                              : nextRound;

                            return (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => handleStartExam(exam.id, undefined, completedRounds, false)}
                                  className="w-full py-3.5 px-4 rounded-2xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer bg-white/10 hover:bg-white/20 text-violet-200 border border-violet-500/30 shadow-xs"
                                >
                                  <BarChart2 size={15} className="text-violet-400" />
                                  <span>{instProgress ? '최근 바퀴 리포트' : `${completedRounds}회차 속도추이 리포트`}</span>
                                </button>

                                {hasTempProgress ? (
                                  <button
                                    type="button"
                                    onClick={() => handleStartExam(exam.id)}
                                    className="w-full py-3.5 px-4 rounded-2xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white shadow-lg shadow-cyan-500/25 active:scale-[0.99] cursor-pointer"
                                  >
                                    <Play size={15} />
                                    <span>
                                      {instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
                                        ? `세트${nextSetIdx + 1}·${nextSetRound}바퀴 ${currentQNum}번 이어풀기`
                                        : `${currentActiveRound}회차 ${currentQNum}번 이어풀기`}
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleStartExam(exam.id, undefined, nextGlobalRound, true, nextSetIdx, nextSetRound)}
                                    className="w-full py-3.5 px-4 rounded-2xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 font-black shadow-lg shadow-amber-500/30 scale-[1.01] active:scale-[0.99] cursor-pointer"
                                  >
                                    <Sparkles size={15} className="fill-slate-950" />
                                    <span>
                                      {instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
                                        ? `세트 ${nextSetIdx + 1} · ${nextSetRound}바퀴 시작`
                                        : `제 ${nextRound}회차 시작`}
                                    </span>
                                    <ArrowRight size={15} />
                                  </button>
                                )}
                              </div>
                            );
                          }

                          // 3) 아직 1회차 미응시 상태인데 임시저장(풀다 나옴)인 경우
                          if (hasTempProgress) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleStartExam(exam.id)}
                                className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white shadow-lg shadow-cyan-500/25 active:scale-[0.99] cursor-pointer"
                              >
                                <Play size={16} />
                                <span>이어서 응시하기 ({currentQNum}번 문항부터)</span>
                              </button>
                            );
                          }

                          // 4) 최초 1회차 / 세트 1 도전 대기 상태
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                handleStartExam(
                                  exam.id,
                                  undefined,
                                  1,
                                  false,
                                  instProgress ? 0 : undefined,
                                  instProgress ? 1 : undefined
                                )
                              }
                              className="w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 font-extrabold shadow-lg shadow-amber-500/30 scale-[1.01]"
                            >
                              <Sparkles size={16} className="fill-slate-950" />
                              <span>
                                {instProgress
                                  ? `💎 세트 1 · 제 1바퀴 도전하기 (${instCfg!.sets[0]?.question_ids.length}문항)`
                                  : `💎 제 1회차 보물 회수 도전하기`}
                              </span>
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          2. 시험 응시 화면 (VIEW: 'taking')
      ───────────────────────────────────────────────────────────── */}
      {viewMode === 'taking' && currentExam && (
        <div className="space-y-4 animate-in slide-in-from-bottom-5 duration-500 pb-10 flex flex-col min-h-screen">
          
          {/* 🌟 [오라버니 기획] 초슬림 시험 고정 헤더 바 (높이 압축 & 시험명/남은시간 상단 고정) */}
          <div className="bg-[#0c1222]/90 p-3 md:p-4 rounded-2xl md:rounded-[28px] border border-white/10 backdrop-blur-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xl shrink-0">
            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              {/* 🌟 [오라버니 기획] 좌측 상단 [←] 뒤로가기 클릭 시 실시간 클라우드 DB 안전 저장 후 목록 이동 */}
              <button
                onClick={handleSafeExitExam}
                className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/15 flex items-center justify-center text-slate-400 hover:text-white transition-colors shrink-0 cursor-pointer"
                title="목록으로 나가기 (풀이 상황 DB 자동 영구 저장)"
              >
                <ArrowLeft size={18} />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {currentBundle && (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 font-bold text-[10px] border border-indigo-500/30">
                      {currentBundle.title} • {currentRound}회차
                    </span>
                  )}
                  {Boolean((currentExam as any).is_treasure_hunt || (currentExam as any).treasure_config?.enabled) && (
                    <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500/30 to-yellow-500/30 text-amber-200 font-black text-[10px] border border-amber-400/50 flex items-center gap-1 shadow-sm">
                      <Sparkles size={11} className="fill-amber-300 text-amber-300 animate-spin" style={{ animationDuration: '4s' }} />
                      {currentSetIndex !== null && currentSetRound !== null
                        ? `💎 세트 ${currentSetIndex + 1} · ${currentSetRound}바퀴`
                        : `💎 보물회수 ${currentRound}회차`}
                    </span>
                  )}
                  <h3 className="text-sm md:text-base font-black text-white truncate max-w-[280px] md:max-w-[400px]">
                    {currentExam.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-[11px] font-bold text-violet-400">
                    문항 {currentQuestionIndex + 1} / {currentExam.questions.length}
                  </span>
                  {isLockdownActive ? (
                    <span className="px-2 py-0.2 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                      <Lock size={9} /> 이탈 방지 가동 중
                    </span>
                  ) : (
                    <span className="px-2 py-0.2 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                      <Unlock size={9} /> 자율 응시 모드
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 🔥 상단 실시간 제한시간 자동 카운트다운 타이머 또는 무제한 표시 */}
            {currentExam.duration_min <= 0 ? (
              <div className="px-4 py-1.5 rounded-xl flex items-center gap-2 border font-mono font-black text-xs md:text-sm shadow-md bg-emerald-500/20 text-emerald-300 border-emerald-500/40">
                <Clock size={16} className="text-emerald-400" />
                <span className="tracking-wide font-sans font-black">자율 학습 (무제한)</span>
              </div>
            ) : (
              <div className={`px-4 py-1.5 rounded-xl flex items-center gap-2 border font-mono font-black text-xs md:text-sm shadow-md transition-all ${
                timeLeft < 300 
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/50 animate-pulse' 
                  : Boolean((currentExam as any).is_treasure_hunt || (currentExam as any).treasure_config?.enabled)
                  ? 'bg-gradient-to-r from-amber-500/20 to-yellow-500/20 text-amber-200 border-amber-400/40'
                  : 'bg-slate-900 text-white border-white/15'
              }`}>
                <Clock size={16} className={
                  timeLeft < 300 
                    ? 'text-rose-400' 
                    : Boolean((currentExam as any).is_treasure_hunt || (currentExam as any).treasure_config?.enabled)
                    ? 'text-amber-300'
                    : 'text-violet-400'
                } />
                <span className="text-[10px] uppercase font-sans opacity-75 hidden sm:inline">
                  {Boolean((currentExam as any).is_treasure_hunt || (currentExam as any).treasure_config?.enabled) ? '💎 보물회수 남은 시간' : '남은 시간'}
                </span>
                <span className="tracking-widest font-black text-amber-300">{formatRemainingTime(timeLeft)}</span>
              </div>
            )}

            {/* 우측 액션 버튼군 */}
            <div className="flex items-center gap-2 shrink-0">
              {/* 🌟 [오라버니 기획] 2번 스샷 문항표 & 필터 우측 슬라이드 드로어 토글 버튼 */}
              <button
                type="button"
                onClick={() => setIsRightDrawerOpen((prev) => !prev)}
                className="px-3 py-2 bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-300 hover:text-white border border-indigo-500/40 font-black text-xs rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer active:scale-95"
                title="문항표 및 필터 열기 (단축키: M)"
              >
                <Layers size={14} />
                <span>문항표</span>
                <span className="px-1.5 py-0.2 rounded bg-indigo-500/40 text-[10px] font-mono">
                  {currentQuestionIndex + 1}/{currentExam.questions.length}
                </span>
              </button>

              {/* 답안 제출 버튼 */}
              <button
                onClick={() => setShowSubmitConfirm(true)}
                className="px-4 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-black text-xs rounded-xl transition-all shadow-md shadow-violet-600/30 flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Send size={13} />
                <span>답안 제출</span>
              </button>

              {/* 🌟 [오라버니 기획] 1번 스샷 상단 글로벌 메뉴 토글 햄버거 버튼 */}
              {onToggleTopMenu && (
                <button
                  type="button"
                  onClick={onToggleTopMenu}
                  className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white flex items-center justify-center transition-all cursor-pointer ml-1"
                  title="상단 메뉴 열기"
                >
                  <span className="text-base font-bold">☰</span>
                </button>
              )}
            </div>
          </div>

          {/* 🌟 [오라버니 기획] 2번 스샷 문항표 & 필터 우측 슬라이드 드로어 (Right Slide-out Drawer) */}
          {/* 드로어 배경 딤 오버레이 */}
          <div
            className={`fixed inset-0 z-40 transition-opacity duration-300 ${
              isRightDrawerOpen ? 'bg-black/60 backdrop-blur-xs pointer-events-auto' : 'bg-transparent pointer-events-none opacity-0'
            }`}
            onClick={() => setIsRightDrawerOpen(false)}
          />

          <aside
            className={`fixed top-0 right-0 h-full w-[380px] max-w-[90vw] bg-[#0c1222]/98 backdrop-blur-2xl border-l border-white/10 z-50 shadow-2xl flex flex-col justify-between transition-transform duration-300 ease-out ${
              isRightDrawerOpen ? 'translate-x-0' : 'translate-x-full'
            }`}
          >
            {/* 드로어 상단 헤더 */}
            <div className="p-4 md:p-5 border-b border-white/10 shrink-0">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-violet-600/20 text-violet-300 flex items-center justify-center font-black">
                    <Layers size={16} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white">문항 현황 및 필터</h3>
                    <p className="text-[10px] text-slate-400">문항 번호를 클릭하면 즉시 이동합니다</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsRightDrawerOpen(false)}
                  className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  title="닫기"
                >
                  <X size={16} />
                </button>
              </div>

              {/* 필터 칩 4종 */}
              <div className="grid grid-cols-2 gap-1.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setNavFilter('all')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    navFilter === 'all'
                      ? 'bg-white/20 text-white shadow-md border border-white/40'
                      : 'text-slate-300 bg-white/5 hover:bg-white/10'
                  }`}
                >
                  전체 ({navStats.total})
                </button>
                <button
                  type="button"
                  onClick={() => setNavFilter('unanswered')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    navFilter === 'unanswered'
                      ? 'bg-rose-500 text-white shadow-md'
                      : 'text-rose-300 bg-rose-500/15 border border-rose-500/30'
                  }`}
                >
                  <span>🔴 안 푼</span>
                  <span className="font-mono font-black">({navStats.unanswered})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNavFilter('unknown')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    navFilter === 'unknown'
                      ? 'bg-amber-400 text-slate-950 shadow-md'
                      : 'text-amber-300 bg-amber-500/15 border border-amber-500/30'
                  }`}
                >
                  <span>🟡 모름</span>
                  <span className="font-mono font-black">({navStats.unknown})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNavFilter('answered')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    navFilter === 'answered'
                      ? 'bg-emerald-500 text-white shadow-md'
                      : 'text-emerald-300 bg-emerald-500/15 border border-emerald-500/30'
                  }`}
                >
                  <span>🟢 완료</span>
                  <span className="font-mono font-black">({navStats.answered})</span>
                </button>
              </div>

              {/* 그룹 선택 탭 */}
              {navStats.groups.length > 1 && (
                <div className="flex items-center gap-1.5 mt-2.5 pt-2.5 border-t border-white/5 text-[11px] font-bold">
                  <span className="text-slate-400 text-[10px]">그룹:</span>
                  {navStats.groups.map((grp, gIdx) => (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() => setNavGroupIndex(gIdx)}
                      className={`px-2 py-0.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                        navGroupIndex === gIdx
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white/5 text-slate-400 hover:text-white'
                      }`}
                    >
                      {grp.name || `${grp.startIdx + 1}~${grp.endIdx + 1}번`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 드로어 본문: 문항 번호 타일 그리드 */}
            <div className="flex-1 overflow-y-auto p-4 custom-scroll">
              {(() => {
                const currentGroup = navStats.groups[navGroupIndex] || navStats.groups[0];
                const isQuestionVisible = (q: ExamQuestion) => {
                  const isUnk = userAnswers[q.id] === '모름';
                  const isAns = isQuestionAnswered(q) && !isUnk;
                  if (navFilter === 'all') return true;
                  if (navFilter === 'unanswered') return !isAns && !isUnk;
                  if (navFilter === 'unknown') return isUnk;
                  if (navFilter === 'answered') return isAns;
                  return true;
                };

                const visibleQuestions = currentGroup.questions.filter(isQuestionVisible);

                if (visibleQuestions.length === 0) {
                  return (
                    <div className="text-center py-10 text-slate-400 text-xs font-bold">
                      해당 조건의 문항이 없습니다.
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-4 gap-2">
                    {visibleQuestions.map((q) => {
                      const originalIdx = currentExam.questions.findIndex((item) => item.id === q.id);
                      const isCurrent = currentQuestionIndex === originalIdx;
                      const isUnk = userAnswers[q.id] === '모름';
                      const isAns = isQuestionAnswered(q) && !isUnk;

                      let btnCls = 'h-12 rounded-xl font-black text-xs transition-all flex flex-col items-center justify-center relative cursor-pointer border ';
                      if (isCurrent) {
                        btnCls += 'bg-cyan-500 text-slate-950 border-white ring-2 ring-cyan-300 font-black shadow-lg scale-102';
                      } else if (isAns) {
                        btnCls += 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/30';
                      } else if (isUnk) {
                        btnCls += 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30';
                      } else {
                        btnCls += 'bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20';
                      }

                      const userVal = userAnswers[q.id];
                      const markText = isAns && userVal && userVal !== '__DIRECT_PAPER__' && userVal !== '__PHOTO_SUBMISSION__'
                        ? `✓ ${userVal}`
                        : isAns
                        ? '✓ 완료'
                        : isUnk
                        ? '? 모름'
                        : '미작성';

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            handleNavigateQuestion(originalIdx);
                            setIsRightDrawerOpen(false);
                          }}
                          className={btnCls}
                        >
                          <span>{originalIdx + 1}번</span>
                          <span className="text-[9px] opacity-80 mt-0.5">{markText}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* 드로어 하단: 일괄 마킹 (OMR) & 닫기 버튼 */}
            <div className="p-4 border-t border-white/10 bg-slate-900/60 shrink-0 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setShowBatchAnswerModal(true);
                  setIsRightDrawerOpen(false);
                }}
                className="w-full py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 font-black text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg"
              >
                <FileText size={14} />
                <span>일괄 마킹 (OMR) 창 열기</span>
              </button>
              <button
                type="button"
                onClick={() => setIsRightDrawerOpen(false)}
                className="w-full py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 text-xs font-bold transition-all text-center cursor-pointer"
              >
                문항표 닫기 (Esc)
              </button>
            </div>
          </aside>

          {/* 메인 문제 영역 */}
          {(() => {
            const question = currentExam.questions[currentQuestionIndex];
            if (!question) return null;
            const currentAnswer = userAnswers[question.id] || '';
            const spentSec = questionSpentTimes[question.id] || 0;
            const qType = (question as any).question_type || (question.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(question.answer) ? 'MULTIPLE' : 'SHORT'));
            const injectedChoices: string[] = Array.isArray((question as any).choices) ? (question as any).choices : [];
            const hasInjectedChoices = qType === 'MULTIPLE' && injectedChoices.length === 5;
            const hasLongChoices = hasInjectedChoices && injectedChoices.some((c) => c.trim().length >= 20 || c.includes('\n'));
            const hasVeryLongChoices = hasInjectedChoices && injectedChoices.some((c) => c.trim().length >= 38 || c.includes('\n'));
            const useWiderRightPanel = hasInjectedChoices && !hasLongChoices;
            const subLabels = getQuestionSubLabels(question);
            const hasSubQuestions = subLabels.length >= 2;
            const isDirectPaperChecked = currentAnswer === '__DIRECT_PAPER__';
            const isPhotoSubmission = currentAnswer === '__PHOTO_SUBMISSION__';
            const descriptiveMode = descriptiveSubmitModes[question.id] || (isDirectPaperChecked ? 'PAPER' : (isPhotoSubmission ? 'PHOTO' : 'TEXT'));
            const studentOverride = (currentExam as any).student_overrides?.[studentId];
            const isProofRequired = studentOverride?.require_proof_image !== undefined
              ? Boolean(studentOverride.require_proof_image)
              : Boolean(currentExam.require_proof_image);

            return (
              <div className="w-full max-w-6xl mx-auto flex-1 flex flex-col justify-center py-2">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                
                {/* 좌측/중앙: 문제 이미지 뷰어 (긴 선지가 있는 문항은 문제 바로 아래에 넓은 보기 카드 배치) */}
                <div className={`${useWiderRightPanel ? 'lg:col-span-7' : 'lg:col-span-8'} bg-white/5 border border-white/10 rounded-[40px] p-6 md:p-8 backdrop-blur-3xl shadow-3xl min-h-[500px] flex flex-col justify-between relative overflow-hidden`}>
                  <div className="flex items-center justify-between text-xs font-black text-slate-500 uppercase tracking-widest pb-4">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>QUESTION {currentQuestionIndex + 1}</span>
                      {currentRecallOriginMap[question.id] !== undefined &&
                        (currentExam as any).treasure_config?.installment?.show_recall_badge !== false && (
                          <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 font-black text-[10.5px] normal-case flex items-center gap-1 shadow-xs">
                            💎 {currentRecallOriginMap[question.id] + 1}묶음 기억소환
                          </span>
                        )}
                      {question.folder_name && (
                        <span className="px-2 py-0.5 rounded-lg bg-violet-500/20 text-violet-300 font-bold text-[11px] normal-case">
                          [{question.folder_name}] {question.question_number ? `${question.question_number}번` : ''}
                        </span>
                      )}
                      {(() => {
                        const srcName = extractSourceFileName(question);
                        if (!srcName) return null;
                        return (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-400/30 font-extrabold text-[11px] normal-case">
                            {srcName}
                          </span>
                        );
                      })()}
                    </div>

                    {/* 문제별 소요시간 실시간 표시 */}
                    <div className="flex items-center gap-1.5 text-slate-400 font-mono text-[11px] bg-white/5 px-2.5 py-1 rounded-lg border border-white/5">
                      <Clock size={13} className="text-violet-400" />
                      <span>소요시간: <strong className="text-white font-bold">{spentSec}초</strong></span>
                    </div>
                  </div>

                  {question.image_url ? (
                    <div className="w-full flex-1 flex justify-center items-center py-2 min-h-[400px]">
                      <ZoomableImageViewer
                        src={question.image_url}
                        alt={`문제 ${currentQuestionIndex + 1}번`}
                        resetKey={question.id || currentQuestionIndex}
                      />
                    </div>
                  ) : question.question_html ? (
                    <div className="w-full flex-1 flex justify-center items-center py-4">
                      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl p-4 overflow-hidden">
                        <DriveHtmlIframe
                          srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8">
<script>window.MathJax={tex:{inlineMath:[['$','$'],['\\\\(','\\\\)']],displayMath:[['$$','$$'],['\\\\[','\\\\]']]},options:{processHtmlClass:'tex2jax_process'}};</script>
<script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js" async></script>
<style>body{font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.8;padding:12px;color:#1e293b;background:#ffffff;margin:0;}</style>
</head><body><div class="tex2jax_process">${question.question_html}</div></body></html>`}
                          className="w-full min-h-[350px] border-0"
                          title="쌍둥이 문제 지문"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="text-center space-y-2 py-20 text-slate-500 my-auto">
                      <AlertCircle size={40} className="mx-auto text-amber-500 opacity-60" />
                      <p className="text-sm font-bold">문제 이미지를 준비 중입니다.</p>
                      <p className="text-xs text-slate-600 font-medium">{question.name}</p>
                    </div>
                  )}

                  {/* 🌟 긴 문장형/수식 보기가 주입된 문항: 문제 바로 아래 넓은 영역에 5지 선지 표시 (글자 잘림 없음) */}
                  {hasLongChoices && (
                    <div className="w-full mt-4 pt-4 border-t border-white/10 space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] font-black text-indigo-300">
                        <span className="flex items-center gap-1.5">
                          <Sparkles size={13} className="text-violet-400" />
                          <span>객관식 보기 선택 (터치하여 바로 마킹)</span>
                        </span>
                        <span className="text-[10px] text-slate-400 font-bold">우측 패널과 실시간 연동</span>
                      </div>
                      <div className={`grid gap-2.5 ${hasVeryLongChoices ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                        {injectedChoices.map((choiceText, cIdx) => {
                          const num = String(cIdx + 1);
                          const sym = CIRCLED_NUMBERS[cIdx];
                          const isSelected = currentAnswer === num || currentAnswer === sym;
                          return (
                            <button
                              key={num}
                              type="button"
                              onClick={() => handleAnswerSelect(question.id, num)}
                              className={`w-full text-left px-4 py-3 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 ${
                                isSelected
                                  ? 'bg-violet-600 text-white border-violet-400 shadow-lg shadow-violet-600/40 ring-2 ring-violet-400/70'
                                  : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 border-white/10'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-lg font-black text-sm flex items-center justify-center shrink-0 mt-0.5 ${
                                  isSelected ? 'bg-white text-violet-700' : 'bg-white/10 text-violet-300'
                                }`}
                              >
                                {sym}
                              </span>
                              <ChoiceTextRenderer
                                text={choiceText}
                                className={`text-sm font-bold flex-1 min-w-0 ${isSelected ? 'text-white' : 'text-slate-100'}`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 이전 / 다음 문제 이동 버튼 */}
                  <div className="w-full flex items-center justify-between pt-4 mt-auto border-t border-white/10">
                    <button
                      onClick={() => handleNavigateQuestion(Math.max(0, currentQuestionIndex - 1))}
                      disabled={currentQuestionIndex === 0}
                      className="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-30 text-white font-black text-xs transition-colors flex items-center gap-1.5"
                    >
                      <ArrowLeft size={16} />
                      이전 문제
                    </button>

                    <button
                      onClick={() => handleNavigateQuestion(Math.min(currentExam.questions.length - 1, currentQuestionIndex + 1))}
                      disabled={currentQuestionIndex === currentExam.questions.length - 1}
                      className="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-30 text-white font-black text-xs transition-colors flex items-center gap-1.5"
                    >
                      다음 문제
                      <ArrowRight size={16} />
                    </button>
                  </div>
                </div>

                {/* 우측: 답안 입력 패널 (객관식 / 단답형 / 서술형 3-Way / 소문항 동적 조절) */}
                <div className={`${useWiderRightPanel ? 'lg:col-span-5' : 'lg:col-span-4'} bg-white/5 border border-white/10 rounded-[40px] p-6 md:p-8 backdrop-blur-3xl shadow-3xl flex flex-col justify-between space-y-6`}>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <h4 className="text-base font-black text-white flex items-center gap-2">
                        <FileCheck size={18} className="text-violet-400" />
                        답안 마킹
                      </h4>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        qType === 'MULTIPLE'
                          ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                          : qType === 'SHORT'
                          ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                          : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      }`}>
                        {qType === 'MULTIPLE'
                          ? (hasInjectedChoices ? '객관식 (보기 제공)' : '객관식 문항')
                          : qType === 'SHORT'
                          ? (hasSubQuestions ? `단답형 (소문항 ${subLabels.length}개)` : '단답형 문항')
                          : '서술형 문항'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 font-medium">
                      {qType === 'MULTIPLE'
                        ? (hasInjectedChoices ? '제공된 보기 중 정답을 선택하세요.' : '문제 풀이 후 정답 번호를 선택하세요.')
                        : qType === 'SHORT'
                        ? '문제 풀이 후 정답을 입력칸에 직접 적으세요.'
                        : '종이 제출, 사진 제출, 또는 직접 입력 중 선택하세요.'}
                    </p>

                    {/* CASE 1: 객관식 문항 */}
                    {qType === 'MULTIPLE' && (
                      <div className="mt-6 space-y-3">
                        <label className="block text-[11px] font-black text-slate-500 uppercase tracking-widest">
                          {hasInjectedChoices ? '객관식 보기 선택' : '객관식 정답 선택'}
                        </label>

                        {/* 1-A: 짧은 보기(20자 미만)가 주입된 경우 -> 넓어진 우측 패널에 5개 세로 보기 카드 */}
                        {hasInjectedChoices && !hasLongChoices ? (
                          <div className="space-y-2">
                            {injectedChoices.map((choiceText, i) => {
                              const num = String(i + 1);
                              const sym = CIRCLED_NUMBERS[i];
                              const isSelected = currentAnswer === num || currentAnswer === sym;
                              return (
                                <button
                                  key={num}
                                  type="button"
                                  onClick={() => handleAnswerSelect(question.id, num)}
                                  className={`w-full text-left px-3.5 py-3 rounded-2xl font-bold text-sm transition-all cursor-pointer flex items-center gap-3 border ${
                                    isSelected
                                      ? 'bg-violet-600 text-white border-violet-400 shadow-lg shadow-violet-600/40 ring-2 ring-violet-400/70'
                                      : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
                                  }`}
                                >
                                  <span
                                    className={`w-7 h-7 rounded-lg font-black text-sm flex items-center justify-center shrink-0 ${
                                      isSelected ? 'bg-white text-violet-700' : 'bg-white/10 text-violet-300'
                                    }`}
                                  >
                                    {sym}
                                  </span>
                                  <ChoiceTextRenderer
                                    text={choiceText}
                                    className={`flex-1 min-w-0 text-sm font-bold ${isSelected ? 'text-white' : 'text-slate-100'}`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          /* 1-B: 일반 객관식 OR 긴 보기(좌측 문제 하단에 표시됨) -> 5열 번호 마킹 버튼 */
                          <>
                            <div className="grid grid-cols-5 gap-2">
                              {['1', '2', '3', '4', '5'].map((num, i) => {
                                const sym = CIRCLED_NUMBERS[i];
                                const isSelected = currentAnswer === num || currentAnswer === sym;
                                return (
                                  <button
                                    key={num}
                                    type="button"
                                    onClick={() => handleAnswerSelect(question.id, num)}
                                    className={`py-4 rounded-2xl font-black text-base transition-all cursor-pointer ${
                                      isSelected
                                        ? 'bg-violet-600 text-white shadow-xl shadow-violet-600/50 scale-105 ring-2 ring-violet-400'
                                        : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/5'
                                    }`}
                                  >
                                    {sym}
                                  </button>
                                );
                              })}
                            </div>
                            {hasLongChoices && (() => {
                              const selIdx = ['1', '2', '3', '4', '5'].indexOf(
                                currentAnswer === '①' ? '1' : currentAnswer === '②' ? '2' : currentAnswer === '③' ? '3' : currentAnswer === '④' ? '4' : currentAnswer === '⑤' ? '5' : currentAnswer
                              );
                              if (selIdx < 0) return null;
                              return (
                                <div className="p-3 rounded-2xl bg-violet-500/15 border border-violet-400/30 text-xs text-violet-100 space-y-1">
                                  <div className="text-[10px] font-black text-violet-300">
                                    선택된 보기 ({CIRCLED_NUMBERS[selIdx]})
                                  </div>
                                  <ChoiceTextRenderer text={injectedChoices[selIdx]} className="text-xs font-bold block" />
                                </div>
                              );
                            })()}
                          </>
                        )}
                      </div>
                    )}

                    {/* CASE 2: 단답형 문항인 경우 (소문항 분할 또는 단일 단답형) */}
                    {qType === 'SHORT' && (
                      <div className="mt-6 space-y-4">
                        {hasSubQuestions ? (
                          /* 2-A: 소문항 (1), (2) 분할 입력칸 */
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                <span>소문항별 답안 직접 입력</span>
                                <span className="text-[10px] text-violet-400 font-bold">({subLabels.length}문항)</span>
                              </label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleAddSubQuestion(question.id)}
                                  className="px-2 py-0.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 text-[10px] font-black border border-violet-500/30 flex items-center gap-0.5 transition-colors cursor-pointer"
                                  title="소문항 칸을 1개 더 추가합니다"
                                >
                                  <Plus size={11} /> 칸 추가
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSubQuestion(question.id)}
                                  className="px-2 py-0.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[10px] font-bold border border-rose-500/20 flex items-center gap-0.5 transition-colors cursor-pointer"
                                  title="마지막 소문항 칸을 삭제합니다"
                                >
                                  <Minus size={11} /> 삭제
                                </button>
                              </div>
                            </div>

                            {/* 💡 친절한 소문항 안내 툴팁 배너 */}
                            <div className="p-2.5 rounded-xl bg-violet-950/40 border border-violet-500/20 text-[11px] text-violet-300/90 flex items-start gap-2">
                              <Info size={14} className="text-violet-400 shrink-0 mt-0.5" />
                              <span>
                                문항에 (1), (2) 등 여러 문제가 있나요? 칸이 부족하면 <strong>[+ 칸 추가]</strong>를 누르고, 많으면 <strong>[- 삭제]</strong>를 누르세요.
                              </span>
                            </div>

                            <div className="space-y-2">
                              {subLabels.map((lbl: string) => {
                                const subAnsMap = typeof currentAnswer === 'object' && currentAnswer !== null ? currentAnswer : {};
                                const val = subAnsMap[lbl] || '';
                                const targetLabel = activeSubLabel && subLabels.includes(activeSubLabel) ? activeSubLabel : subLabels[0];
                                const isActiveSub = targetLabel === lbl;
                                return (
                                  <div
                                    key={lbl}
                                    className={`flex items-center gap-2 p-2 rounded-2xl border transition-colors ${
                                      isActiveSub
                                        ? 'bg-violet-500/10 border-violet-500/60'
                                        : 'bg-white/5 border-white/10 focus-within:border-violet-500'
                                    }`}
                                  >
                                    <span className="w-10 text-center font-black text-sm text-violet-400 shrink-0">
                                      {lbl}
                                    </span>
                                    <input
                                      ref={(el) => {
                                        subInputRefs.current[lbl] = el;
                                        if (isActiveSub) activeSubInputRef.current = el;
                                      }}
                                      type="text"
                                      value={val}
                                      onFocus={() => {
                                        setActiveSubLabel(lbl);
                                        activeSubInputRef.current = subInputRefs.current[lbl] || null;
                                      }}
                                      onChange={e => handleSubAnswerChange(question.id, lbl, e.target.value)}
                                      placeholder="정답 또는 수식 입력"
                                      className="w-full bg-white/5 border border-white/10 focus:border-violet-500 rounded-xl py-2 px-3 text-white font-black text-base focus:outline-none placeholder:text-slate-600 text-center"
                                    />
                                  </div>
                                );
                              })}
                            </div>

                            {/* 🧮 소문항용 공학/수식 입력 키패드 */}
                            {(() => {
                              const subAnsMap = typeof currentAnswer === 'object' && currentAnswer !== null ? currentAnswer : {};
                              const targetLabel = activeSubLabel && subLabels.includes(activeSubLabel) ? activeSubLabel : subLabels[0];
                              const targetVal = subAnsMap[targetLabel] || '';
                              return (
                                <div className="pt-1 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap">
                                      패드 대상: <strong className="text-violet-300">{targetLabel}</strong>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setShowMathKeypad(prev => !prev)}
                                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                        showMathKeypad
                                          ? 'bg-violet-600/30 text-violet-200 border-violet-500/50'
                                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                                      }`}
                                    >
                                      <Calculator size={12} />
                                      {showMathKeypad ? '패드 접기' : '수식 패드'}
                                    </button>
                                  </div>
                                  {!showMathKeypad && targetVal && (
                                    <MathFormulaPreview value={targetVal} theme="dark" showHeader />
                                  )}
                                  {showMathKeypad && (
                                    <MathKeypad
                                      value={targetVal}
                                      onChange={nextVal => handleSubAnswerChange(question.id, targetLabel, nextVal)}
                                      inputRef={activeSubInputRef}
                                      theme="dark"
                                      compact
                                      grade={studentGrade}
                                    />
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        ) : (
                          /* 2-B: 일반 단일 단답형 입력칸 + 소문항 분할 버튼 */
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <label className="text-[11px] font-black text-slate-400 tracking-wide whitespace-nowrap">
                                단답형 답안
                              </label>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setShowMathKeypad(prev => !prev)}
                                  className={`text-[10px] px-2.5 py-1 rounded-lg font-black flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap ${
                                    showMathKeypad
                                      ? 'bg-indigo-600/30 text-indigo-200 border-indigo-400/50'
                                      : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
                                  }`}
                                  title="수식 입력 패드 토글"
                                >
                                  <Calculator size={11} />
                                  {showMathKeypad ? '패드 접기' : '수식 패드'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAddSubQuestion(question.id)}
                                  className="text-[10px] text-violet-300 hover:text-white bg-violet-600/20 hover:bg-violet-600/40 border border-violet-500/30 px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                  title="문제가 (1), (2)로 나뉘어 있다면 클릭하여 칸을 나눌 수 있습니다"
                                >
                                  <Plus size={11} /> 소문항 분할
                                </button>
                              </div>
                            </div>

                            {(() => {
                              const singleVal =
                                currentAnswer === '모름' || currentAnswer === '__DIRECT_PAPER__' || currentAnswer === '__PHOTO_SUBMISSION__'
                                  ? ''
                                  : typeof currentAnswer === 'string'
                                  ? currentAnswer
                                  : '';
                              return (
                                <>
                                  <input
                                    ref={shortAnswerInputRef}
                                    type="text"
                                    value={singleVal}
                                    onChange={e => handleAnswerSelect(question.id, e.target.value)}
                                    placeholder="정답 입력 (예: 83, (x+2)(x-3), 3/4)"
                                    className="w-full bg-white/5 border border-white/10 focus:border-violet-500 rounded-2xl py-3 px-4 text-center text-lg font-black text-white focus:outline-none transition-all placeholder:text-slate-600"
                                  />
                                  {!showMathKeypad && singleVal && (
                                    <MathFormulaPreview value={singleVal} theme="dark" showHeader />
                                  )}
                                  {showMathKeypad && (
                                    <MathKeypad
                                      value={singleVal}
                                      onChange={nextVal => handleAnswerSelect(question.id, nextVal)}
                                      inputRef={shortAnswerInputRef}
                                      theme="dark"
                                      grade={studentGrade}
                                    />
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    )}

                    {/* CASE 3: 서술형 문항인 경우 -> [종이 직접제출 / 사진 제출 / 텍스트 입력] 3-Way 선택 */}
                    {qType === 'DESCRIPTIVE' && (
                      <div className="mt-6 space-y-4">
                        {/* 3-Way 선택 탭/카드 */}
                        <div className="grid grid-cols-3 gap-1.5 p-1 bg-white/5 rounded-2xl border border-white/10 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setDescriptiveSubmitModes(prev => ({ ...prev, [question.id]: 'PAPER' }));
                              handleAnswerSelect(question.id, '__DIRECT_PAPER__');
                            }}
                            className={`py-2 px-1.5 rounded-xl font-black text-[11px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                              descriptiveMode === 'PAPER'
                                ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            <FileText size={15} />
                            <span>종이 직접제출</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setDescriptiveSubmitModes(prev => ({ ...prev, [question.id]: 'PHOTO' }));
                              handleAnswerSelect(question.id, '__PHOTO_SUBMISSION__');
                            }}
                            className={`py-2 px-1.5 rounded-xl font-black text-[11px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                              descriptiveMode === 'PHOTO'
                                ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            <Camera size={15} />
                            <span>서술형 사진제출</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setDescriptiveSubmitModes(prev => ({ ...prev, [question.id]: 'TEXT' }));
                              if (currentAnswer === '__DIRECT_PAPER__' || currentAnswer === '__PHOTO_SUBMISSION__') {
                                handleAnswerSelect(question.id, '');
                              }
                            }}
                            className={`py-2 px-1.5 rounded-xl font-black text-[11px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                              descriptiveMode === 'TEXT'
                                ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            <FileCheck size={15} />
                            <span>텍스트 직접입력</span>
                          </button>
                        </div>

                        {/* [1] 종이 직접 제출 모드 */}
                        {descriptiveMode === 'PAPER' && (
                          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 space-y-2 animate-in fade-in">
                            <div className="flex items-center gap-2 font-black text-xs">
                              <FileText size={16} />
                              <span>📄 종이 시험지 직접 제출 선택됨</span>
                            </div>
                            <p className="text-[11px] text-slate-300 leading-relaxed font-medium">
                              학원에서 실물 종이 시험지에 풀이를 작성하여 선생님께 직접 제출합니다. 화면 텍스트 입력과 사진 촬영이 자동으로 면제됩니다.
                            </p>
                          </div>
                        )}

                        {/* [2] 서술형 사진 제출 모드 (집에서 푼 종이 촬영) */}
                        {descriptiveMode === 'PHOTO' && (
                          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3 animate-in fade-in">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 font-black text-xs text-amber-300">
                                <Camera size={16} />
                                <span>📸 서술형 풀이 사진 제출 (가정 학습용)</span>
                              </div>
                              {proofImages[question.id] && (
                                <span className="text-[10px] text-emerald-400 font-bold bg-emerald-500/20 px-2 py-0.5 rounded-full border border-emerald-500/30 flex items-center gap-1">
                                  <CheckCircle2 size={11} /> 사진 등록됨
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-300 leading-relaxed font-medium">
                              종이 노트에 작성한 풀이과정을 스마트폰 카메라로 촬영하거나 앨범에서 선택하여 업로드하세요. 선생님 채점 화면에 바로 확대 표시됩니다.
                            </p>

                            {proofImages[question.id] ? (
                              <div className="relative bg-white/5 rounded-2xl p-2.5 border border-emerald-500/40 flex items-center gap-3">
                                <img
                                  src={proofImages[question.id].url}
                                  alt="서술형 풀이 사진"
                                  className="w-14 h-14 object-cover rounded-xl border border-white/10 cursor-pointer hover:scale-105 transition-transform"
                                  onClick={() => setViewingProofUrl(proofImages[question.id].url)}
                                  title="클릭하여 크게 보기"
                                />
                                <div className="flex-1 min-w-0">
                                  <div className="text-xs font-bold text-white truncate">{proofImages[question.id].fileName}</div>
                                  <div className="flex items-center gap-2 mt-1">
                                    {proofImages[question.id].isUploading ? (
                                      <span className="text-[10px] text-amber-400 font-bold flex items-center gap-1">
                                        <Loader2 size={10} className="animate-spin" /> 동기화 중...
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                                        <CheckCircle2 size={10} /> 저장 완료
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setViewingProofUrl(proofImages[question.id].url)}
                                      className="text-[10px] text-amber-400 hover:underline flex items-center gap-1"
                                    >
                                      <Maximize2 size={10} /> 크게 보기
                                    </button>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveProof(question.id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg transition-colors"
                                  title="삭제 후 다시 촬영"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            ) : (
                              <div>
                                <input
                                  type="file"
                                  id={`descriptive-proof-upload-${question.id}`}
                                  accept="image/*"
                                  capture="environment"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) handleUploadProof(question.id, currentQuestionIndex + 1, f);
                                    e.target.value = '';
                                  }}
                                />
                                <label
                                  htmlFor={`descriptive-proof-upload-${question.id}`}
                                  className="w-full py-3.5 px-4 rounded-2xl border border-dashed border-amber-400/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 flex items-center justify-center gap-2 cursor-pointer transition-all"
                                >
                                  {uploadingProofQId === question.id ? (
                                    <>
                                      <Loader2 size={16} className="animate-spin text-amber-400" />
                                      <span className="text-xs font-black">서술형 풀이 사진 저장 중...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Camera size={16} className="text-amber-400" />
                                      <span className="text-xs font-black">서술형 풀이 노트 사진 촬영 / 업로드</span>
                                    </>
                                  )}
                                </label>
                              </div>
                            )}
                          </div>
                        )}

                        {/* [3] 텍스트 직접 입력 모드 */}
                        {descriptiveMode === 'TEXT' && (
                          <div className="space-y-3 animate-in fade-in">
                            {hasSubQuestions ? (
                              /* 소문항별 textarea 입력칸 */
                              <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                  <label className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                    <span>소문항별 서술형 답안 작성</span>
                                    <span className="text-[10px] text-amber-400 font-bold">({subLabels.length}문항)</span>
                                  </label>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleAddSubQuestion(question.id)}
                                      className="px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-black border border-amber-500/30 flex items-center gap-0.5 transition-colors cursor-pointer"
                                      title="소문항 칸을 1개 더 추가합니다"
                                    >
                                      <Plus size={11} /> 칸 추가
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveSubQuestion(question.id)}
                                      className="px-2 py-0.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[10px] font-bold border border-rose-500/20 flex items-center gap-0.5 transition-colors cursor-pointer"
                                      title="마지막 소문항 칸을 삭제합니다"
                                    >
                                      <Minus size={11} /> 삭제
                                    </button>
                                  </div>
                                </div>

                                <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/20 text-[11px] text-amber-300/90 flex items-start gap-2">
                                  <Info size={14} className="text-amber-400 shrink-0 mt-0.5" />
                                  <span>
                                    소문항 (1), (2) 등 칸이 부족하면 <strong>[+ 칸 추가]</strong>, 많으면 <strong>[- 삭제]</strong>를 누르세요.
                                  </span>
                                </div>

                                <div className="space-y-2.5">
                                  {subLabels.map((lbl: string) => {
                                    const subAnsMap = typeof currentAnswer === 'object' && currentAnswer !== null ? currentAnswer : {};
                                    const val = subAnsMap[lbl] || '';
                                    return (
                                      <div key={lbl} className="bg-white/5 p-2.5 rounded-2xl border border-white/10 space-y-1">
                                        <div className="font-black text-xs text-amber-400">{lbl}번 답안</div>
                                        <textarea
                                          rows={2}
                                          value={val}
                                          onChange={e => handleSubAnswerChange(question.id, lbl, e.target.value)}
                                          placeholder={`${lbl} 서술형 풀이 또는 최종 정답 입력`}
                                          className="w-full bg-white/5 border border-white/10 focus:border-amber-400 rounded-xl p-2.5 text-white font-medium text-xs focus:outline-none placeholder:text-slate-600 resize-none"
                                        />
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : (
                              /* 단일 서술형 textarea + 소문항 분할 버튼 */
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <label className="block text-[11px] font-black text-slate-500 uppercase tracking-widest">
                                    서술형 텍스트 직접 입력
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => handleAddSubQuestion(question.id)}
                                    className="text-[10px] text-amber-300 hover:text-white bg-amber-500/20 hover:bg-amber-500/40 border border-amber-500/30 px-2 py-0.5 rounded-lg font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                  >
                                    <Plus size={11} /> (1), (2) 소문항으로 분할
                                  </button>
                                </div>
                                <textarea
                                  rows={3}
                                  value={currentAnswer === '모름' || currentAnswer === '__DIRECT_PAPER__' || currentAnswer === '__PHOTO_SUBMISSION__' ? '' : (typeof currentAnswer === 'string' ? currentAnswer : '')}
                                  onChange={e => handleAnswerSelect(question.id, e.target.value)}
                                  placeholder="서술형 풀이 또는 최종 답안을 적어주세요."
                                  className="w-full bg-white/5 border border-white/10 focus:border-amber-400 rounded-2xl p-3 text-white font-medium text-sm focus:outline-none transition-all placeholder:text-slate-600 resize-none"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 🔥 [모름] 버튼 */}
                    <div className="mt-4">
                      <button
                        type="button"
                        onClick={() => handleAnswerSelect(question.id, '모름')}
                        className={`w-full py-3.5 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                          currentAnswer === '모름'
                            ? 'bg-amber-500 text-slate-950 shadow-xl shadow-amber-500/40 ring-2 ring-amber-300 font-extrabold scale-[1.02]'
                            : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        <HelpCircle size={16} />
                        <span>{currentAnswer === '모름' ? '✓ 모름으로 마킹됨' : '모름 (정답 체크 및 시간 저장)'}</span>
                      </button>
                    </div>
                  </div>

                  {/* 📸 풀이과정 사진 인증샷 업로드 영역 (시험지 설정에서 인증샷이 ON일 때만 노출!) */}
                  {isProofRequired && (
                    <div className="mt-6 pt-5 border-t border-white/10 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-black text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                          <Camera size={14} />
                          풀이 인증샷 <span className="text-rose-400 font-extrabold">*필수</span>
                        </label>
                        {isDirectPaperChecked ? (
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded-full border border-amber-500/30">
                            종이 직접 제출로 사진 면제됨
                          </span>
                        ) : isPhotoSubmission ? (
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded-full border border-amber-500/30">
                            서술형 사진 제출 선택됨
                          </span>
                        ) : proofImages[question.id] && (
                          proofImages[question.id].isUploading ? (
                            <span className="text-[10px] font-bold text-amber-400 flex items-center gap-1">
                              <Loader2 size={12} className="animate-spin" /> 구글 드라이브 동기화 중...
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 size={12} /> 구글 드라이브 저장됨
                            </span>
                          )
                        )}
                      </div>

                      {isDirectPaperChecked ? (
                        <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-[11px] text-amber-300 font-bold flex items-center gap-2">
                          <span>📄</span>
                          <span>선생님께 시험지를 직접 제출하므로 풀이 사진을 업로드하지 않아도 됩니다.</span>
                        </div>
                      ) : isPhotoSubmission ? (
                        <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-[11px] text-amber-300 font-bold flex items-center gap-2">
                          <span>📸</span>
                          <span>위 서술형 사진 제출란에 업로드한 사진으로 인증이 대체됩니다.</span>
                        </div>
                      ) : proofImages[question.id] ? (
                        <div className="relative bg-white/5 rounded-2xl p-2.5 border border-emerald-500/40 flex items-center gap-3">
                          <img
                            src={proofImages[question.id].url}
                            alt="풀이 인증샷"
                            className="w-14 h-14 object-cover rounded-xl border border-white/10 cursor-pointer hover:scale-105 transition-transform"
                            onClick={() => setViewingProofUrl(proofImages[question.id].url)}
                            title="클릭하여 크게 보기"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-white truncate">{proofImages[question.id].fileName}</div>
                            <div className="flex items-center gap-2 mt-1">
                              {proofImages[question.id].isUploading ? (
                                <span className="text-[10px] text-amber-400 font-bold flex items-center gap-1">
                                  <Loader2 size={10} className="animate-spin" /> 동기화 중...
                                </span>
                              ) : (
                                <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                                  <CheckCircle2 size={10} /> 저장 완료
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setViewingProofUrl(proofImages[question.id].url)}
                                className="text-[10px] text-amber-400 hover:underline flex items-center gap-1"
                              >
                                <Maximize2 size={10} /> 크게 보기
                              </button>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveProof(question.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg transition-colors"
                            title="삭제 후 다시 촬영"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      ) : (
                        <div>
                          <input
                            type="file"
                            id={`proof-upload-${question.id}`}
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadProof(question.id, currentQuestionIndex + 1, f);
                              e.target.value = '';
                            }}
                          />
                          <label
                            htmlFor={`proof-upload-${question.id}`}
                            className={`w-full py-3.5 px-4 rounded-2xl border border-dashed flex items-center justify-center gap-2 cursor-pointer transition-all ${
                              uploadingProofQId === question.id
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                                : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-400/30 text-amber-300 hover:border-amber-400/60'
                            }`}
                          >
                            {uploadingProofQId === question.id ? (
                              <>
                                <Loader2 size={16} className="animate-spin text-amber-400" />
                                <span className="text-xs font-black">내 구글 드라이브에 저장 중...</span>
                              </>
                            ) : (
                              <>
                                <Camera size={16} className="text-amber-400" />
                                <span className="text-xs font-black">풀이과정 사진 촬영 / 업로드</span>
                              </>
                            )}
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 마킹 현황 요약 */}
                  <div className="pt-4 border-t border-white/10 text-xs text-slate-400 flex items-center justify-between">
                    <span>작성한 문항</span>
                    <span className="font-black text-violet-400">
                      {Object.keys(userAnswers).length} / {currentExam.questions.length}문항
                    </span>
                  </div>
                </div>

              </div>
              </div>
            );
          })()}

        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          3. 제출 확인 모달
      ───────────────────────────────────────────────────────────── */}
      {showSubmitConfirm && currentExam && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-white/10 rounded-[32px] max-w-md w-full p-8 space-y-6 shadow-3xl text-center">
            <div className="w-16 h-16 rounded-full bg-violet-500/20 text-violet-400 flex items-center justify-center mx-auto">
              <Send size={28} />
            </div>

            <div className="space-y-2">
              <h3 className="text-2xl font-black text-white">시험지를 제출하시겠습니까?</h3>
              <p className="text-xs text-slate-400">
                총 {currentExam.questions.length}문제 중{' '}
                <strong className="text-violet-400 font-bold">{Object.keys(userAnswers).length}문제</strong>에 답안을 작성했습니다.
                제출 즉시 자동 채점이 진행됩니다.
              </p>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setShowSubmitConfirm(false)}
                className="flex-1 py-3.5 rounded-2xl bg-white/5 hover:bg-white/10 text-slate-400 font-black text-xs transition-colors"
              >
                계속 풀기
              </button>
              <button
                onClick={handleSubmitExam}
                disabled={isSubmitting}
                className="flex-1 py-3.5 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-black text-xs transition-all shadow-lg shadow-violet-600/30 flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : <span>제출 확정</span>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          4. 채점 결과 화면 (VIEW: 'result')
      ───────────────────────────────────────────────────────────── */}
      {viewMode === 'result' && submissionResult && currentExam && (
        <div className="space-y-8 animate-in fade-in duration-500 pb-16">
          <div className="flex items-center justify-between">
            <button
              onClick={() => {
                setViewMode('list');
                setCurrentExam(null);
                setSubmissionResult(null);
              }}
              className="px-5 py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 text-white font-black text-xs transition-colors flex items-center gap-2"
            >
              <ArrowLeft size={16} />
              시험 목록으로 돌아가기
            </button>

            {currentBundle && (
              <span className="px-3 py-1 bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 rounded-full text-xs font-black">
                {currentBundle.title} • {currentRound}회차 결과
              </span>
            )}
          </div>

          {/* 결과 요약 카드 */}
          <div className="bg-gradient-to-br from-violet-900/30 via-slate-900/40 to-slate-900/60 border border-violet-500/30 rounded-[40px] p-8 md:p-12 shadow-3xl text-center space-y-6">
            <div className="space-y-2">
              {submissionResult.has_pending_review ? (
                <span className="px-4 py-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-black rounded-full inline-flex items-center gap-1.5 animate-pulse">
                  <Clock size={12} />
                  <span>서술형 {submissionResult.pending_count || 1}문항 채점 대기 중</span>
                </span>
              ) : (
                <span className="px-4 py-1.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-black rounded-full inline-block">
                  채점 완료
                </span>
              )}
              <h2 className="text-3xl md:text-5xl font-black text-white">
                {submissionResult.exam_title}
              </h2>
              {submissionResult.has_pending_review && (
                <p className="text-xs text-amber-300/80 font-medium max-w-lg mx-auto pt-1">
                  💡 서술형 문제는 선생님께서 직접 검토 후 최종 점수가 업데이트됩니다.
                </p>
              )}
            </div>

            <div className="flex justify-center items-center gap-8 md:gap-16 pt-4">
              <div>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">
                  {submissionResult.has_pending_review ? '현재 가채점 점수' : '내 점수'}
                </p>
                <p className="text-5xl md:text-7xl font-black text-violet-400 mt-1">
                  {submissionResult.score}
                  <span className="text-2xl text-slate-500 font-medium">점</span>
                </p>
              </div>
              <div className="w-px h-16 bg-white/10" />
              <div>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">정답 문항</p>
                <p className="text-5xl md:text-7xl font-black text-emerald-400 mt-1">
                  {submissionResult.correct_count}
                  <span className="text-2xl text-slate-500 font-medium"> / {submissionResult.total_questions}</span>
                </p>
              </div>
            </div>
          </div>

          {/* 💎 [학생 전용] 보물회수 전 회차 정복 리포트 대시보드 (v1.1) */}
          {(() => {
            const isTreasure = Boolean(
              (currentExam as any).is_treasure_hunt ||
              (currentExam as any).treasure_config?.enabled ||
              currentExam.title.includes('보물회수')
            );
            if (!isTreasure) return null;

            const tConfig = (currentExam as any).treasure_config;
            const instCfg = tConfig?.installment;
            const isInstallment = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
            const instProgress = isInstallment && instCfg
              ? computeInstallmentProgress(instCfg, (submissionResult as any)?.round_history || [])
              : null;

            const repeatRounds = instProgress
              ? instProgress.totalCourseRounds
              : (tConfig?.total_rounds || tConfig?.repeat_rounds || 1);
            const hasNextRound = instProgress ? !instProgress.isAllCompleted : currentRound < repeatRounds;
            const nextSetIdx = instProgress ? instProgress.activeSetIndex : undefined;
            const nextSetRound = instProgress ? instProgress.activeSetRound : undefined;
            const nextRound = instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
              ? getInstallmentGlobalRound(instCfg!.sets, nextSetIdx, nextSetRound)
              : currentRound + 1;

            const fullQs = fullExamQuestionsRef.current.length > 0 ? fullExamQuestionsRef.current : (currentExam.questions || []);
            const nextActiveCount = instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
              ? getInstallmentActiveQuestions(fullQs, instCfg!, nextSetIdx, nextSetRound).questions.length
              : (currentExam.questions?.length || 1);

            const resolvedBaseDur = resolveTreasureBaseDuration(tConfig, fullExamBaseDurationRef.current ?? currentExam.duration_min);
            const nextDuration = instProgress && nextSetRound !== undefined
              ? calculateInstallmentRoundDuration(
                  resolvedBaseDur,
                  fullQs.length,
                  nextActiveCount,
                  nextSetRound,
                  tConfig,
                  nextSetIdx
                )
              : calculateRoundDuration(
                  resolvedBaseDur,
                  nextRound,
                  tConfig?.time_attack_mode || 'fixed',
                  tConfig?.percent_reduction || 0,
                  tConfig?.manual_durations,
                  tConfig?.variable_reductions
                );

            const activeDisplaySetIdx = currentSetIndex ?? (instProgress ? instProgress.activeSetIndex : 0);
            const activeDisplaySetRound = currentSetRound ?? 1;
            const currentSetRoundsTotal = instCfg?.sets?.[activeDisplaySetIdx]?.rounds || repeatRounds;
            const justCompletedCurrentSet = Boolean(
              instProgress && currentSetIndex !== null && instProgress.sets[currentSetIndex]?.isCompleted && hasNextRound
            );

            // 시간 및 문항별 통계 계산
            const answers = submissionResult.answers || {};
            const questions = currentExam.questions || [];
            let totalSpentSec = 0;
            const questionStats = questions.map((q, idx) => {
              const ansInfo = answers[q.id];
              const sec = Number(ansInfo?.time_spent_sec) || 0;
              totalSpentSec += sec;
              const isCorrect = ansInfo?.is_correct === true;
              return { q, idx, sec, isCorrect, ansInfo };
            });

            const isTimeMeasured = totalSpentSec > 0;
            const avgSec = questionStats.length > 0 && isTimeMeasured ? Math.round(totalSpentSec / questionStats.length) : 0;
            const maxSec = Math.max(...questionStats.map((s) => s.sec), 1);

            // 제한시간 대비 여유시간 (선생님 채점 스마트 폴백)
            const limitMin = currentExam.duration_min || tConfig?.base_duration_min || 0;
            const limitSec = limitMin * 60;
            const spareSec = limitSec > 0 && isTimeMeasured ? Math.max(0, limitSec - totalSpentSec) : 0;

            const recoveryRate = submissionResult.total_questions > 0
              ? Math.round((submissionResult.correct_count / submissionResult.total_questions) * 100)
              : 0;

            // 오답 정복 MVP 문항 선발 (오라버니 채택 안건 2)
            const correctStats = questionStats.filter((s) => s.isCorrect);
            const mvpItem = isTimeMeasured
              ? [...correctStats].sort((a, b) => a.sec - b.sec)[0] || correctStats[0]
              : correctStats[0];

            const formatSec = (sec: number) => {
              if (!sec || isNaN(sec) || sec <= 0) return '0초';
              const m = Math.floor(sec / 60);
              const s = Math.round(sec % 60);
              if (m > 0 && s > 0) return `${m}분 ${s}초`;
              if (m > 0) return `${m}분`;
              return `${s}초`;
            };

            return (
              <div className="space-y-6">
                {/* 1. 명예의 전당 보물 마스터 트로피 배지 (오라버니 채택 안건 1) */}
                {!hasNextRound ? (
                  <div className="bg-gradient-to-r from-amber-500/25 via-yellow-500/20 to-amber-600/25 border-2 border-amber-400/60 rounded-[32px] p-6 md:p-8 shadow-2xl backdrop-blur-3xl relative overflow-hidden flex flex-col md:flex-row items-center gap-6">
                    <div
                      className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-amber-400 via-yellow-300 to-amber-500 text-slate-950 flex items-center justify-center text-4xl shadow-2xl shadow-amber-500/40 shrink-0 animate-bounce"
                      style={{ animationDuration: '3s' }}
                    >
                      🏆
                    </div>
                    <div className="text-center md:text-left space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
                        <span className="px-3 py-1 rounded-full bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider shadow-md">
                          명예의 전당 등극
                        </span>
                        <span className="text-xs font-bold text-amber-200">
                          {repeatRounds}회차 전 코스 완주 마스터 훈장 수여
                        </span>
                      </div>
                      <h3 className="text-2xl md:text-3xl font-black text-white">
                        축하합니다! 보물 마스터 골드 훈장을 획득했습니다!
                      </h3>
                      <p className="text-xs md:text-sm text-amber-100/80 font-medium leading-relaxed">
                        오답을 끝까지 포기하지 않고 집요하게 반복하여 마침내 모든 보물을 완벽히 회수했습니다!
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="bg-gradient-to-r from-amber-500/20 via-yellow-500/15 to-amber-600/20 border-2 border-amber-400/50 rounded-[32px] p-6 md:p-8 shadow-2xl backdrop-blur-3xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden group">
                    <div className="absolute -right-10 -bottom-10 w-48 h-48 bg-amber-400/10 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform" />
                    <div className="flex items-center gap-4 relative z-10">
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-amber-500 via-yellow-400 to-amber-300 text-slate-950 flex items-center justify-center font-black text-2xl shadow-xl shadow-amber-500/30 shrink-0">
                        💎
                      </div>
                      <div className="text-left space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-400/25 text-amber-200 font-black text-[11px] border border-amber-400/40 flex items-center gap-1 shadow-sm">
                            <Sparkles size={11} className="fill-amber-300 text-amber-300 animate-spin" style={{ animationDuration: '4s' }} />
                            {isInstallment ? `할부·누적 보물회수 (${instCfg!.sets.length}세트)` : '보물회수 코스 진행 중'}
                          </span>
                          <span className="text-xs font-bold text-slate-300">
                            {instProgress ? (
                              <>
                                전체 <strong className="text-amber-300">{instProgress.completedCourseRounds}</strong> / <strong>{repeatRounds}바퀴</strong> 완료
                              </>
                            ) : (
                              <>
                                현재 <strong className="text-amber-300">{currentRound}회차</strong> 완료 / 총 <strong>{repeatRounds}회차</strong>
                              </>
                            )}
                          </span>
                          {justCompletedCurrentSet && (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 text-[11px] font-black">
                              🔓 세트 {activeDisplaySetIdx + 1} 완주 · 세트 {(nextSetIdx ?? 0) + 1} 해금!
                            </span>
                          )}
                        </div>
                        <h4 className="text-xl md:text-2xl font-black text-amber-200">
                          {isInstallment && nextSetIdx !== undefined && nextSetRound !== undefined
                            ? `세트 ${nextSetIdx + 1} · 제 ${nextSetRound}바퀴 타임어택 도전 준비 완료!`
                            : `제 ${nextRound}회차 타임어택 도전 준비 완료!`}
                        </h4>
                        <p className="text-xs text-amber-200/80 font-medium leading-relaxed">
                          {Boolean(tConfig?.enable_shuffle || tConfig?.enable_mixing) ? '🔀 문항 순서가 새롭게 믹싱(셔플)되며, ' : ''}
                          {isInstallment && nextSetIdx !== undefined && nextSetIdx > 0
                            ? `💎 이전 세트 기억소환 문항이 포함되어 총 ${nextActiveCount}문항이 출제됩니다. `
                            : ''}
                          {tConfig?.time_attack_mode && tConfig.time_attack_mode !== 'fixed'
                            ? `⏱️ 다음 제한시간은 ${nextDuration > 0 ? `${nextDuration}분` : '무제한'}으로 타임어택이 적용됩니다.`
                            : '오답을 완벽히 내 것으로 만들 때까지 반복 회수해 보세요!'}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        handleStartExam(currentExam.id, currentBundle, nextRound, true, nextSetIdx, nextSetRound);
                      }}
                      className="w-full md:w-auto px-8 py-4 rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 font-black text-base shadow-xl shadow-amber-500/30 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer relative z-10"
                    >
                      <Sparkles size={18} className="fill-slate-950" />
                      <span>
                        {isInstallment && nextSetIdx !== undefined && nextSetRound !== undefined
                          ? `세트 ${nextSetIdx + 1} · ${nextSetRound}바퀴 시작 (${nextDuration > 0 ? `${nextDuration}분` : '자율'})`
                          : `제 ${nextRound}회차 보물회수 시작 (${nextDuration > 0 ? `${nextDuration}분` : '자율'})`}
                      </span>
                      <ArrowRight size={18} />
                    </button>
                  </div>
                )}

                {/* 2. 보물회수 핵심 4대 성장 지표 카드 */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                  {/* 진행 회차 */}
                  <div className="bg-slate-900/80 border border-violet-500/20 p-4 md:p-5 rounded-3xl shadow-xl space-y-1">
                    <span className="text-[11px] font-black text-slate-400 flex items-center gap-1.5">
                      <Target size={14} className="text-violet-400" />
                      진행 회차
                    </span>
                    <div className="flex items-baseline gap-2 pt-1">
                      <span className="text-2xl md:text-3xl font-black text-white">
                        {currentRound}
                      </span>
                      <span className="text-xs font-bold text-slate-400">
                        / {repeatRounds}회차 {!hasNextRound ? '완주 🏆' : '진행 중'}
                      </span>
                    </div>
                    <p className="text-[10px] text-violet-300 font-medium">
                      {!hasNextRound ? '전 코스 완벽 마스터!' : `다음 회차 도전 가능`}
                    </p>
                  </div>

                  {/* 점수 현황 */}
                  <div className="bg-slate-900/80 border border-violet-500/20 p-4 md:p-5 rounded-3xl shadow-xl space-y-1">
                    <span className="text-[11px] font-black text-slate-400 flex items-center gap-1.5">
                      <TrendingUp size={14} className="text-emerald-400" />
                      성장 점수
                    </span>
                    <div className="flex items-baseline gap-2 pt-1">
                      <span className="text-2xl md:text-3xl font-black text-emerald-400">
                        {submissionResult.score}점
                      </span>
                      {submissionResult.score === 100 && (
                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          만점 🎯
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-emerald-400/80 font-medium">
                      정답 {submissionResult.correct_count}문항 / 총 {submissionResult.total_questions}문항
                    </p>
                  </div>

                  {/* 타임어택 여유 완주 (선생님 채점 스마트 폴백 반영) */}
                  <div className="bg-slate-900/80 border border-violet-500/20 p-4 md:p-5 rounded-3xl shadow-xl space-y-1">
                    <span className="text-[11px] font-black text-slate-400 flex items-center gap-1.5">
                      <Clock size={14} className="text-amber-400" />
                      {isTimeMeasured ? '타임어택 완주' : '지필 평가 채점'}
                    </span>
                    <div className="flex items-baseline gap-2 pt-1">
                      <span className="text-2xl md:text-3xl font-black text-amber-300">
                        {isTimeMeasured
                          ? spareSec > 0
                            ? `${formatSec(spareSec)} 여유`
                            : formatSec(totalSpentSec)
                          : '지필 응시'}
                      </span>
                    </div>
                    <p className="text-[10px] text-amber-300/80 font-medium">
                      {isTimeMeasured
                        ? limitMin > 0
                          ? `제한 ${limitMin}분 중 ${formatSec(totalSpentSec)} 완주`
                          : '자율 응시 완료'
                        : '선생님 수동 채점 (시간 미측정)'}
                    </p>
                  </div>

                  {/* 오답 회수 성공률 */}
                  <div className="bg-slate-900/80 border border-violet-500/20 p-4 md:p-5 rounded-3xl shadow-xl space-y-1">
                    <span className="text-[11px] font-black text-slate-400 flex items-center gap-1.5">
                      <Sparkles size={14} className="text-rose-400" />
                      오답 회수율
                    </span>
                    <div className="flex items-baseline gap-2 pt-1">
                      <span className="text-2xl md:text-3xl font-black text-rose-300">
                        {recoveryRate}%
                      </span>
                      {recoveryRate === 100 && (
                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                          ALL CLEAR 💎
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-rose-300/80 font-medium">
                      {recoveryRate === 100
                        ? '모든 오답 완전 정복!'
                        : `${submissionResult.total_questions - submissionResult.correct_count}문항 추가 복습 권장`}
                    </p>
                  </div>
                </div>

                {/* 3. 🔥 오답 정복 MVP 문항 하이라이트 카드 (오라버니 채택 안건 2) */}
                {mvpItem && (
                  <div className="bg-gradient-to-r from-violet-950/70 via-indigo-950/70 to-slate-900/80 border border-violet-500/30 rounded-3xl p-5 md:p-6 shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-400 to-orange-500 text-slate-950 flex items-center justify-center font-black text-xl shadow-lg shadow-orange-500/30 shrink-0">
                        🔥
                      </div>
                      <div className="text-left space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 font-black text-[11px] border border-amber-400/30">
                            오답 정복 MVP 문항
                          </span>
                          <span className="text-xs font-bold text-white">
                            {mvpItem.idx + 1}번 문항 완벽 정복!
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 font-medium">
                          {isTimeMeasured
                            ? `풀이 소요시간 ${mvpItem.sec}초를 기록하며 이번 회차에서 가장 눈부신 극복을 이뤄냈습니다!`
                            : `이전 오답의 약점을 완벽하게 보완하여 정답으로 수호했습니다!`}
                        </p>
                      </div>
                    </div>
                    <div className="px-4 py-2 rounded-2xl bg-white/5 border border-white/10 text-emerald-400 font-black text-xs flex items-center gap-1.5 shrink-0">
                      <CheckCircle2 size={14} />
                      정답 수호 성공
                    </div>
                  </div>
                )}

                {/* 4. 🌟 [오라버니 기획 v2.0] 일체형 데이터 라벨 꺾은선 차트 (Line Chart with Data Labels) */}
                <div className="bg-slate-900/80 border border-violet-500/20 rounded-3xl p-5 md:p-6 shadow-xl space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <BarChart2 size={18} className="text-violet-400" />
                        <h4 className="text-base md:text-lg font-black text-white">
                          💎 문항별 풀이 소요시간 속도 리커버리 트래커
                        </h4>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        숫자와 그래프가 하나로 결합된 일체형 차트입니다. 회차를 거듭하며 내 두뇌가 얼마나 빨라졌는지(우하향 📉) 확인해보세요.
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] font-bold shrink-0 flex-wrap">
                      <span className="px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                        ✓ 정답 (실선)
                      </span>
                      <span className="px-2.5 py-1 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-400"></span>
                        ✕ 오답 (경고선)
                      </span>
                      <span className="px-2.5 py-1 rounded-md bg-violet-500/20 text-violet-300 border border-violet-500/30 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-violet-400"></span>
                        ❓ 모름 (점선)
                      </span>
                      <span className="px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                        <span>👑</span>
                        MVP 최단 정답
                      </span>
                    </div>
                  </div>

                  {/* 전 회차 히스토리 수집 및 HTML 그리드 + 정밀 SVG 큐빅 곡선 하이브리드 트래커 */}
                  {(() => {
                    const rawRoundHistory = (submissionResult as any)?.round_history;
                    const chartRounds = isInstallment ? currentSetRoundsTotal : repeatRounds;
                    let roundsList: Array<{ round: number; answers: any }> = [];

                    if (Array.isArray(rawRoundHistory) && rawRoundHistory.length > 0) {
                      if (isInstallment) {
                        const filteredSetHist = rawRoundHistory.filter((h: any) => h.set_index === activeDisplaySetIdx);
                        roundsList = filteredSetHist.map((h: any, i: number) => ({
                          round: Number(h.set_round) || i + 1,
                          answers: h.answers || {},
                        }));
                        if (!roundsList.some((r) => r.round === activeDisplaySetRound)) {
                          roundsList.push({ round: activeDisplaySetRound, answers: submissionResult.answers || {} });
                        }
                      } else {
                        roundsList = rawRoundHistory.map((h: any, i: number) => ({
                          round: Number(h.round) || i + 1,
                          answers: h.answers || {},
                        }));
                        if (!roundsList.some((r) => r.round === currentRound)) {
                          roundsList.push({ round: currentRound, answers: submissionResult.answers || {} });
                        }
                      }
                    } else {
                      roundsList = [{ round: isInstallment ? activeDisplaySetRound : currentRound, answers: submissionResult.answers || {} }];
                    }
                    roundsList.sort((a, b) => a.round - b.round);

                    return (
                      <div className="rounded-2xl border border-white/10 bg-slate-950/80 overflow-hidden shadow-2xl">
                        {/* 차트 상단 회차 가이드 축 (칼같은 그리드 동기화) */}
                        <div className="grid grid-cols-12 gap-2 px-4 py-3 bg-white/5 border-b border-white/10 text-xs font-black text-slate-300 items-center">
                          <div className="col-span-2 sm:col-span-1 text-center text-slate-400">문항</div>
                          <div className="col-span-7 sm:col-span-8 grid" style={{ gridTemplateColumns: `repeat(${chartRounds}, minmax(0, 1fr))` }}>
                            {Array.from({ length: chartRounds }).map((_, rIdx) => {
                              const r = rIdx + 1;
                              const hasData = roundsList.some((item) => item.round === r);
                              return (
                                <div key={r} className="text-center">
                                  <span className={`text-[11px] font-black tracking-tight ${hasData ? 'text-amber-300' : 'text-slate-600'}`}>
                                    {isInstallment ? `세트${activeDisplaySetIdx + 1}·${r}바퀴` : `제 ${r}회차`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                          <div className="col-span-3 text-center text-slate-300">최종 리커버리 판정</div>
                        </div>

                        {/* 각 문항별 궤적 행 */}
                        <div className="divide-y divide-white/5">
                          {questions.map((q, qIdx) => {
                            // 각 회차별 정보 수집
                            interface RoundNodeInfo {
                              round: number;
                              has: boolean;
                              sec: number;
                              isCorrect: boolean;
                              isUnknown: boolean;
                              isWrong: boolean;
                              userAnswer: string;
                            }

                            const statusList: RoundNodeInfo[] = [];
                            const validSecList: number[] = [];

                            Array.from({ length: chartRounds }).forEach((_, rIdx) => {
                              const rNum = rIdx + 1;
                              const roundObj = roundsList.find((item) => item.round === rNum);
                              if (!roundObj) {
                                statusList.push({
                                  round: rNum,
                                  has: false,
                                  sec: 0,
                                  isCorrect: false,
                                  isUnknown: false,
                                  isWrong: false,
                                  userAnswer: '',
                                });
                                return;
                              }
                              const ans = roundObj.answers?.[q.id];
                              const s = Number(ans?.time_spent_sec) || 0;
                              const userAns = String(ans?.user_answer || '').trim();
                              const isCorr = ans?.is_correct === true;
                              const isUnk = userAns === '모름' || userAns === 'unknown';
                              const isWrng = !isCorr && !isUnk;

                              if (s > 0) validSecList.push(s);
                              statusList.push({
                                round: rNum,
                                has: true,
                                sec: s,
                                isCorrect: isCorr,
                                isUnknown: isUnk,
                                isWrong: isWrng,
                                userAnswer: userAns,
                              });
                            });

                            // 통계 및 MVP 계산
                            const activeNodes = statusList.filter((st) => st.has);
                            const hasMultiple = activeNodes.length >= 2;
                            const firstNode = activeNodes[0];
                            const latestNode = activeNodes[activeNodes.length - 1];

                            const firstSec = firstNode?.sec || 0;
                            const latestSec = latestNode?.sec || 0;
                            const diffSec = firstSec - latestSec; // 양수면 단축
                            const isSpeedRunner = firstSec > 0 && latestSec > 0 && latestSec <= firstSec * 0.6;
                            const isImproved = diffSec > 5;
                            const isSlowed = diffSec < -5;

                            // MVP 회차 찾기 (정답자 중 최단 시간)
                            const correctNodes = activeNodes.filter((st) => st.isCorrect && st.sec > 0);
                            const minCorrectSec = correctNodes.length > 0 ? Math.min(...correctNodes.map((st) => st.sec)) : 0;
                            const mvpRound = minCorrectSec > 0 ? correctNodes.find((st) => st.sec === minCorrectSec)?.round : null;

                            // 오답/모름 극복 여부 (과거에 오답이나 모름이 있었는데 최신 회차에서 정답 달성!)
                            const hadMistakeBefore = activeNodes.slice(0, -1).some((st) => st.isWrong || st.isUnknown);
                            const isRecoveredHero = hadMistakeBefore && latestNode?.isCorrect;

                            // SVG 궤적 좌표 계산 (viewBox="0 0 1000 112")
                            // 1000 너비 기준, 각 회차의 중심 X 좌표 = (rIdx + 0.5) * (1000 / repeatRounds)
                            const colWidth = 1000 / repeatRounds;
                            const maxS = Math.max(...validSecList, 1);
                            const minS = Math.min(...validSecList, 0);
                            const yTop = 32;
                            const yBottom = 82;

                            const calcX = (rIdx: number) => (rIdx + 0.5) * colWidth;
                            const calcY = (sec: number, isUnk: boolean) => {
                              if (isUnk) return 68; // 모름은 중간 가이드 라인에 우아하게 배치
                              if (sec <= 0 || maxS === minS) return (yTop + yBottom) / 2;
                              const ratio = (sec - minS) / Math.max(maxS - minS, 1);
                              return yBottom - ratio * (yBottom - yTop);
                            };

                            const pointsWithCoords = activeNodes.map((st) => ({
                              ...st,
                              x: calcX(st.round - 1),
                              y: calcY(st.sec, st.isUnknown),
                            }));

                            return (
                              <div
                                key={q.id}
                                className="grid grid-cols-12 gap-2 items-center px-4 py-4 hover:bg-white/[0.03] transition-colors"
                              >
                                {/* 좌측 문항 번호 */}
                                <div className="col-span-2 sm:col-span-1 text-center font-black text-white flex flex-col items-center justify-center gap-1">
                                  <span className="w-8 h-8 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-xs font-black shadow-inner">
                                    {qIdx + 1}
                                  </span>
                                  {isRecoveredHero && (
                                    <span className="text-[10px] font-black text-emerald-400 bg-emerald-500/20 px-1.5 py-0.5 rounded border border-emerald-400/30">
                                      극복✨
                                    </span>
                                  )}
                                  {isSpeedRunner && !isRecoveredHero && (
                                    <span title="속도 40% 이상 초고속 단축 달성!" className="text-amber-400 animate-bounce text-xs">
                                      ⚡
                                    </span>
                                  )}
                                </div>

                                {/* 중앙 궤적 영역 (상단 HTML 칩 + 배경 SVG 큐빅 곡선) */}
                                <div className="col-span-7 sm:col-span-8 relative h-28 flex items-center">
                                  {/* 1. 배경 SVG 베지어 곡선 레이어 */}
                                  <svg
                                    viewBox="0 0 1000 112"
                                    className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
                                    preserveAspectRatio="none"
                                  >
                                    {/* 세로 기준 가이드 점선 라인 */}
                                    {Array.from({ length: repeatRounds }).map((_, rIdx) => {
                                      const x = calcX(rIdx);
                                      return (
                                        <line
                                          key={rIdx}
                                          x1={x}
                                          y1={10}
                                          x2={x}
                                          y2={102}
                                          stroke="rgba(255,255,255,0.05)"
                                          strokeDasharray="3 3"
                                        />
                                      );
                                    })}

                                    {/* 회차 간 스무스 큐빅 베지어 곡선 궤적 (오답/모름/정답 감정 여정 반영) */}
                                    {pointsWithCoords.map((pt, pIdx) => {
                                      if (pIdx === 0) return null;
                                      const prev = pointsWithCoords[pIdx - 1];
                                      const cX1 = prev.x + (pt.x - prev.x) * 0.5;
                                      const cY1 = prev.y;
                                      const cX2 = prev.x + (pt.x - prev.x) * 0.5;
                                      const cY2 = pt.y;
                                      const pathD = `M ${prev.x} ${prev.y} C ${cX1} ${cY1}, ${cX2} ${cY2}, ${pt.x} ${pt.y}`;

                                      // 선 스타일 분기:
                                      // 1) 대상이 모름이면 보라색 점선!
                                      if (pt.isUnknown || prev.isUnknown) {
                                        return (
                                          <path
                                            key={`path-${pIdx}`}
                                            d={pathD}
                                            fill="none"
                                            stroke="#a855f7"
                                            strokeWidth="3.5"
                                            strokeDasharray="6 4"
                                            strokeLinecap="round"
                                            className="drop-shadow-[0_0_8px_rgba(168,85,247,0.5)]"
                                          />
                                        );
                                      }
                                      // 2) 대상이 오답이면 로즈/레드 경고 실선!
                                      if (pt.isWrong || prev.isWrong) {
                                        return (
                                          <path
                                            key={`path-${pIdx}`}
                                            d={pathD}
                                            fill="none"
                                            stroke="#f43f5e"
                                            strokeWidth="3.5"
                                            strokeLinecap="round"
                                            className="drop-shadow-[0_0_8px_rgba(244,63,94,0.5)]"
                                          />
                                        );
                                      }
                                      // 3) 대상이 MVP 마스터(최종 회차)면 골드 글로우 실선!
                                      if (pt.round === mvpRound && pt.round === repeatRounds) {
                                        return (
                                          <path
                                            key={`path-${pIdx}`}
                                            d={pathD}
                                            fill="none"
                                            stroke="#fbbf24"
                                            strokeWidth="4"
                                            strokeLinecap="round"
                                            className="drop-shadow-[0_0_10px_rgba(251,191,36,0.6)]"
                                          />
                                        );
                                      }
                                      // 4) 기본 정답은 에메랄드/시안 네온 실선!
                                      return (
                                        <path
                                          key={`path-${pIdx}`}
                                          d={pathD}
                                          fill="none"
                                          stroke="#10b981"
                                          strokeWidth="3.5"
                                          strokeLinecap="round"
                                          className="drop-shadow-[0_0_8px_rgba(16,185,129,0.5)]"
                                        />
                                      );
                                    })}

                                    {/* 아직 미응시인 다음 회차로 이어지는 대기 가이드 점선 */}
                                    {pointsWithCoords.length > 0 && pointsWithCoords.length < repeatRounds && (
                                      <line
                                        x1={pointsWithCoords[pointsWithCoords.length - 1].x}
                                        y1={pointsWithCoords[pointsWithCoords.length - 1].y}
                                        x2={calcX(pointsWithCoords.length)}
                                        y2={56}
                                        stroke="#475569"
                                        strokeWidth="2"
                                        strokeDasharray="4 4"
                                      />
                                    )}
                                  </svg>

                                  {/* 2. 상위 HTML 인터랙티브 칩 & 노드 레이어 (글자 왜곡 0% 완벽 보장!) */}
                                  <div
                                    className="relative z-10 w-full h-full grid items-center"
                                    style={{ gridTemplateColumns: `repeat(${repeatRounds}, minmax(0, 1fr))` }}
                                  >
                                    {statusList.map((st) => {
                                      const isMvp = st.round === mvpRound;

                                      if (!st.has) {
                                        return (
                                          <div key={st.round} className="flex flex-col items-center justify-center opacity-40">
                                            <div className="w-4 h-4 rounded-full border-2 border-dashed border-slate-600 mb-1"></div>
                                            <span className="text-[10px] font-bold text-slate-500">대기</span>
                                          </div>
                                        );
                                      }

                                      // 1) 모름(Unknown) 칩
                                      if (st.isUnknown) {
                                        return (
                                          <div key={st.round} className="flex flex-col items-center justify-center gap-1 group">
                                            <div className="px-2 py-0.5 rounded-lg bg-violet-950/90 text-violet-300 border border-violet-500/80 shadow-md text-[10px] font-black tracking-tight flex items-center gap-0.5">
                                              <span>❓ 모름</span>
                                              {st.sec > 0 && <span className="text-violet-400 font-mono text-[9px]">({st.sec}s)</span>}
                                            </div>
                                            <div className="w-5 h-5 rounded-full bg-violet-600 border-2 border-slate-950 shadow-md shadow-violet-500/50 flex items-center justify-center text-[10px] text-white font-black animate-pulse">
                                              ?
                                            </div>
                                            <span className="text-[9px] font-bold text-violet-400/90">고민 패스</span>
                                          </div>
                                        );
                                      }

                                      // 2) 오답(Wrong) 칩
                                      if (st.isWrong) {
                                        return (
                                          <div key={st.round} className="flex flex-col items-center justify-center gap-1 group">
                                            <div className="px-2 py-0.5 rounded-lg bg-rose-950/90 text-rose-300 border border-rose-500/80 shadow-md text-[10px] font-black tracking-tight flex items-center gap-0.5">
                                              <span className="font-mono text-rose-200">{st.sec}초</span>
                                            </div>
                                            <div className="w-5 h-5 rounded-full bg-rose-600 border-2 border-slate-950 shadow-md shadow-rose-500/50 flex items-center justify-center text-[10px] text-white font-black">
                                              ✕
                                            </div>
                                            <span className="text-[9px] font-black text-rose-400">오답 주의</span>
                                          </div>
                                        );
                                      }

                                      // 3) 정답(Correct) 칩
                                      return (
                                        <div key={st.round} className="flex flex-col items-center justify-center gap-1 group relative">
                                          {isMvp && (
                                            <span className="absolute -top-3 text-[11px] animate-bounce" title="최단 시간 정답 달성!">
                                              👑
                                            </span>
                                          )}
                                          <div
                                            className={`px-2 py-0.5 rounded-lg shadow-md text-[10px] font-black tracking-tight flex items-center gap-0.5 ${
                                              isMvp
                                                ? 'bg-amber-950/90 text-amber-200 border border-amber-400 shadow-amber-500/30'
                                                : 'bg-slate-900/90 text-emerald-200 border border-emerald-500/60'
                                            }`}
                                          >
                                            <span className="font-mono">{st.sec}초</span>
                                          </div>
                                          <div
                                            className={`w-5 h-5 rounded-full border-2 border-slate-950 shadow-md flex items-center justify-center text-[10px] font-black ${
                                              isMvp
                                                ? 'bg-amber-400 text-slate-950 shadow-amber-400/60 ring-2 ring-amber-400/40'
                                                : 'bg-emerald-500 text-slate-950 shadow-emerald-500/50'
                                            }`}
                                          >
                                            ✓
                                          </div>
                                          <span className={`text-[9px] font-black ${isMvp ? 'text-amber-300' : 'text-emerald-400'}`}>
                                            {isMvp ? '마스터' : '정답'}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* 우측 최종 리커버리 판정 뱃지 */}
                                <div className="col-span-3 text-center">
                                  {hasMultiple ? (
                                    isRecoveredHero ? (
                                      <span className="inline-flex flex-col items-center justify-center px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm">
                                        <span className="flex items-center gap-1">
                                          <Sparkles size={12} className="fill-emerald-400 text-emerald-400" />
                                          ✨ 완벽 리커버리!
                                        </span>
                                        {diffSec > 0 && <span className="text-[10px] text-emerald-400 font-mono">+{diffSec}s 단축 극복</span>}
                                      </span>
                                    ) : latestNode?.isWrong ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-black bg-rose-500/20 text-rose-300 border border-rose-500/30">
                                        ⚠️ 최종 오답 (복습 권장)
                                      </span>
                                    ) : latestNode?.isUnknown ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-black bg-violet-500/20 text-violet-300 border border-violet-500/30">
                                        ❓ 모름 (해설 확인 필요)
                                      </span>
                                    ) : isImproved ? (
                                      <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shadow-xs">
                                        <Sparkles size={12} className="fill-emerald-400 text-emerald-400" />
                                        ⚡ +{diffSec}s 단축 {isSpeedRunner ? '(마스터)' : ''}
                                      </span>
                                    ) : isSlowed ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                        ⚠️ 페이스 조율 (+{Math.abs(diffSec)}s)
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                                        🎯 안정 정답 페이스
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-xs text-slate-400 font-medium">다음 회차 비교 대기</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            );
          })()}

          {/* 문항별 상세 채점 내역 & 해설 보기 */}
          <div className="space-y-4">
            <h3 className="text-xl font-black text-white">문항별 상세 채점 & 해설</h3>
            {(() => {
              const wrongQuestionsWithIdx = currentExam.questions
                .map((itemQ, itemIdx) => ({ q: itemQ, originalIdx: itemIdx }))
                .filter(({ q: itemQ }) => {
                  const ans = submissionResult.answers?.[itemQ.id];
                  return ans && ans.is_correct === false;
                });

              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {currentExam.questions.map((q, idx) => {
                    const ansInfo = submissionResult.answers?.[q.id];
                    const isDescriptive = !!q.is_descriptive || !!ansInfo?.is_descriptive;
                    const isPending = ansInfo?.grading_status === 'pending' || (isDescriptive && ansInfo?.is_correct === null);
                    const isReviewed = ansInfo?.grading_status === 'reviewed';
                    const isCorrect = ansInfo?.is_correct === true;
                    const canShowSolution = ansInfo?.show_solution !== false;
                    const userAns = ansInfo?.user_answer || '(미입력)';
                    const correctAns = canShowSolution
                      ? (ansInfo?.correct_answer || q.answer || '')
                      : '(선생님 채점 검토 후 공개)';
                    const spentSec = ansInfo?.time_spent_sec || questionSpentTimes[q.id] || 0;

                    let cardStyle = 'bg-rose-500/5 border-rose-500/20';
                    let badgeStyle = 'bg-rose-500 text-white';
                    let statusLabel = '오답';

                    if (isPending) {
                      cardStyle = 'bg-amber-500/5 border-amber-500/25 ring-1 ring-amber-500/10';
                      badgeStyle = 'bg-amber-500 text-slate-950 font-black';
                      statusLabel = '⏳ 선생님 채점 대기';
                    } else if (isCorrect) {
                      cardStyle = 'bg-emerald-500/5 border-emerald-500/20';
                      badgeStyle = 'bg-emerald-500 text-white';
                      statusLabel = isReviewed ? '⭕ 정답 (선생님 승인)' : '정답';
                    } else if (isReviewed) {
                      statusLabel = '❌ 오답 (선생님 확인)';
                    }

                    return (
                      <div
                        key={q.id}
                        className={`p-6 rounded-[28px] border transition-all ${cardStyle}`}
                      >
                        <div className="flex items-center justify-between mb-4">
                          <div className="flex items-center gap-2">
                            <span className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center ${badgeStyle}`}>
                              {idx + 1}
                            </span>
                            <span className={`text-xs font-bold ${
                              isPending ? 'text-amber-300' : isCorrect ? 'text-emerald-300' : 'text-slate-300'
                            }`}>
                              {statusLabel}
                            </span>
                            {isDescriptive && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30 text-[9px] font-black">
                                서술형
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2.5 text-xs">
                            <span className="text-slate-400 font-mono">
                              {spentSec > 0 ? `⏱️ ${spentSec}초 소요` : '📝 지필 채점'}
                            </span>
                            {q.solution_drive_id && canShowSolution && (
                              <button
                                type="button"
                                onClick={() => {
                                  const wIdx = wrongQuestionsWithIdx.findIndex((item) => item.q.id === q.id);
                                  handleOpenSolution(
                                    q.solution_drive_id,
                                    wIdx !== -1 ? wIdx : 0,
                                    wrongQuestionsWithIdx.length > 0 ? wrongQuestionsWithIdx : undefined
                                  );
                                }}
                                className="px-3 py-1.5 rounded-xl bg-violet-600/30 hover:bg-violet-600 text-violet-200 hover:text-white font-black text-[11px] transition-all flex items-center gap-1 cursor-pointer border border-violet-500/30 hover:border-violet-400 shadow-xs"
                                title="이 문제의 원본 HTML 정답 및 상세 해설 보기"
                              >
                                <BookOpen size={13} />
                                <span>해설 보기</span>
                              </button>
                            )}
                            <button
                              onClick={() => handleToggleQuestionReview(q, idx)}
                              className={`px-3 py-1.5 rounded-xl font-black text-[11px] transition-all flex items-center gap-1.5 ${
                                isQuestionInReview(q.id)
                                  ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/20'
                                  : 'bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white border border-white/10'
                              }`}
                              title={isQuestionInReview(q.id) ? '클릭 시 복습에서 제거' : '체크 시 내 복습 홈에 자동 추가'}
                            >
                              <Star
                                size={13}
                                fill={isQuestionInReview(q.id) ? 'currentColor' : 'none'}
                                className={isQuestionInReview(q.id) ? 'text-slate-950' : 'text-amber-400'}
                              />
                              <span>{isQuestionInReview(q.id) ? '복습 담김' : '복습 체크'}</span>
                            </button>
                          </div>
                        </div>

                    {q.image_url ? (
                      <div className="bg-white p-2 rounded-xl mb-4 max-h-48 overflow-hidden flex justify-center">
                        <img
                          src={q.image_url}
                          alt={`문제 ${idx + 1}번`}
                          className="max-h-44 object-contain"
                        />
                      </div>
                    ) : q.question_html ? (
                      <div className="bg-white p-2 rounded-xl mb-4 max-h-48 overflow-hidden">
                        <DriveHtmlIframe
                          srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8">
<script>window.MathJax={tex:{inlineMath:[['$','$'],['\\\\(','\\\\)']],displayMath:[['$$','$$'],['\\\\[','\\\\]']]},options:{processHtmlClass:'tex2jax_process'}};</script>
<script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js" async></script>
<style>body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.6;padding:4px;color:#1e293b;background:#ffffff;margin:0;}</style>
</head><body><div class="tex2jax_process">${q.question_html}</div></body></html>`}
                          className="w-full h-40 border-0"
                          title="쌍둥이 문제 지문"
                        />
                      </div>
                    ) : null}

                    <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-white/5">
                      <div className="p-2 rounded-xl bg-white/5">
                        <span className="text-slate-500 block text-[10px] font-bold">내가 작성한 답</span>
                        <span className={`font-black text-sm ${
                          isPending ? 'text-amber-300' : isCorrect ? 'text-emerald-400' : 'text-rose-400'
                        }`}>
                          {userAns === '__DIRECT_PAPER__' || ansInfo?.is_direct_paper ? (
                            <span className="inline-flex items-center gap-1 text-amber-300 text-xs">
                              <FileCheck size={13} /> 종이 직접 제출
                            </span>
                          ) : userAns === '__PHOTO_SUBMISSION__' ? (
                            <span className="inline-flex items-center gap-1 text-amber-300 text-xs">
                              <Camera size={13} /> 서술형 사진 제출
                            </span>
                          ) : Array.isArray((q as any).choices) && (q as any).choices.length === 5 && /^[1-5]$/.test(userAns.trim()) ? (
                            <span className="inline-flex items-start gap-1.5 whitespace-normal break-words">
                              <span>{getCircledSymbol(userAns)}</span>
                              <ChoiceTextRenderer text={(q as any).choices[Number(userAns.trim()) - 1]} className="text-xs font-bold" />
                            </span>
                          ) : (
                            userAns
                          )}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-white/5">
                        <span className="text-slate-500 block text-[10px] font-bold">
                          {isPending ? '정답 (채점 대기 중)' : '정답'}
                        </span>
                        <span className={`font-black text-sm ${
                          !canShowSolution ? 'text-slate-500 italic text-xs' : 'text-slate-200'
                        }`}>
                          {canShowSolution && Array.isArray((q as any).choices) && (q as any).choices.length === 5 && /^[1-5]$/.test(correctAns.trim()) ? (
                            <span className="inline-flex items-start gap-1.5 whitespace-normal break-words">
                              <span>{getCircledSymbol(correctAns)}</span>
                              <ChoiceTextRenderer text={(q as any).choices[Number(correctAns.trim()) - 1]} className="text-xs font-bold" />
                            </span>
                          ) : (
                            correctAns
                          )}
                        </span>
                      </div>
                    </div>

                    {/* 🧩 소문항별 정오답 상세 피드백 (부분점수는 없으나 문항별 맞음/틀림 피드백 제공) */}
                    {ansInfo?.sub_results && Object.keys(ansInfo.sub_results).length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-white/5 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between">
                          <span>소문항별 세부 정오 결과</span>
                          <span className="text-[10px] text-slate-500 font-normal">※ 모든 소문항 일치 시 득점</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {Object.entries(ansInfo.sub_results).map(([subLabel, isSubCorrect]) => {
                            const subUserVal = ansInfo.sub_answers?.[subLabel] || '-';
                            return (
                              <div
                                key={subLabel}
                                className={`p-2 rounded-xl border flex items-center justify-between text-xs ${
                                  isSubCorrect
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-black shrink-0">{subLabel}</span>
                                  <span className="truncate text-[11px] text-slate-300" title={subUserVal}>
                                    {subUserVal}
                                  </span>
                                </div>
                                <span className="font-bold text-[10px] shrink-0 ml-1">
                                  {isSubCorrect ? '⭕ 정답' : '❌ 오답'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 📸 제출된 풀이 인증샷 보기 버튼 */}
                    {ansInfo?.proof_image_url && (
                      <div className="mt-2.5 pt-2 border-t border-white/5">
                        <button
                          type="button"
                          onClick={() => setViewingProofUrl(ansInfo.proof_image_url!)}
                          className="w-full py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Camera size={13} />
                          <span>내가 올린 풀이 인증샷 확인</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>
    </div>
  )}

      {/* 🌟 풀이과정 사진 인증샷 확대 보기 모달 */}
      {viewingProofUrl && (
        <div className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="relative max-w-4xl w-full max-h-[90vh] bg-slate-900 border border-white/10 rounded-[32px] p-6 flex flex-col items-center shadow-3xl">
            <div className="w-full flex items-center justify-between pb-4 border-b border-white/10 mb-4">
              <div className="flex items-center gap-2 text-white font-black text-sm">
                <Camera size={18} className="text-amber-400" />
                <span>풀이과정 사진 인증샷 (원본)</span>
              </div>
              <button
                onClick={() => setViewingProofUrl(null)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors font-black"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 w-full overflow-auto flex items-center justify-center">
              <img
                src={viewingProofUrl}
                alt="풀이 인증샷 원본"
                className="max-w-full max-h-[75vh] object-contain rounded-2xl shadow-2xl bg-black"
              />
            </div>
          </div>
        </div>
      )}

      {/* 🌟 복습 토스트 메시지 */}
      {reviewToast && (
        <div className="fixed bottom-6 right-6 z-[60] bg-slate-900 border border-amber-400/40 text-white px-5 py-3.5 rounded-2xl shadow-2xl flex items-center gap-2.5 animate-in slide-in-from-bottom-5">
          <Star size={16} className="text-amber-400 fill-amber-400 shrink-0" />
          <span className="text-xs font-bold">{reviewToast}</span>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          5. 원본 해설 보기 모달 (오답 연속 슬라이더 & 다음 회차 퀵 스타트)
      ───────────────────────────────────────────────────────────── */}
      {solutionModalFileId && (
        <div className={`fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center animate-in fade-in duration-200 ${
          isSolutionMaximized ? 'p-2 sm:p-5 md:p-8' : 'p-3 sm:p-4'
        }`}>
          <div className={`bg-[#0f172a] border border-white/10 flex flex-col overflow-hidden shadow-3xl transition-all duration-200 ${
            isSolutionMaximized 
              ? 'w-full h-full max-w-[94vw] max-h-[92vh] rounded-[24px] sm:rounded-[32px] border-violet-500/30 ring-1 ring-violet-500/20' 
              : 'max-w-4xl w-full h-[88vh] rounded-[32px] sm:rounded-[36px]'
          }`}>
            {/* 상단 헤더: 오답 연속 슬라이더 네비게이션 */}
            <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3 bg-slate-900/90 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-violet-600/30 border border-violet-500/30 flex items-center justify-center text-violet-300 shrink-0">
                  <BookOpen size={16} />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                    <span>정답 및 상세 해설</span>
                    {solutionWrongList.length > 0 && (
                      <span className="hidden sm:inline-flex text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                        오답 원본 해설 뷰어
                      </span>
                    )}
                  </h3>
                </div>
              </div>

              {/* 오답 슬라이더 컨트롤러 (오답이 2개 이상일 때 책장 넘기듯 이전/다음 이동) */}
              {solutionWrongList.length > 0 && (
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleNavigateWrongQuestion(solutionWrongIndex - 1)}
                    disabled={solutionWrongIndex <= 0}
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white disabled:opacity-30 disabled:pointer-events-none text-xs font-black transition-all flex items-center gap-1 cursor-pointer border border-white/10"
                    title="이전 오답 문제 해설 보기"
                  >
                    <span>◀</span>
                    <span className="hidden sm:inline">이전 오답</span>
                  </button>

                  <span className="text-xs font-mono font-black text-amber-300 bg-amber-400/15 border border-amber-400/30 px-2.5 py-1 rounded-xl">
                    오답 {solutionWrongIndex + 1} / {solutionWrongList.length}
                    <span className="text-[10px] text-amber-200/80 ml-1 font-bold">
                      ({solutionWrongList[solutionWrongIndex]?.originalIdx !== undefined ? `${solutionWrongList[solutionWrongIndex].originalIdx + 1}번` : ''})
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={() => handleNavigateWrongQuestion(solutionWrongIndex + 1)}
                    disabled={solutionWrongIndex >= solutionWrongList.length - 1}
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white disabled:opacity-30 disabled:pointer-events-none text-xs font-black transition-all flex items-center gap-1 cursor-pointer border border-white/10"
                    title="다음 오답 문제 해설 보기"
                  >
                    <span className="hidden sm:inline">다음 오답</span>
                    <span>▶</span>
                  </button>
                </div>
              )}

              {/* 우측 상단 액션: 창 크기 토글 & 닫기 버튼 */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsSolutionMaximized(prev => !prev)}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all shrink-0 cursor-pointer ${
                    isSolutionMaximized
                      ? 'bg-violet-600/30 hover:bg-violet-600/50 text-violet-300 hover:text-white border border-violet-500/50 shadow-md shadow-violet-500/20'
                      : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border border-white/5'
                  }`}
                  title={isSolutionMaximized ? '창 크기 원래대로 (ESC)' : '창 크기 최대화 (넓게 보기)'}
                >
                  {isSolutionMaximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>

                <button
                  type="button"
                  onClick={() => setSolutionModalFileId(null)}
                  className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center transition-colors shrink-0 text-sm font-bold cursor-pointer"
                  title="해설 닫기 (ESC)"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* 본문: 원본 HTML 해설 렌더링 iframe */}
            <div className={`flex-1 bg-white overflow-y-auto ${isSolutionMaximized ? 'p-1.5 sm:p-4' : 'p-3 sm:p-5'}`}>
              {solutionLoading ? (
                <div className="h-full flex flex-col items-center justify-center space-y-3">
                  <Loader2 className="animate-spin text-violet-600" size={36} />
                  <p className="text-xs font-bold text-slate-500">해설을 불러오는 중입니다...</p>
                </div>
              ) : solutionHtml ? (
                <DriveHtmlIframe
                  srcDoc={solutionHtml}
                  title="해설"
                  className="w-full h-full border-0"
                />
              ) : (
                <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                  해설 내용을 표시할 수 없습니다.
                </div>
              )}
            </div>

            {/* 하단 푸터: 다음 회차 타임어택 퀵 스타트 버튼 */}
            {(() => {
              if (!currentExam) return null;
              const isTreasure = Boolean((currentExam as any).is_treasure_hunt || (currentExam as any).treasure_config?.enabled);
              const tConfig = (currentExam as any).treasure_config;
              const instCfg = tConfig?.installment;
              const isInstallment = Boolean(instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0);
              const instProgress = isInstallment && instCfg
                ? computeInstallmentProgress(instCfg, (submissionResult as any)?.round_history || [])
                : null;

              const repeatRounds = instProgress
                ? instProgress.totalCourseRounds
                : (tConfig?.total_rounds || tConfig?.repeat_rounds || 1);
              const hasNextRound = isTreasure && (instProgress ? !instProgress.isAllCompleted : currentRound < repeatRounds);
              const nextSetIdx = instProgress ? instProgress.activeSetIndex : undefined;
              const nextSetRound = instProgress ? instProgress.activeSetRound : undefined;
              const nextRound = instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
                ? getInstallmentGlobalRound(instCfg!.sets, nextSetIdx, nextSetRound)
                : currentRound + 1;

              const fullQs = fullExamQuestionsRef.current.length > 0 ? fullExamQuestionsRef.current : (currentExam.questions || []);
              const nextActiveCount = instProgress && nextSetIdx !== undefined && nextSetRound !== undefined
                ? getInstallmentActiveQuestions(fullQs, instCfg!, nextSetIdx, nextSetRound).questions.length
                : (currentExam.questions?.length || 1);

              const resolvedBaseDur = resolveTreasureBaseDuration(tConfig, fullExamBaseDurationRef.current ?? currentExam.duration_min);
              const nextDuration = instProgress && nextSetRound !== undefined
                ? calculateInstallmentRoundDuration(
                    resolvedBaseDur,
                    fullQs.length,
                    nextActiveCount,
                    nextSetRound,
                    tConfig,
                    nextSetIdx
                  )
                : calculateRoundDuration(
                    resolvedBaseDur,
                    nextRound,
                    tConfig?.time_attack_mode || 'fixed',
                    tConfig?.percent_reduction || 0,
                    tConfig?.manual_durations,
                    tConfig?.variable_reductions
                  );

              return (
                <div className="p-4 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-900 shrink-0">
                  <div className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Sparkles size={13} className="text-amber-400" />
                    <span>해설을 꼼꼼히 확인하고 나면 바로 다음 타임어택에 도전해 보세요!</span>
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                    {hasNextRound && (
                      <button
                        type="button"
                        onClick={() => {
                          setSolutionModalFileId(null);
                          handleStartExam(currentExam.id, currentBundle, nextRound, true, nextSetIdx, nextSetRound);
                        }}
                        className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 font-black text-xs shadow-lg shadow-amber-500/20 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles size={14} className="fill-slate-950" />
                        <span>
                          {isInstallment && nextSetIdx !== undefined && nextSetRound !== undefined
                            ? `💡 해설 이해 완료! 세트${nextSetIdx + 1}·${nextSetRound}바퀴 시작 (${nextDuration > 0 ? `${nextDuration}분` : '자율'}) ➔`
                            : `💡 해설 이해 완료! 제 ${nextRound}회차 바로 시작하기 (${nextDuration > 0 ? `${nextDuration}분` : '자율'}) ➔`}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSolutionModalFileId(null)}
                      className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white font-bold text-xs transition-colors cursor-pointer"
                    >
                      닫기
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* 🌟 6. 종이 시험지 답안 일괄 마킹 (OMR) 모달 */}
      <BatchAnswerModal
        isOpen={showBatchAnswerModal}
        onClose={() => setShowBatchAnswerModal(false)}
        exam={currentExam}
        userAnswers={userAnswers}
        customSubLabels={customSubLabels}
        descriptiveSubmitModes={descriptiveSubmitModes}
        onApplyAnswers={(updatedAnswers, updatedSubLabels, updatedModes, andSubmit) => {
          setUserAnswers(updatedAnswers);
          setCustomSubLabels(updatedSubLabels);
          setDescriptiveSubmitModes(updatedModes);
          if (currentExam) {
            localStorage.setItem(`test2_answers_${studentId}_${currentExam.id}`, JSON.stringify(updatedAnswers));
            syncTempProgressToServer(updatedAnswers);
          }
          if (andSubmit) {
            setShowSubmitConfirm(true);
          }
        }}
      />

      {/* 🌟 [오라버니 기획] 뒤로가기 클릭 시 실시간 클라우드 DB 저장 모달 */}
      {isSavingExit && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-[#0e1629] border border-cyan-500/30 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl text-center space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 mx-auto flex items-center justify-center text-2xl shadow-lg shadow-cyan-500/20">
              <Clock className="animate-spin text-cyan-400" size={32} />
            </div>
            <div>
              <h3 className="text-lg font-black text-white">시험 진행 상황 안전 저장 중...</h3>
              <p className="text-xs text-slate-400 mt-1">
                작성하신 답안과 남은 시간을<br />
                클라우드 DB에 안전하게 저장하고 시험 목록으로 이동합니다.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 text-xs font-bold text-cyan-300 pt-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping"></span>
              <span>DB 동기화 완료 후 이동합니다...</span>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
